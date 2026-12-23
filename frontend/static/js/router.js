/**
 * Hash-based SPA router and authenticated shell for StatMon on Termux.
 * Sidebar and topbar mount once per session; route changes swap only #main.
 */

import { api } from "./api.js";
import { renderAndroidAppsPage } from "./pages/android-apps.js";
import { renderAndroidSystemPage } from "./pages/android-system.js";
import { renderAuditPage } from "./pages/audit.js";
import { renderFilesPage } from "./pages/files.js";
import { renderLoginPage } from "./pages/login.js";
import { renderNetworkPage } from "./pages/network.js";
import { renderNodePage } from "./pages/node.js";
import { renderOverviewPage } from "./pages/overview.js";
import { renderProcessesPage } from "./pages/processes.js";
import { renderSetupPage } from "./pages/setup.js";
import { renderNewUserPage, renderUsersPage } from "./pages/users.js";
import { clearAuth, escapeHtml, getTheme, hasPermission, state, toggleTheme } from "./store.js";
import { stopEventsSocket } from "./ws.js";

const ROUTE_TITLES = {
  overview: "Ringkasan",
  processes: "Proses PM2",
  "android-apps": "Aplikasi Android",
  files: "Berkas",
  node: "Host Termux",
  network: "Jaringan",
  "android-system": "Android & Root",
  users: "Pengguna",
  new: "Buat pengguna",
  audit: "Audit",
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
        <span class="ms" aria-hidden="true">menu</span>Menu
      </button>
      <a class="wordmark" href="#/overview">statmon</a>
      <div class="crumbs" aria-label="Lokasi">
        <span class="sep hide-s" aria-hidden="true">/</span>
        <span class="hide-s">termux-proot</span>
        <span class="sep hide-s" aria-hidden="true">/</span>
        <b id="crumbNow">${escapeHtml(ROUTE_TITLES[route] || route)}</b>
      </div>
      <button class="btn cmdk-btn" id="cmdkBtn" type="button" aria-haspopup="dialog">
        <span class="ms" aria-hidden="true">search</span><span class="cmdk-label">Cari halaman</span><kbd>Ctrl K</kbd>
      </button>
      <div class="grow"></div>
      <span class="nodechip" data-ws-status><span class="dot" aria-hidden="true"></span><span class="nodetext">API Rust aktif</span></span>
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
        <a class="navitem" href="#/overview" data-nav="overview"><span class="ms" aria-hidden="true">dashboard</span><span>Ringkasan</span></a>

        <div class="rail-group">Aplikasi</div>
        <a class="navitem" href="#/processes" data-nav="processes"><span class="ms" aria-hidden="true">account_tree</span><span>Proses PM2</span></a>
        <a class="navitem" href="#/android-apps" data-nav="android-apps"><span class="ms" aria-hidden="true">apps</span><span>Aplikasi Android</span></a>
        <a class="navitem" href="#/files" data-nav="files"><span class="ms" aria-hidden="true">folder</span><span>Berkas</span></a>

        <div class="rail-group">Perangkat</div>
        <a class="navitem" href="#/node" data-nav="node"><span class="ms" aria-hidden="true">terminal</span><span>Host Termux</span></a>
        <a class="navitem" href="#/network" data-nav="network"><span class="ms" aria-hidden="true">lan</span><span>Jaringan</span></a>
        <a class="navitem" href="#/android-system" data-nav="android-system"><span class="ms" aria-hidden="true">memory</span><span>Android & Root</span></a>

        ${
          canManageUsers || canReadAudit
            ? `<div class="rail-group">Pengelolaan</div>
        ${canManageUsers ? `<a class="navitem" href="#/users" data-nav="users"><span class="ms" aria-hidden="true">group</span><span>Pengguna</span></a>` : ""}
        ${canManageUsers ? `<a class="navitem" href="#/new" data-nav="new"><span class="ms" aria-hidden="true">person_add</span><span>Buat pengguna</span></a>` : ""}
        ${canReadAudit ? `<a class="navitem" href="#/audit" data-nav="audit"><span class="ms" aria-hidden="true">history</span><span>Audit</span></a>` : ""}`
            : ""
        }
      </nav>
      <div class="rail-scrim" id="railScrim"></div>

      <main id="main" tabindex="-1"></main>
    </div>

    <div class="cmdk" id="cmdk" hidden>
      <div class="cmdk-panel" role="dialog" aria-modal="true" aria-label="Cari halaman">
        <div class="cmdk-field">
          <span class="ms" aria-hidden="true">search</span>
          <input id="cmdkInput" type="text" placeholder="Cari halaman" autocomplete="off" spellcheck="false" aria-label="Cari halaman">
          <kbd>Esc</kbd>
        </div>
        <div class="cmdk-list" id="cmdkList" role="listbox"></div>
      </div>
    </div>

    <nav class="bottomnav" aria-label="Navigasi cepat">
      <a href="#/overview" data-nav="overview"><span class="ms" aria-hidden="true">dashboard</span>Ringkasan</a>
      <a href="#/processes" data-nav="processes"><span class="ms" aria-hidden="true">account_tree</span>Proses</a>
      <a href="#/android-apps" data-nav="android-apps"><span class="ms" aria-hidden="true">apps</span>Android</a>
      <a href="#/files" data-nav="files"><span class="ms" aria-hidden="true">folder</span>Berkas</a>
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
    document.getElementById("menuBtn")?.setAttribute("aria-expanded", "true");
  };
  const closeRail = () => {
    rail?.classList.remove("open");
    railScrim?.classList.remove("open");
    document.getElementById("menuBtn")?.setAttribute("aria-expanded", "false");
  };

  document.getElementById("menuBtn")?.addEventListener("click", openRail);
  document.getElementById("bottomMenuBtn")?.addEventListener("click", openRail);
  document.getElementById("railClose")?.addEventListener("click", closeRail);
  railScrim?.addEventListener("click", closeRail);

  root.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });

  const cmdkItems = [
    { label: "Ringkasan", hint: "Ringkasan", hash: "#/overview" },
    { label: "Proses PM2", hint: "Aplikasi", hash: "#/processes" },
    { label: "Aplikasi Android", hint: "Aplikasi", hash: "#/android-apps" },
    { label: "Berkas", hint: "Aplikasi", hash: "#/files" },
    { label: "Host Termux", hint: "Perangkat", hash: "#/node" },
    { label: "Jaringan", hint: "Perangkat", hash: "#/network" },
    { label: "Android & Root", hint: "Perangkat", hash: "#/android-system" },
    ...(canManageUsers
      ? [
          { label: "Pengguna", hint: "Pengelolaan", hash: "#/users" },
          { label: "Buat pengguna", hint: "Pengelolaan", hash: "#/new" },
        ]
      : []),
    ...(canReadAudit ? [{ label: "Audit", hint: "Pengelolaan", hash: "#/audit" }] : []),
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
      : `<div class="cmdk-empty">Tidak ada halaman yang cocok.</div>`;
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
  });
}

function updateShellChrome(root, route) {
  const crumb = root.querySelector("#crumbNow");
  if (crumb) crumb.textContent = ROUTE_TITLES[route] || route;
  root.querySelectorAll("[data-nav]").forEach((el) => {
    if (el.getAttribute("data-nav") === route) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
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
    case "processes":
      await renderProcessesPage(main);
      break;
    case "android-apps":
      await renderAndroidAppsPage(main);
      break;
    case "files":
      await renderFilesPage(main, query);
      break;
    case "node":
      await renderNodePage(main);
      break;
    case "network":
      await renderNetworkPage(main);
      break;
    case "android-system":
      await renderAndroidSystemPage(main);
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
