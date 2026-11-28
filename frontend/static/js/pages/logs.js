/**
 * Centralized Logs page (#/logs) with level chips, app filter, text search, and cursor pagination.
 */

import { api } from "../api.js";
import { renderEmptyState, renderErrorState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml } from "../store.js";

const filter = { level: "", app: "", q: "" };
let loadedItems = [];
let nextCursor = null;

async function fetchLogs(append = false) {
  const params = new URLSearchParams({ limit: "50" });
  if (filter.level) params.set("level", filter.level);
  if (filter.app) params.set("app", filter.app);
  if (filter.q) params.set("q", filter.q);
  if (append && nextCursor) params.set("cursor", String(nextCursor));
  return api.get(`/api/logs?${params.toString()}`);
}

export async function renderLogsPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat log terpusat...")}</div>`;

  try {
    const [apps, logsRes] = await Promise.all([api.get("/api/apps"), fetchLogs(false)]);
    loadedItems = logsRes.items || [];
    nextCursor = logsRes.next_cursor;
    const counts = logsRes.counts || {};

    const renderList = () => {
      const listEl = document.getElementById("logRowsHost");
      if (!listEl) return;
      if (!loadedItems.length) {
        listEl.innerHTML = renderEmptyState({
          title: "Tidak ada log yang cocok",
          description: "Perluas filter level, pilih semua app, atau hapus kata pencarian.",
          ctaLabel: "Reset filter",
          onCtaId: "logEmptyResetBtn",
        });
        document.getElementById("logEmptyResetBtn")?.addEventListener("click", () => {
          filter.level = "";
          filter.app = "";
          filter.q = "";
          renderLogsPage(container);
        });
        return;
      }

      listEl.innerHTML = `<div class="loglist">${loadedItems
        .map(
          (row) => `
          <div class="logline">
            <span class="lt">${new Date(row.ts * 1000).toLocaleTimeString("id-ID")}</span>
            <span class="lv ${escapeHtml(row.level)}">${escapeHtml(row.level.toUpperCase())}</span>
            <span class="lapp">${escapeHtml(row.source)}</span>
            <span>${escapeHtml(row.msg)}</span>
          </div>
        `
        )
        .join("")}</div>`;
    };

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Logs</h1>
            <p>Agregasi log app dan panel. Filter dan pencarian dievaluasi langsung di server.</p>
          </div>
        </div>

        <div class="toolbar">
          ${[
            ["", "Semua"],
            ["error", "Error"],
            ["warn", "Peringatan"],
            ["info", "Info"],
            ["debug", "Debug"],
          ]
            .map(
              ([val, lbl]) =>
                `<button class="chip" type="button" data-level="${val}" aria-pressed="${filter.level === val}">${lbl}</button>`
            )
            .join("")}
          <label class="search" for="logQueryInput">
            <span class="ms" aria-hidden="true">search</span>
            <input id="logQueryInput" value="${escapeHtml(filter.q)}" placeholder="Cari pesan log..." autocomplete="off">
          </label>
          <select id="logAppFilter" style="width:auto" aria-label="Filter app">
            <option value="">Semua app</option>
            ${apps.map((a) => `<option value="${escapeHtml(a.slug)}" ${filter.app === a.slug ? "selected" : ""}>${escapeHtml(a.slug)}</option>`).join("")}
          </select>
        </div>

        <div class="logbar">
          <span>Ditampilkan ${loadedItems.length} baris</span>
          <span>Error: ${counts.error || 0} · Warn: ${counts.warn || 0} · Info: ${counts.info || 0}</span>
        </div>

        <div id="logRowsHost"></div>

        <div style="margin-top:12px">
          <button class="btn" type="button" id="logMoreBtn" ${nextCursor ? "" : "hidden"}>
            <span class="ms" aria-hidden="true">expand_more</span>Muat lebih banyak
          </button>
        </div>
      </div>
    `;

    renderList();

    container.querySelectorAll("[data-level]").forEach((btn) => {
      btn.addEventListener("click", () => {
        filter.level = btn.getAttribute("data-level");
        renderLogsPage(container);
      });
    });

    document.getElementById("logAppFilter")?.addEventListener("change", (ev) => {
      filter.app = ev.target.value;
      renderLogsPage(container);
    });

    let qTimer = null;
    document.getElementById("logQueryInput")?.addEventListener("input", (ev) => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => {
        filter.q = ev.target.value.trim();
        renderLogsPage(container);
      }, 300);
    });

    document.getElementById("logMoreBtn")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      const more = await fetchLogs(true);
      loadedItems = loadedItems.concat(more.items || []);
      nextCursor = more.next_cursor;
      btn.hidden = !nextCursor;
      btn.disabled = false;
      renderList();
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderLogsPage(container));
  }
}
