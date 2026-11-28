"""FastAPI application entrypoint, security middleware, background loops, and static SPA wiring."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.core.config import Settings, load_settings
from backend.core.database import init_db
from backend.core.events import event_bus
from backend.core.security import LoginRateLimiter
from backend.infra.pty_bridge import PtyConsoleManager
from backend.infra.tmux import default_tmux
from backend.routers import (
    alerts,
    apps,
    audit,
    auth,
    deployments,
    health,
    logs,
    proxy,
    setup,
    system,
    users,
    ws,
)
from backend.services.alert_service import AlertEngine, emit_new_alerts
from backend.services.log_service import LogHub, emit_log_events
from backend.services.metrics_service import MetricsCollector, emit_metrics_tick, rollup_metrics
from backend.services.process_service import emit_reconcile_events, reconcile_process_states
from backend.services.registry_service import emit_scan_events, scan_apps_root
from backend.services.setup_service import is_setup_required

_PROTECTED_PREFIXES = ("/api/", "/ws/", "/p/")
_REGISTRY_POLL_SECONDS = 2.0
_PROCESS_POLL_SECONDS = 5.0
_METRICS_POLL_SECONDS = 10.0
_LOG_POLL_SECONDS = 1.0

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
PANEL_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "font-src 'self'; "
    "connect-src 'self' ws: wss:;"
)


def _is_setup_exempt(method: str, path: str) -> bool:
    if method == "GET" and path == "/api/health":
        return True
    if path == "/api/setup":
        return True
    return False


def apply_security_headers(response: Response, *, path: str) -> None:
    """Attach standard hardening headers to panel responses (excluding /p/ proxied apps)."""
    if path.startswith("/p/"):
        return
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("Content-Security-Policy", PANEL_CSP)


async def _registry_poll_loop(fastapi_app: FastAPI) -> None:
    while True:
        settings: Settings = fastapi_app.state.settings
        result = scan_apps_root(fastapi_app.state.db, settings.apps_root)
        await emit_scan_events(fastapi_app.state.events, result)
        await asyncio.sleep(_REGISTRY_POLL_SECONDS)


async def _process_poll_loop(fastapi_app: FastAPI) -> None:
    while True:
        result = reconcile_process_states(
            fastapi_app.state.db,
            tmux=fastapi_app.state.tmux,
        )
        await emit_reconcile_events(fastapi_app.state.events, result)
        await asyncio.sleep(_PROCESS_POLL_SECONDS)


async def _metrics_poll_loop(fastapi_app: FastAPI) -> None:
    tick = 0
    while True:
        settings: Settings = fastapi_app.state.settings
        collector: MetricsCollector = fastapi_app.state.metrics
        alert_engine: AlertEngine = fastapi_app.state.alert_engine
        db = fastapi_app.state.db
        running_slugs = [
            row["slug"]
            for row in db.execute("SELECT slug FROM apps WHERE status = 'running' ORDER BY slug ASC").fetchall()
        ]
        sample = await asyncio.to_thread(
            collector.collect_sample,
            settings.apps_root,
            running_slugs,
        )
        snapshot = collector.persist_sample(db, sample)
        await emit_metrics_tick(fastapi_app.state.events, snapshot)
        new_alerts = alert_engine.evaluate_snapshot(db, snapshot)
        if new_alerts:
            await emit_new_alerts(fastapi_app.state.events, new_alerts)
        tick += 1
        if tick % 360 == 0:
            rollup_metrics(db)
        await asyncio.sleep(_METRICS_POLL_SECONDS)


async def _log_poll_loop(fastapi_app: FastAPI) -> None:
    tick = 0
    while True:
        log_hub: LogHub = fastapi_app.state.log_hub
        lines = log_hub.poll_once(fastapi_app.state.db)
        if lines:
            await emit_log_events(fastapi_app.state.events, lines)
        tick += 1
        if tick % 3600 == 0:
            log_hub.rotate_and_purge(fastapi_app.state.db)
        await asyncio.sleep(_LOG_POLL_SECONDS)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build and configure the FastAPI application instance."""

    @asynccontextmanager
    async def lifespan(fastapi_app: FastAPI) -> AsyncIterator[None]:
        resolved = settings or load_settings(env_file=Path(".env"))
        conn = init_db(resolved.db_path)
        fastapi_app.state.settings = resolved
        fastapi_app.state.db = conn
        fastapi_app.state.events = event_bus
        fastapi_app.state.rate_limiter = LoginRateLimiter()
        fastapi_app.state.tmux = default_tmux
        fastapi_app.state.console_manager = PtyConsoleManager(tmux=default_tmux)
        fastapi_app.state.metrics = MetricsCollector(tmux=default_tmux)
        fastapi_app.state.log_hub = LogHub()
        fastapi_app.state.alert_engine = AlertEngine()

        scan_apps_root(conn, resolved.apps_root)
        reconcile_process_states(conn, tmux=fastapi_app.state.tmux)

        registry_task = asyncio.create_task(_registry_poll_loop(fastapi_app))
        process_task = asyncio.create_task(_process_poll_loop(fastapi_app))
        metrics_task = asyncio.create_task(_metrics_poll_loop(fastapi_app))
        log_task = asyncio.create_task(_log_poll_loop(fastapi_app))
        try:
            yield
        finally:
            for task in (registry_task, process_task, metrics_task, log_task):
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
            fastapi_app.state.console_manager.close_all()
            conn.close()

    fastapi_app = FastAPI(
        title="Portal App",
        version="0.1.0",
        lifespan=lifespan,
    )

    @fastapi_app.middleware("http")
    async def security_and_setup_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        path = request.url.path
        if path.startswith(_PROTECTED_PREFIXES) and not _is_setup_exempt(request.method, path):
            db = getattr(request.app.state, "db", None)
            if db is not None and is_setup_required(db):
                resp: Response = JSONResponse(
                    status_code=503,
                    content={"setup_required": True},
                )
                apply_security_headers(resp, path=path)
                return resp

        response = await call_next(request)
        apply_security_headers(response, path=path)
        return response

    fastapi_app.include_router(health.router)
    fastapi_app.include_router(setup.router)
    fastapi_app.include_router(auth.router)
    fastapi_app.include_router(users.router)
    fastapi_app.include_router(apps.router)
    fastapi_app.include_router(system.router)
    fastapi_app.include_router(logs.router)
    fastapi_app.include_router(alerts.router)
    fastapi_app.include_router(deployments.router)
    fastapi_app.include_router(audit.router)
    fastapi_app.include_router(ws.router)
    fastapi_app.include_router(proxy.router)

    static_dir = FRONTEND_DIR / "static"
    if static_dir.is_dir():
        fastapi_app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

    index_file = FRONTEND_DIR / "index.html"
    if index_file.is_file():

        @fastapi_app.get("/", include_in_schema=False)
        def serve_spa_index() -> FileResponse:
            return FileResponse(index_file)

    return fastapi_app


app = create_app()
