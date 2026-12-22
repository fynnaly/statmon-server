/**
 * Global client state store, theme persistence, toast, and modal helpers.
 */

export const ALLOWED_ICONS = [
  "badge",
  "point_of_sale",
  "database",
  "chat",
  "public",
  "inventory_2",
  "school",
  "analytics",
  "api",
  "settings",
];

export const state = {
  user: null,
  role: null,
  permissions: new Set(),
  setupRequired: false,
  apps: [],
  unreadAlerts: 0,
  wsConnected: false,
  appViewMode: localStorage.getItem("portal-app-view") || "table",
};

export function hasPermission(perm) {
  return state.permissions.has(perm);
}

function derivePermissions(role) {
  const r = String(role || "").toLowerCase();
  if (r === "superadmin" || r === "admin") {
    return [
      "apps:manage",
      "apps:control",
      "users:manage",
      "audit:read",
      "android:control",
      "android:admin",
      "fs:write",
    ];
  }
  if (r === "operator") {
    return ["apps:control", "audit:read", "android:control", "fs:write"];
  }
  if (r === "developer") {
    return ["fs:write"];
  }
  return [];
}

export function setAuth(authPayload) {
  state.user = authPayload.user || null;
  state.role = authPayload.role || authPayload.user?.role || null;
  const perms = Array.isArray(authPayload.permissions)
    ? authPayload.permissions
    : derivePermissions(state.role);
  state.permissions = new Set(perms);
  state.setupRequired = false;
}

export function clearAuth() {
  state.user = null;
  state.role = null;
  state.permissions = new Set();
}

export function getTheme() {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

export function toggleTheme() {
  const next = getTheme() === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem("portal-theme", next);
  } catch (_) {}
  document.querySelectorAll("[data-theme-toggle] .ms").forEach((el) => {
    el.textContent = next === "dark" ? "light_mode" : "dark_mode";
  });
  return next;
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById("toast");
  const msgEl = document.getElementById("toastMsg");
  if (!el || !msgEl) return;
  msgEl.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3000);
}

export function confirmDialog({ title, body, confirmLabel = "Lanjutkan", danger = true }) {
  return new Promise((resolve) => {
    const modal = document.getElementById("confirmModal");
    const scrim = document.getElementById("modalScrim");
    const titleEl = document.getElementById("modalTitle");
    const bodyEl = document.getElementById("modalBody");
    const okBtn = document.getElementById("modalConfirm");
    const cancelBtn = document.getElementById("modalCancel");
    const prevFocus = document.activeElement;

    titleEl.textContent = title;
    bodyEl.textContent = body;
    okBtn.textContent = confirmLabel;
    okBtn.className = danger ? "btn danger" : "btn primary";

    const close = (result) => {
      modal.classList.remove("open");
      scrim.classList.remove("open");
      modal.setAttribute("aria-hidden", "true");
      modal.setAttribute("inert", "");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      scrim.removeEventListener("click", onCancel);
      document.removeEventListener("keydown", onKey);
      if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
      resolve(result);
    };

    const onOk = () => close(true);
    const onCancel = () => close(false);
    const onKey = (ev) => {
      if (ev.key === "Escape") close(false);
    };

    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    scrim.addEventListener("click", onCancel);
    document.addEventListener("keydown", onKey);

    scrim.classList.add("open");
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    modal.removeAttribute("inert");
    cancelBtn.focus();
  });
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
