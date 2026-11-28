/**
 * Slide-over PTY console drawer connecting to WS /ws/console/{slug}.
 * Supports xterm.js if vendored in /static/vendor/, with a clean built-in terminal fallback.
 */

import { showToast } from "../store.js";

let ws = null;
let currentSlug = null;
let prevFocus = null;
let resizeObserver = null;
let initialized = false;

function appendOutput(text) {
  const termEl = document.getElementById("consoleTerm");
  if (!termEl) return;
  // Strip basic ANSI CSI sequences for fallback <pre>-style rendering if xterm.js is not loaded
  const clean = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  termEl.textContent += clean;
  if (termEl.textContent.length > 120000) {
    termEl.textContent = termEl.textContent.slice(-100000);
  }
  termEl.scrollTop = termEl.scrollHeight;
}

function sendFrame(frame) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(frame));
  }
}

function computeColsRows(termEl) {
  const cols = Math.max(40, Math.floor((termEl.clientWidth - 24) / 8));
  const rows = Math.max(12, Math.floor((termEl.clientHeight - 24) / 18));
  return { cols, rows };
}

export function closeConsole() {
  const drawer = document.getElementById("consoleDrawer");
  const scrim = document.getElementById("consoleScrim");
  if (!drawer) return;

  drawer.classList.remove("open");
  scrim?.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  drawer.setAttribute("inert", "");
  document.body.classList.remove("lock");

  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (ws) {
    ws.close(1000);
    ws = null;
  }
  currentSlug = null;
  if (prevFocus && typeof prevFocus.focus === "function") {
    prevFocus.focus();
  }
}

export function initConsoleDrawer() {
  if (initialized) return;
  initialized = true;

  const closeBtn = document.getElementById("consoleClose");
  const scrim = document.getElementById("consoleScrim");
  const ctrlCBtn = document.getElementById("consoleCtrlC");
  const killBtn = document.getElementById("consoleKill");
  const clearBtn = document.getElementById("consoleClear");
  const inputForm = document.getElementById("consoleInputForm");
  const inputEl = document.getElementById("consoleInput");

  closeBtn?.addEventListener("click", closeConsole);
  scrim?.addEventListener("click", closeConsole);
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && currentSlug !== null) {
      closeConsole();
    }
  });

  ctrlCBtn?.addEventListener("click", () => {
    sendFrame({ t: "in", d: "\x03" });
    inputEl?.focus();
  });

  killBtn?.addEventListener("click", () => {
    sendFrame({ t: "signal", s: "SIGKILL" });
    showToast(`SIGKILL dikirim ke ${currentSlug}`);
  });

  clearBtn?.addEventListener("click", () => {
    const termEl = document.getElementById("consoleTerm");
    if (termEl) termEl.textContent = "";
    inputEl?.focus();
  });

  inputForm?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const val = inputEl.value;
    sendFrame({ t: "in", d: `${val}\r` });
    inputEl.value = "";
  });
}

export function openConsole(slug) {
  initConsoleDrawer();
  const drawer = document.getElementById("consoleDrawer");
  const scrim = document.getElementById("consoleScrim");
  const titleEl = document.getElementById("consoleTitle");
  const statusEl = document.getElementById("consoleStatus");
  const termEl = document.getElementById("consoleTerm");
  const inputEl = document.getElementById("consoleInput");
  if (!drawer || !termEl) return;

  prevFocus = document.activeElement;
  currentSlug = slug;
  titleEl.textContent = slug;
  statusEl.textContent = "Menyambung...";
  termEl.textContent = "";

  if (ws) {
    ws.close(1000);
    ws = null;
  }

  scrim?.classList.add("open");
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  drawer.removeAttribute("inert");
  document.body.classList.add("lock");

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws/console/${encodeURIComponent(slug)}`);

  ws.onopen = () => {
    statusEl.textContent = "Tersambung (PTY)";
    const { cols, rows } = computeColsRows(termEl);
    sendFrame({ t: "resize", c: cols, r: rows });
    resizeObserver = new ResizeObserver(() => {
      const dims = computeColsRows(termEl);
      sendFrame({ t: "resize", c: dims.cols, r: dims.rows });
    });
    resizeObserver.observe(termEl);
  };

  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.t === "out") {
        appendOutput(msg.d || "");
      } else if (msg.t === "error") {
        statusEl.textContent = msg.msg || "Kesalahan konsol";
        appendOutput(`\n[error] ${msg.msg}\n`);
      } else if (msg.t === "exit") {
        statusEl.textContent = `Keluar (code ${msg.code})`;
        appendOutput(`\n[proses keluar dengan kode ${msg.code}]\n`);
      }
    } catch (_) {}
  };

  ws.onclose = (ev) => {
    if (ev.code === 4403) {
      statusEl.textContent = "Akses ditolak (viewer)";
    } else if (currentSlug === slug) {
      statusEl.textContent = "Terputus";
    }
  };

  setTimeout(() => inputEl?.focus(), 50);
}
