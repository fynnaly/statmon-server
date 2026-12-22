/**
 * Audit Trail page (#/audit, operator & superadmin) wired to Statmon Rust v0.2.0.
 */

import { api } from "../api.js";
import { renderErrorState, renderForbiddenState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml, hasPermission } from "../store.js";

function fmtTs(ts) {
  if (!ts) return "-";
  return new Date(ts * 1000).toLocaleString("id-ID");
}

export async function renderAuditPage(container) {
  if (!hasPermission("audit:read")) {
    container.innerHTML = `<div class="page">${renderForbiddenState("Minimal role operator diperlukan untuk melihat audit trail.")}</div>`;
    return;
  }

  container.innerHTML = `<div class="page">${renderLoadingState("Memuat audit trail...")}</div>`;

  try {
    const res = await api.get("/api/audit?limit=100");
    const rows = res.entries || [];

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Audit Trail (${rows.length})</h1>
            <p>Rekam jejak kronologis login, perubahan file, kontrol PM2, dan kontrol Android.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="auditRefreshBtn">
              <span class="ms" aria-hidden="true">refresh</span>Refresh
            </button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Waktu</th><th>Aktor</th><th>Role</th><th>Aksi</th><th>Target</th><th>Hasil</th><th>Detail</th></tr></thead>
            <tbody>
              ${
                rows.length
                  ? rows
                      .map(
                        (r) => `
                        <tr>
                          <td data-label="Waktu" class="mono">${escapeHtml(fmtTs(r.ts))}</td>
                          <td data-label="Aktor" class="mono">${escapeHtml(r.username || "-")}</td>
                          <td data-label="Role">${escapeHtml(r.role || "-")}</td>
                          <td data-label="Aksi" class="mono">${escapeHtml(r.action)}</td>
                          <td data-label="Target" class="mono">${escapeHtml(r.target || "-")}</td>
                          <td data-label="Hasil"><span class="role-tag ${r.result === "ok" ? "ok" : "stop"}">${escapeHtml(r.result)}</span></td>
                          <td data-label="Detail" class="mono">${escapeHtml(r.detail || "-")}</td>
                        </tr>
                      `
                      )
                      .join("")
                  : `<tr><td colspan="7">Belum ada catatan audit.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("auditRefreshBtn")?.addEventListener("click", () => {
      renderAuditPage(container);
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderAuditPage(container));
  }
}
