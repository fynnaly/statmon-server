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
import { renderNetworkPage } from "./pages/network.js";
import { renderNodePage } from "./pages/node.js";
import { renderOverviewPage } from "./pages/overview.js";
import { renderProcessesPage } from "./pages/processes.js";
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
  stats: "Statistik host",
  "app-stats": "Statistik app",
  processes: "Proses",
  network: "Network",
  node: "Node",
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
      <button class="btn cmdk-btn" id="cmdkBtn" type="button" aria-haspopup="dialog">
        <span class="ms" aria-hidden="true">search</span><span class="cmdk-label">Cari atau lompat</span><kbd>Ctrl K</kbd>
      </button>
      <span class="nodechip" data-ws-status><span class="dot ${state.wsConnected ? "" : "warn"}" aria-hidden="true"></span><span class="nodetext">${state.wsConnected ? "Real-time tersambung" : "Menyambung ulang"}</span></span>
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

        <div class="rail-group">Ringkasan</div>
        <a class="navitem" href="#/overview" data-nav="overview"><span class="ms" aria-hidden="true">dashboard</span><span>Overview</span></a>

        <div class="rail-group">Aplikasi</div>
        <a class="navitem" href="#/processes" data-nav="processes"><span class="ms" aria-hidden="true">account_tree</span><span>Proses</span></a>
        ${canManageApps ? `<a class="navitem" href="#/new-app" data-nav="new-app"><span class="ms" aria-hidden="true">add_box</span><span>Buat app</span></a>` : ""}
        <a class="navitem" href="#/deploy" data-nav="deploy"><span class="ms" aria-hidden="true">cloud_upload</span><span>Deploy</span></a>
        <a class="navitem" href="#/app-stats" data-nav="app-stats"><span class="ms" aria-hidden="true">query_stats</span><span>Statistik app</span></a>

        <div class="rail-group">Monitoring</div>
        <a class="navitem" href="#/stats" data-nav="stats"><span class="ms" aria-hidden="true">monitoring</span><span>Statistik host</span></a>
        <a class="navitem" href="#/network" data-nav="network"><span class="ms" aria-hidden="true">lan</span><span>Network</span></a>
        <a class="navitem" href="#/node" data-nav="node"><span class="ms" aria-hidden="true">dns</span><span>Node</span></a>
        <a class="navitem" href="#/logs" data-nav="logs"><span class="ms" aria-hidden="true">receipt_long</span><span>Logs</span></a>
        <a class="navitem" href="#/alerts" data-nav="alerts"><span class="ms" aria-hidden="true">notifications</span><span>Alerts</span><span class="navcount crit" id="railAlertCount">${state.unreadAlerts || 0}</span></a>

        ${
          canManageUsers || canReadAudit
            ? `<div class="rail-group">Administrasi</div>
        ${canManageUsers ? `<a class="navitem" href="#/users" data-nav="users"><span class="ms" aria-hidden="true">group</span><span>Pengguna</span></a>` : ""}
        ${canManageUsers ? `<a class="navitem" href="#/new" data-nav="new"><span class="ms" aria-hidden="true">person_add</span><span>Buat pengguna</span></a>` : ""}
        ${canReadAudit ? `<a class="navitem" href="#/audit" data-nav="audit"><span class="ms" aria-hidden="true">history</span><span>Audit Trail</span></a>` : ""}`
            : ""
        }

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

    <div class="cmdk" id="cmdk" hidden>
      <div class="cmdk-panel" role="dialog" aria-modal="true" aria-label="Cari atau lompat ke halaman">
        <div class="cmdk-field">
          <span class="ms" aria-hidden="true">search</span>
          <input id="cmdkInput" type="text" placeholder="Cari halaman atau app" autocomplete="off" spellcheck="false" aria-label="Cari halaman atau app">
          <kbd>Esc</kbd>
        </div>
        <div class="cmdk-list" id="cmdkList" role="listbox"></div>
      </div>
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

  const cmdkItems = [
    { label: "Overview", hint: "Ringkasan", hash: "#/overview" },
    ...(canManageApps ? [{ label: "Buat app", hint: "Panel", hash: "#/new-app" }] : []),
    ...(canManageUsers
      ? [
          { label: "Pengguna", hint: "Panel", hash: "#/users" },
          { label: "Buat pengguna", hint: "Panel", hash: "#/new" },
        ]
      : []),
    ...(canReadAudit ? [{ label: "Audit Trail", hint: "Panel", hash: "#/audit" }] : []),
    { label: "Proses", hint: "Aplikasi", hash: "#/processes" },
    { label: "Network", hint: "Monitoring", hash: "#/network" },
    { label: "Node", hint: "Monitoring", hash: "#/node" },
    { label: "Logs", hint: "Monitoring", hash: "#/logs" },
    { label: "Alerts", hint: "Monitoring", hash: "#/alerts" },
    { label: "Deploy", hint: "Aplikasi", hash: "#/deploy" },
    { label: "Statistik host", hint: "Monitoring", hash: "#/stats" },
    { label: "Statistik app", hint: "Aplikasi", hash: "#/app-stats" },
    ...state.apps.map((a) => ({
      label: a.slug,
      hint: `App :${a.port || "-"}`,
      hash: `#/app-stats?slug=${encodeURIComponent(a.slug)}`,
    })),
  ];
  const cmdk = document.getElementById("cmdk");
  const cmdkInput = document.getElementById("cmdkInput");
  const cmdkList = document.getElementById("cmdkList");
  let cmdkActive = 0;
  let cmdkShown = [];
  const renderCmdk = () => {
    const q = cmdkInput.value.trim().toLowerCase();
    cmdkShown = cmdkItems.filter((i) => !q || `${i.label} ${i.hint}`.toLowerCase().includes(q));
    cmdkActive = Math.min(cmdkActive, Math.max(0, cmdkShown.length - 1));
    cmdkList.innerHTML = cmdkShown.length
      ? cmdkShown
          .map(
            (i, idx) =>
              `<button type="button" role="option" aria-selected="${idx === cmdkActive}" class="cmdk-item${idx === cmdkActive ? " on" : ""}" data-hash="${escapeHtml(i.hash)}"><span>${escapeHtml(i.label)}</span><span class="cmdk-hint">${escapeHtml(i.hint)}</span></button>`
          )
          .join("")
      : `<div class="cmdk-empty">Tidak ada yang cocok. Coba nama halaman atau app lain.</div>`;
    cmdkList.querySelectorAll("[data-hash]").forEach((el) => {
      el.addEventListener("click", () => {
        closeCmdk();
        location.hash = el.getAttribute("data-hash");
      });
    });
  };
  const openCmdk = () => {
    cmdk.hidden = false;
    cmdkInput.value = "";
    cmdkActive = 0;
    renderCmdk();
    cmdkInput.focus();
  };
  const closeCmdk = () => {
    cmdk.hidden = true;
  };
  document.getElementById("cmdkBtn")?.addEventListener("click", openCmdk);
  cmdk?.addEventListener("click", (ev) => {
    if (ev.target === cmdk) closeCmdk();
  });
  cmdkInput?.addEventListener("input", () => {
    cmdkActive = 0;
    renderCmdk();
  });
  cmdkInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeCmdk();
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      cmdkActive = Math.max(
        0,
        Math.min(cmdkShown.length - 1, cmdkActive + (ev.key === "ArrowDown" ? 1 : -1))
      );
      renderCmdk();
    }
    if (ev.key === "Enter" && cmdkShown[cmdkActive]) {
      closeCmdk();
      location.hash = cmdkShown[cmdkActive].hash;
    }
  });
  if (!window.__statmonCmdkBound) {
    window.__statmonCmdkBound = true;
    document.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        document.getElementById("cmdkBtn")?.click();
      }
    });
  }

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await api.post("/api/auth/logout", null, { skipAuthRedirect: true }).catch(() => {});
    stopEventsSocket();
    clearAuth();
    location.hash = "#/login";
  });
}

