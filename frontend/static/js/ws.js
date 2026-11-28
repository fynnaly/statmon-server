/**
 * Reconnecting /ws/events client with exponential backoff.
 */

import { state } from "./store.js";

const listeners = new Set();
let socket = null;
let retryDelay = 1000;
let reconnectTimer = null;
let stopped = true;

export function onEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyStatus(connected) {
  state.wsConnected = connected;
  document.querySelectorAll("[data-ws-status]").forEach((el) => {
    el.textContent = connected ? "Real-time tersambung" : "Menyambung ulang";
  });
}

export function startEventsSocket() {
  stopped = false;
  clearTimeout(reconnectTimer);
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${proto}//${location.host}/ws/events`);

  socket.onopen = () => {
    retryDelay = 1000;
    notifyStatus(true);
  };

  socket.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      for (const fn of listeners) {
        fn(msg);
      }
    } catch (_) {}
  };

  socket.onclose = (ev) => {
    notifyStatus(false);
    if (stopped || ev.code === 4401 || ev.code === 4503) return;
    reconnectTimer = setTimeout(() => {
      retryDelay = Math.min(retryDelay * 2, 30000);
      startEventsSocket();
    }, retryDelay);
  };
}

export function stopEventsSocket() {
  stopped = true;
  clearTimeout(reconnectTimer);
  if (socket) {
    socket.close(1000);
    socket = null;
  }
  notifyStatus(false);
}
