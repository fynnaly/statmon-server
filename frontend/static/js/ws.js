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
    const txt = el.querySelector(".chip-text");
    if (txt) {
      txt.textContent = connected ? "Rust API" : "Offline";
    } else {
      el.textContent = connected ? "Rust API" : "Offline";
    }
  });
}

export function startEventsSocket() {
  updateBadge(true);
}

export function stopEventsSocket() {
  updateBadge(false);
}
