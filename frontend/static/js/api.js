/**
 * Thin REST API client with automatic 503 (setup_required) & 401 redirect handling.
 */

import { clearAuth, state } from "./store.js";

export class ApiError extends Error {
  constructor(status, detail, data = null) {
    super(detail || `HTTP ${status}`);
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest(path, options = {}) {
  const { method = "GET", body = null, skipAuthRedirect = false } = options;
  const headers = {};
  if (body !== null) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => null)
    : await res.text().catch(() => null);

  if (!res.ok) {
    if (res.status === 503 && data && data.setup_required) {
      state.setupRequired = true;
      if (!skipAuthRedirect && location.hash !== "#/setup") {
        location.hash = "#/setup";
      }
    } else if (res.status === 401 && !skipAuthRedirect) {
      clearAuth();
      if (location.hash !== "#/login") {
        location.hash = "#/login";
      }
    }
    const msg = (data && (data.error || data.detail || data.message)) || res.statusText || `HTTP ${res.status}`;
    throw new ApiError(res.status, msg, data);
  }

  return data;
}

export const api = {
  get: (path, opts) => apiRequest(path, { ...opts, method: "GET" }),
  post: (path, body = null, opts) => apiRequest(path, { ...opts, method: "POST", body }),
  put: (path, body = null, opts) => apiRequest(path, { ...opts, method: "PUT", body }),
  patch: (path, body = null, opts) => apiRequest(path, { ...opts, method: "PATCH", body }),
  del: (path, opts) => apiRequest(path, { ...opts, method: "DELETE" }),
};
