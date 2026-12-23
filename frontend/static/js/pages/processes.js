/**
 * Process manager (#/processes): PM2-style list of every registered app
 * process with live CPU/RAM and start, stop, restart, console actions.
 */

import { api } from "../api.js";
import { openConsole } from "../components/console-drawer.js";
import { renderEmptyState, renderErrorState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml, hasPermission, showToast, state } from "../store.js";

function statusTag(status) {
  if (status === "running") return `<span class="role-tag ok">jalan</span>`;
  if (status === "stopped") return `<span class="role-tag stop">berhenti</span>`;
  if (status === "crashed") return `<span class="role-tag stop">crashed</span>`;
  return `<span class="role-tag warn">broken</span>`;
}

export async function renderProcessesPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat daftar proses...")}</div>`;

  try {
    const [sys, apps] = await Promise.all([api.get("/api/system"), api.get("/api/apps")]);
    state.apps = apps;
    const metrics = new Map((sys.apps || []).map((a) => [a.slug, a]));
    const canControl = hasPermission("apps:control");
    const running = apps.filter((a) => a.status === "running");
    const totalCpu = running.reduce((sum, a) => sum + Number(metrics.get(a.slug)?.cpu_pct || 0), 0);
    const totalMem = running.reduce((sum, a) => sum + Number(metrics.get(a.slug)?.mem_mb || 0), 0);

    const rowHtml = (app) => {
      const m = metrics.get(app.slug) || { cpu_pct: 0, mem_mb: 0 };
      return `
        <tr>
          <td data-label="Proses">
            <div class="statecell">
              <span class="dot ${app.status === "running" ? "" : app.status === "stopped" ? "stop" : "crit"}" aria-hidden="true"></span>
              <div><div class="nm">${escapeHtml(app.name || app.slug)}</div><div class="em mono">${escapeHtml(app.slug)}</div></div>
            </div>
          </td>
          <td data-label="Status">${statusTag(app.status)}</td>
          <td data-label="Port" class="mono">:${escapeHtml(app.port || "-")}</td>
          <td data-label="CPU">${Number(m.cpu_pct || 0).toFixed(1)}%</td>
          <td data-label="RAM">${Number(m.mem_mb || 0).toFixed(1)} MB</td>
          <td class="ta-r"><div class="cellact">
            ${canControl && app.status === "running" ? `<button class="btn" type="button" data-console="${escapeHtml(app.slug)}"><span class="ms" aria-hidden="true">terminal</span>Konsol</button>` : ""}
            ${canControl && app.status === "running" ? `<button class="btn" type="button" data-action="restart" data-slug="${escapeHtml(app.slug)}">Restart</button>` : ""}
            ${
              canControl
                ? app.status === "running"
                  ? `<button class="btn danger" type="button" data-action="stop" data-slug="${escapeHtml(app.slug)}">Hentikan</button>`
                  : `<button class="btn primary" type="button" data-action="start" data-slug="${escapeHtml(app.slug)}">Nyalakan</button>`
                : ""
            }
            <a class="btn quiet" href="#/app-stats?slug=${encodeURIComponent(app.slug)}">Statistik</a>
          </div></td>
        </tr>`;
    };

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Proses</h1>
            <p>Semua proses app terdaftar, gaya manajer proses seperti PM2.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="procRefresh"><span class="ms" aria-hidden="true">refresh</span>Muat ulang</button>
            ${hasPermission("apps:manage") ? `<a class="btn primary" href="#/new-app"><span class="ms" aria-hidden="true">add_box</span>Buat app</a>` : ""}
          </div>
        </div>

        <div class="readout">
          <div class="cell"><div class="k">Berjalan</div><div class="v">${running.length}<span class="u">/${apps.length}</span></div><div class="f">proses aktif</div></div>
          <div class="cell"><div class="k">Berhenti</div><div class="v">${apps.filter((a) => a.status === "stopped").length}</div><div class="f">dimatikan operator</div></div>
          <div class="cell"><div class="k">Bermasalah</div><div class="v">${apps.filter((a) => a.status === "crashed" || a.status === "broken").length}</div><div class="f">crashed atau broken</div></div>
          <div class="cell"><div class="k">Beban proses</div><div class="v">${totalCpu.toFixed(1)}<span class="u">%</span></div><div class="f">${totalMem.toFixed(0)} MB RAM total</div></div>
        </div>

        <div class="toolbar" style="margin-top:16px">
          <input id="procSearch" type="search" placeholder="Saring nama atau slug proses" aria-label="Saring proses" style="max-width:340px">
          <span class="count" id="procCount">${apps.length} proses</span>
        </div>

        ${
          apps.length
            ? `<div class="table-wrap"><table>
                <thead><tr><th>Proses</th><th>Status</th><th>Port</th><th>CPU</th><th>RAM</th><th class="ta-r">Aksi</th></tr></thead>
                <tbody id="procRows">${apps.map(rowHtml).join("")}</tbody>
              </table></div>`
            : renderEmptyState({
                title: "Belum ada proses terdaftar",
                description: "Buat app baru atau tambahkan manifest.json di folder APPS_ROOT.",
                ctaLabel: hasPermission("apps:manage") ? "Buat app pertama" : "",
                ctaHref: "#/new-app",
              })
        }
      </div>`;

    const bindRows = () => {
      container.querySelectorAll("[data-console]").forEach((btn) => {
        btn.addEventListener("click", () => openConsole(btn.getAttribute("data-console")));
      });
      container.querySelectorAll("[data-action]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const slug = btn.getAttribute("data-slug");
          const action = btn.getAttribute("data-action");
          btn.disabled = true;
          try {
            await api.post(`/api/apps/${encodeURIComponent(slug)}/${action}`);
            showToast(`${slug}: ${action} dijalankan`);
            await renderProcessesPage(container);
          } catch (err) {
            showToast(err.message);
            btn.disabled = false;
          }
        });
      });
    };
    bindRows();

    document.getElementById("procRefresh")?.addEventListener("click", () => renderProcessesPage(container));
    document.getElementById("procSearch")?.addEventListener("input", (ev) => {
      const q = ev.target.value.trim().toLowerCase();
      const shown = apps.filter((a) => !q || `${a.name || ""} ${a.slug} ${a.status}`.toLowerCase().includes(q));
      const tbody = document.getElementById("procRows");
      if (tbody) {
        tbody.innerHTML = shown.length
          ? shown.map(rowHtml).join("")
          : `<tr><td colspan="6">Tidak ada proses yang cocok dengan saringan.</td></tr>`;
        bindRows();
      }
      const count = document.getElementById("procCount");
      if (count) count.textContent = `${shown.length} proses`;
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderProcessesPage(container));
  }
}
