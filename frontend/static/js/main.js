/**
 * Frontend SPA entrypoint: checks setup & session state, starts /ws/events, and runs router.
 */

import { api } from "./api.js";
import { navigate } from "./router.js";
import { clearAuth, setAuth, state } from "./store.js";
import { onEvent, startEventsSocket } from "./ws.js";

async function bootstrap() {
  try {
    const setupStatus = await api.get("/api/setup", { skipAuthRedirect: true });
    if (setupStatus.setup_required) {
      state.setupRequired = true;
      location.hash = "#/setup";
    } else {
      try {
        const auth = await api.get("/api/auth/me", { skipAuthRedirect: true });
        setAuth(auth);
        startEventsSocket();
      } catch (_) {
        clearAuth();
        if (location.hash !== "#/login") {
          location.hash = "#/login";
        }
      }
    }
  } catch (_) {
    // Fallback to login route if initial check fails
  }

  onEvent((ev) => {
    if (ev.e === "alert.new") {
      state.unreadAlerts += 1;
      const badge = document.getElementById("railAlertCount");
      if (badge) badge.textContent = String(state.unreadAlerts);
    }
    if (ev.e === "app.status" && location.hash.startsWith("#/overview")) {
      navigate();
    }
  });

  window.addEventListener("hashchange", () => {
    if (state.user && !state.wsConnected) {
      startEventsSocket();
    }
    navigate();
  });

  await navigate();
}

bootstrap();
