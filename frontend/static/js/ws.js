/**
 * Connection status indicator (statmon-rust uses HTTP polling instead of /ws/events).
 */

import { state } from "./store.js";

const listeners = new Set();

export function onEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function updateBadge(connected) {
  state.wsConnected = connected;
  document.querySelectorAll("[data-ws-status]").forEach((el) => {
    el.textContent = connected ? "Rust API aktif" : "Offline";
  });
}

export function startEventsSocket() {
  updateBadge(true);
}

export function stopEventsSocket() {
  updateBadge(false);
}
