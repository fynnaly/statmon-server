/**
 * Alerts page (#/alerts) with severity filter, individual ack, and ack-all.
 */

import { api } from "../api.js";
import { renderEmptyState, renderErrorState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml, hasPermission, showToast, state } from "../store.js";

let currentSeverity = "";

export async function renderAlertsPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat daftar alert...")}</div>`;

  try {
    const qs = currentSeverity ? `?severity=${encodeURIComponent(currentSeverity)}` : "";
    const res = await api.get(`/api/alerts${qs}`);
    const items = res.items || [];
    state.unreadAlerts = res.unread_count || 0;
    const canAck = hasPermission("apps:control");

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Alerts</h1>
            <p>Satu masalah satu baris dengan deduplikasi otomatis (${res.unread_count} belum dibaca).</p>
          </div>
          ${
            canAck && res.unread_count > 0
              ? `<div class="actions"><button class="btn" type="button" id="ackAllBtn"><span class="ms" aria-hidden="true">done_all</span>Tandai semua dibaca</button></div>`
              : ""
          }
        </div>

        <div class="toolbar">
          ${[
            ["", "Semua"],
            ["critical", "Kritis"],
            ["warning", "Peringatan"],
            ["info", "Info"],
          ]
            .map(
              ([sev, lbl]) =>
                `<button class="chip" type="button" data-sev="${sev}" aria-pressed="${currentSeverity === sev}">${lbl}</button>`
            )
            .join("")}
        </div>

        ${
          items.length
            ? `<div class="alertlist">${items
                .map(
                  (a) => `
                  <div class="alertcard" data-read="${a.acked_at ? "1" : "0"}">
                    <span class="dot ${a.severity === "critical" ? "crit" : a.severity === "warning" ? "warn" : "info"}" aria-hidden="true"></span>
                    <div>
                      <b>${escapeHtml(a.kind)}${a.app_id ? ` · ${escapeHtml(a.app_id)}` : ""}</b>
                      <p>${escapeHtml(a.msg)}</p>
                      <div class="ameta">
                        <span>Terjadi ${a.count}x</span>
                        <span>Terakhir: ${escapeHtml(a.last_seen)}</span>
                      </div>
                    </div>
                    <div class="actions">
                      ${
                        canAck && !a.acked_at
                          ? `<button class="btn" type="button" data-ack-id="${a.id}">Tandai dibaca</button>`
                          : `<span class="role-tag">${a.acked_at ? "Dibaca" : escapeHtml(a.severity)}</span>`
                      }
                    </div>
                  </div>
                `
                )
                .join("")}</div>`
            : renderEmptyState({
                title: "Tidak ada alert",
                description: "Seluruh proses dan resource berada di dalam batas normal.",
              })
        }
      </div>
    `;

    container.querySelectorAll("[data-sev]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentSeverity = btn.getAttribute("data-sev");
        renderAlertsPage(container);
      });
    });

    container.querySelectorAll("[data-ack-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-ack-id");
        btn.disabled = true;
        await api.patch(`/api/alerts/${id}`, { action: "ack" });
        showToast("Alert ditandai dibaca");
        renderAlertsPage(container);
      });
    });

    document.getElementById("ackAllBtn")?.addEventListener("click", async () => {
      await api.post("/api/alerts/ack-all");
      showToast("Semua alert ditandai dibaca");
      renderAlertsPage(container);
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderAlertsPage(container));
  }
}
