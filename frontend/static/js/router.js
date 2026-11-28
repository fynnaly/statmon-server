/**
 * Hash-based SPA router and authenticated shell layout (rail, topbar, mobile bottomnav).
 */

import { api } from "./api.js";
import { openConsole } from "./components/console-drawer.js";
import { renderAlertsPage } from "./pages/alerts.js";
import { renderAppStatsPage } from "./pages/app-stats.js";
import { renderNewAppPage } from "./pages/apps.js";
import { renderAuditPage } from "./pages/audit.js";
import { renderDeployPage } from "./pages/deploy.js";
import { renderLoginPage } from "./pages/login.js";
import { renderLogsPage } from "./pages/logs.js";
import { renderOverviewPage } from "./pages/overview.js";
import { renderSetupPage } from "./pages/setup.js";
import { renderStatsPage } from "./pages/stats.js";
import { renderNewUserPage, renderUsersPage } from "./pages/users.js";
import { clearAuth, escapeHtml, getTheme, hasPermission, state, toggleTheme } from "./store.js";
import { stopEventsSocket } from "./ws.js";

const ROUTE_TITLES = {
  overview: "Overview",
  "new-app": "Buat app",
  users: "Pengguna",
  new: "Buat pengguna",
  logs: "Logs",
  alerts: "Alerts",
  deploy: "Deploy",
  stats: "Statistik",
  "app-stats": "Statistik app",
  audit: "Audit Trail",
};

