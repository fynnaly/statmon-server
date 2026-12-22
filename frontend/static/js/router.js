/**
 * Hash-based SPA router and responsive shell layout for Statmon Rust v0.3.0 (ARSITEKTUR.md).
 */

import { api } from "./api.js";
import { renderAnalyticsPage } from "./pages/analytics.js";
import { renderAndroidAppsPage } from "./pages/android-apps.js";
import { renderAndroidSystemPage } from "./pages/android-system.js";
import { renderAuditPage } from "./pages/audit.js";
import { renderFilesPage } from "./pages/files.js";
import { renderLoginPage } from "./pages/login.js";
import { renderOverviewPage, stopOverviewTimer } from "./pages/overview.js";
import { renderSetupPage } from "./pages/setup.js";
import { renderNewUserPage, renderUsersPage } from "./pages/users.js";
import { renderVpsPage } from "./pages/vps.js";
import { clearAuth, escapeHtml, getTheme, hasPermission, state, toggleTheme } from "./store.js";
import { stopEventsSocket } from "./ws.js";

const ROUTE_TITLES = {
  overview: "Ringkasan",
  analytics: "Statistik & Analisis",
  vps: "Panel VPS",
  "android-apps": "Aplikasi Android",
  "android-system": "Android & Root",
  files: "File Manager RBAC",
  users: "Pengguna",
  new: "Buat pengguna",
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
  const initials = (user?.username || "U").slice(0, 2).toUpperCase();
  const iconTheme = getTheme() === "dark" ? "light_mode" : "dark_mode";
  const canManageUsers = hasPermission("users:manage");
  const canReadAudit = hasPermission("audit:read");

  root.innerHTML = `
    <header class="topbar">
      <button class="btn menu-btn" id="menuBtn" type="button" aria-label="Buka menu" aria-expanded="false" aria-controls="rail">
        <span class="ms" aria-hidden="true">menu</span><span class="btn-label">Menu</span>
      </button>
      <a class="wordmark" href="#/overview">statmon</a>
      <div class="crumbs" aria-label="Lokasi">
        <span class="sep hide-s" aria-hidden="true">/</span>
        <span class="hide-s">infinix-x650c</span>
        <span class="sep hide-s" aria-hidden="true">/</span>
        <b id="crumbNow">${escapeHtml(ROUTE_TITLES[route] || route)}</b>
      </div>
      <div class="grow"></div>
      <span class="nodechip" data-ws-status><span class="dot" aria-hidden="true"></span><span class="chip-text">Rust API</span></span>
      <button class="btn iconbtn" type="button" data-theme-toggle aria-label="Ganti tema">
        <span class="ms" aria-hidden="true">${iconTheme}</span>
      </button>
      <div class="who">
        <span class="avatar" aria-hidden="true">${escapeHtml(initials)}</span>
        <span class="who-name">${escapeHtml(user?.username || "-")} <span class="role">${escapeHtml(state.role || "")}</span></span>
        <button class="btn quiet" id="logoutBtn" type="button" aria-label="Keluar">
          <span class="ms" aria-hidden="true">logout</span><span class="btn-label">Keluar</span>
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

        <div class="rail-group">Monitoring & VPS</div>
        <a class="navitem" href="#/overview" data-nav="overview"><span class="ms" aria-hidden="true">dashboard</span><span>Ringkasan</span></a>
        <a class="navitem" href="#/analytics" data-nav="analytics"><span class="ms" aria-hidden="true">monitoring</span><span>Statistik & Analisis</span></a>
        <a class="navitem" href="#/vps" data-nav="vps"><span class="ms" aria-hidden="true">dns</span><span>Panel VPS</span></a>

        <div class="rail-group">Android & Filesystem</div>
        <a class="navitem" href="#/android-apps" data-nav="android-apps"><span class="ms" aria-hidden="true">apps</span><span>Aplikasi Android</span></a>
        <a class="navitem" href="#/android-system" data-nav="android-system"><span class="ms" aria-hidden="true">memory</span><span>Android & Root</span></a>
        <a class="navitem" href="#/files" data-nav="files"><span class="ms" aria-hidden="true">folder</span><span>File Manager</span></a>

        ${
          canManageUsers || canReadAudit
            ? `<div class="rail-group">Keamanan & RBAC</div>`
            : ""
        }
        ${canManageUsers ? `<a class="navitem" href="#/users" data-nav="users"><span class="ms" aria-hidden="true">group</span><span>Pengguna</span></a>` : ""}
        ${canManageUsers ? `<a class="navitem" href="#/new" data-nav="new"><span class="ms" aria-hidden="true">person_add</span><span>Buat pengguna</span></a>` : ""}
        ${canReadAudit ? `<a class="navitem" href="#/audit" data-nav="audit"><span class="ms" aria-hidden="true">history</span><span>Audit Trail</span></a>` : ""}
      </nav>
      <div class="rail-scrim" id="railScrim"></div>

      <main id="main" tabindex="-1"></main>
    </div>

    <nav class="bottomnav" aria-label="Navigasi cepat">
      <a href="#/overview" data-nav="overview"><span class="ms" aria-hidden="true">dashboard</span>Ringkas</a>
      <a href="#/analytics" data-nav="analytics"><span class="ms" aria-hidden="true">monitoring</span>Statistik</a>
      <a href="#/vps" data-nav="vps"><span class="ms" aria-hidden="true">dns</span>VPS</a>
      <a href="#/android-apps" data-nav="android-apps"><span class="ms" aria-hidden="true">apps</span>Apps</a>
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
  const menuBtn = document.getElementById("menuBtn");
  const openRail = () => {
    rail?.classList.add("open");
    railScrim?.classList.add("open");
    document.body.classList.add("lock");
    menuBtn?.setAttribute("aria-expanded", "true");
  };
  const closeRail = () => {
    rail?.classList.remove("open");
    railScrim?.classList.remove("open");
    document.body.classList.remove("lock");
    menuBtn?.setAttribute("aria-expanded", "false");
  };

  menuBtn?.addEventListener("click", () => {
    if (rail?.classList.contains("open")) {
      closeRail();
    } else {
      openRail();
    }
  });
  document.getElementById("bottomMenuBtn")?.addEventListener("click", openRail);
  document.getElementById("railClose")?.addEventListener("click", closeRail);
  railScrim?.addEventListener("click", closeRail);
  rail?.querySelectorAll("a.navitem").forEach((link) => {
    link.addEventListener("click", closeRail);
  });

  root.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    stopOverviewTimer();
    await api.post("/api/auth/logout", null, { skipAuthRedirect: true }).catch(() => {});
    stopEventsSocket();
    clearAuth();
    location.hash = "#/login";
  });
}

export async function navigate() {
  stopOverviewTimer();
  document.body.classList.remove("lock");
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
    case "analytics":
      await renderAnalyticsPage(main);
      break;
    case "vps":
      await renderVpsPage(main);
      break;
    case "android-apps":
      await renderAndroidAppsPage(main);
      break;
    case "android-system":
      await renderAndroidSystemPage(main);
      break;
    case "files":
      await renderFilesPage(main, query);
      break;
    case "users":
      await renderUsersPage(main);
      break;
    case "new":
      renderNewUserPage(main);
      break;
    case "audit":
      await renderAuditPage(main);
      break;
    default:
      location.hash = "#/overview";
      return;
  }
}
