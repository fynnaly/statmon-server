/**
 * Chronological Audit Trail page (#/audit, admin only).
 */

import { api } from "../api.js";
import { renderErrorState, renderForbiddenState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml, hasPermission } from "../store.js";

let actorFilter = "";
let actionFilter = "";

export async function renderAuditPage(container) {
  if (!hasPermission("audit:read")) {
    container.innerHTML = `<div class="page">${renderForbiddenState("Hanya admin yang dapat melihat audit trail.")}</div>`;
    return;
  }

  container.innerHTML = `<div class="page">${renderLoadingState("Memuat audit trail...")}</div>`;

  try {
    const params = new URLSearchParams({ limit: "100" });
    if (actorFilter) params.set("actor", actorFilter);
    if (actionFilter) params.set("action", actionFilter);
    const rows = await api.get(`/api/audit?${params.toString()}`);

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Audit Trail</h1>
            <p>Rekam jejak seluruh aksi penting di panel (siapa melakukan apa, kapan, dan dari IP mana).</p>
          </div>
        </div>

        <div class="toolbar">
          <label class="search" for="auditActorInput">
            <span class="ms" aria-hidden="true">person</span>
            <input id="auditActorInput" value="${escapeHtml(actorFilter)}" placeholder="Filter username / actor ID" autocomplete="off">
          </label>
          <label class="search" for="auditActionInput">
            <span class="ms" aria-hidden="true">search</span>
            <input id="auditActionInput" value="${escapeHtml(actionFilter)}" placeholder="Filter aksi (mis. app.start)" autocomplete="off">
          </label>
          <button class="btn" type="button" id="auditFilterBtn">Terapkan</button>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Waktu</th><th>Aktor</th><th>Aksi</th><th>Target</th><th>IP</th><th>Detail</th></tr></thead>
            <tbody>
              ${
                rows.length
                  ? rows
                      .map(
                        (r) => `
                        <tr>
                          <td data-label="Waktu" class="mono">${escapeHtml(r.ts)}</td>
                          <td data-label="Aktor">${escapeHtml(r.actor_username || r.actor_id || "system")}</td>
                          <td data-label="Aksi" class="mono">${escapeHtml(r.action)}</td>
                          <td data-label="Target" class="mono">${escapeHtml(r.target || "-")}</td>
                          <td data-label="IP" class="mono">${escapeHtml(r.ip || "-")}</td>
                          <td data-label="Detail" class="mono">${escapeHtml(r.detail ? JSON.stringify(r.detail) : "-")}</td>
                        </tr>
                      `
                      )
                      .join("")
                  : `<tr><td colspan="6">Tidak ada catatan audit untuk filter ini.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("auditFilterBtn")?.addEventListener("click", () => {
      actorFilter = document.getElementById("auditActorInput").value.trim();
      actionFilter = document.getElementById("auditActionInput").value.trim();
      renderAuditPage(container);
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderAuditPage(container));
  }
}