let shellSignature = null;

function currentShellSignature() {
  return JSON.stringify({
    user: state.user?.username || "",
    role: state.role || "",
    permissions: [...state.permissions].sort(),
    apps: state.apps.map((a) => a.slug),
  });
}

function updateShellChrome(root, route) {
  const crumb = root.querySelector("#crumbNow");
  if (crumb) crumb.textContent = ROUTE_TITLES[route] || route;
  root.querySelectorAll("[data-nav]").forEach((el) => {
    if (el.getAttribute("data-nav") === route) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  const alertCount = root.querySelector("#railAlertCount");
  if (alertCount) alertCount.textContent = String(state.unreadAlerts || 0);
  const wsChip = root.querySelector("[data-ws-status]");
  if (wsChip) {
    wsChip.innerHTML = `<span class="dot ${state.wsConnected ? "" : "warn"}" aria-hidden="true"></span><span class="nodetext">${state.wsConnected ? "Real-time tersambung" : "Menyambung ulang"}</span>`;
  }
  root.querySelector("#rail")?.classList.remove("open");
  root.querySelector("#railScrim")?.classList.remove("open");
  root.querySelector("#menuBtn")?.setAttribute("aria-expanded", "false");
}

export async function navigate() {
  const root = document.getElementById("root");
  if (!root) return;
  const { route, query } = parseHash();

  if (state.setupRequired || route === "setup") {
    shellSignature = null;
    renderSetupPage(root);
    return;
  }

  if (!state.user || route === "login") {
    shellSignature = null;
    renderLoginPage(root);
    return;
  }

  const signature = currentShellSignature();
  if (shellSignature === signature && document.getElementById("main")) {
    updateShellChrome(root, route);
  } else {
    renderShellChrome(root, route);
    shellSignature = signature;
  }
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
    case "processes":
      await renderProcessesPage(main);
      break;
    case "network":
      await renderNetworkPage(main);
      break;
    case "node":
      await renderNodePage(main);
      break;
    case "audit":
      await renderAuditPage(main);
      break;
    default:
      location.hash = "#/overview";
      return;
  }
}