function parseHash() {
  const raw = (location.hash || "#/overview").replace(/^#\/?/, "");
  const [routePart, queryPart] = raw.split("?");
  return {
    route: routePart || "overview",
    query: new URLSearchParams(queryPart || ""),
  };
}

function renderShellChrome(root, route) {
  const user = state.user;
  const initials = (user?.name || user?.username || "U").slice(0, 2).toUpperCase();
  const iconTheme = getTheme() === "dark" ? "light_mode" : "dark_mode";
  const canManageApps = hasPermission("apps:manage");
  const canManageUsers = hasPermission("users:manage");
  const canReadAudit = hasPermission("audit:read");
  const canConsole = hasPermission("console:open");

  root.innerHTML = `
    <header class="topbar">
      <button class="btn menu-btn" id="menuBtn" type="button" aria-label="Buka menu" aria-expanded="false" aria-controls="rail">
        <span class="ms" aria-hidden="true">menu</span>Menu
      </button>
      <a class="wordmark" href="#/overview">portal</a>
      <div class="crumbs" aria-label="Lokasi">
        <span class="sep hide-s" aria-hidden="true">/</span>
        <span class="hide-s">host</span>
        <span class="sep hide-s" aria-hidden="true">/</span>
        <b id="crumbNow">${escapeHtml(ROUTE_TITLES[route] || route)}</b>
      </div>
      <div class="grow"></div>
      <span class="nodechip" data-ws-status>${state.wsConnected ? "Real-time tersambung" : "Menyambung ulang"}</span>
      <button class="btn iconbtn" type="button" data-theme-toggle aria-label="Ganti tema">
        <span class="ms" aria-hidden="true">${iconTheme}</span>
      </button>
      <div class="who">
        <span class="avatar" aria-hidden="true">${escapeHtml(initials)}</span>
        <span class="who-name">${escapeHtml(user?.username || "-")} <span class="role">${escapeHtml(state.role || "")}</span></span>
        <button class="btn quiet" id="logoutBtn" type="button" aria-label="Keluar">
          <span class="ms" aria-hidden="true">logout</span>Keluar
        </button>
      </div>
    </header>

    <div class="shell">
      <nav class="rail" id="rail" aria-label="Navigasi utama">
        <div class="rail-head">
          <span class="rail-group">Menu</span>
          <button class="btn iconbtn quiet" id="railClose" type="button" aria-label="Tutup menu">
            <span class="ms" aria-hidden="true">close</span>
          </button>
        </div>

        <div class="rail-group">Panel</div>
        <a class="navitem" href="#/overview" data-nav="overview"><span class="ms" aria-hidden="true">dashboard</span><span>Overview</span></a>
        ${canManageApps ? `<a class="navitem" href="#/new-app" data-nav="new-app"><span class="ms" aria-hidden="true">add_box</span><span>Buat app</span></a>` : ""}
        ${canManageUsers ? `<a class="navitem" href="#/users" data-nav="users"><span class="ms" aria-hidden="true">group</span><span>Pengguna</span></a>` : ""}
        ${canManageUsers ? `<a class="navitem" href="#/new" data-nav="new"><span class="ms" aria-hidden="true">person_add</span><span>Buat pengguna</span></a>` : ""}
        ${canReadAudit ? `<a class="navitem" href="#/audit" data-nav="audit"><span class="ms" aria-hidden="true">history</span><span>Audit Trail</span></a>` : ""}

        <div class="rail-group">Operasi</div>
        <a class="navitem" href="#/logs" data-nav="logs"><span class="ms" aria-hidden="true">receipt_long</span><span>Logs</span></a>
        <a class="navitem" href="#/alerts" data-nav="alerts"><span class="ms" aria-hidden="true">notifications</span><span>Alerts</span><span class="navcount crit" id="railAlertCount">${state.unreadAlerts || 0}</span></a>
        <a class="navitem" href="#/deploy" data-nav="deploy"><span class="ms" aria-hidden="true">cloud_upload</span><span>Deploy</span></a>
        <a class="navitem" href="#/stats" data-nav="stats"><span class="ms" aria-hidden="true">monitoring</span><span>Statistik</span></a>
        <a class="navitem" href="#/app-stats" data-nav="app-stats"><span class="ms" aria-hidden="true">query_stats</span><span>Statistik app</span></a>

        ${
          canConsole && state.apps.length
            ? `<div class="rail-group">Konsol cepat</div>${state.apps
                .map(
                  (a) =>
                    `<button class="applink" type="button" data-rail-console="${escapeHtml(a.slug)}">
                      <span class="dot ${a.status === "running" ? "" : a.status === "stopped" ? "stop" : "crit"}" aria-hidden="true"></span>
                      <span class="nm">${escapeHtml(a.slug)}</span>
                      <span class="port">:${escapeHtml(a.port || "-")}</span>
                    </button>`
                )
                .join("")}`
            : ""
        }
      </nav>
      <div class="rail-scrim" id="railScrim"></div>

      <main id="main" tabindex="-1"></main>
    </div>

    <nav class="bottomnav" aria-label="Navigasi cepat">
      <a href="#/overview" data-nav="overview"><span class="ms" aria-hidden="true">dashboard</span>Overview</a>
      <a href="#/logs" data-nav="logs"><span class="ms" aria-hidden="true">receipt_long</span>Logs</a>
      <a href="#/alerts" data-nav="alerts"><span class="ms" aria-hidden="true">notifications</span>Alerts</a>
      <a href="#/deploy" data-nav="deploy"><span class="ms" aria-hidden="true">cloud_upload</span>Deploy</a>
      <button type="button" id="bottomMenuBtn" aria-label="Buka menu lengkap"><span class="ms" aria-hidden="true">menu</span>Menu</button>
    </nav>
  `;

  root.querySelectorAll("[data-nav]").forEach((el) => {
    if (el.getAttribute("data-nav") === route) {
      el.setAttribute("aria-current", "page");
    }
  });

  const rail = document.getElementById("rail");
  const railScrim = document.getElementById("railScrim");
  const openRail = () => {
    rail?.classList.add("open");
    railScrim?.classList.add("open");
  };
  const closeRail = () => {
    rail?.classList.remove("open");
    railScrim?.classList.remove("open");
  };

  document.getElementById("menuBtn")?.addEventListener("click", openRail);
  document.getElementById("bottomMenuBtn")?.addEventListener("click", openRail);
  document.getElementById("railClose")?.addEventListener("click", closeRail);
  railScrim?.addEventListener("click", closeRail);

  root.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });

  root.querySelectorAll("[data-rail-console]").forEach((btn) => {
    btn.addEventListener("click", () => {
      closeRail();
      openConsole(btn.getAttribute("data-rail-console"));
    });
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await api.post("/api/auth/logout", null, { skipAuthRedirect: true }).catch(() => {});
    stopEventsSocket();
    clearAuth();
    location.hash = "#/login";
  });
}

export async function navigate() {
  const root = document.getElementById("root");
  if (!root) return;
  const { route, query } = parseHash();

  if (state.setupRequired || route === "setup") {
    renderSetupPage(root);
    return;
  }

  if (!state.user || route === "login") {
    renderLoginPage(root);
    return;
  }

  renderShellChrome(root, route);
  const main = document.getElementById("main");

  switch (route) {
    case "overview":
      await renderOverviewPage(main);
      break;
    case "new-app":
      await renderNewAppPage(main);
      break;
    case "users":
      await renderUsersPage(main);
      break;
    case "new":
      renderNewUserPage(main);
      break;
    case "logs":
      await renderLogsPage(main);
      break;
    case "alerts":
      await renderAlertsPage(main);
      break;
    case "deploy":
      await renderDeployPage(main);
      break;
    case "stats":
      await renderStatsPage(main);
      break;
    case "app-stats":
      await renderAppStatsPage(main, query);
      break;
    case "audit":
      await renderAuditPage(main);
      break;
    default:
      location.hash = "#/overview";
      return;
  }
}
