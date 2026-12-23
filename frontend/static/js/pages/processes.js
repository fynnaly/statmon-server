/**
 * Proses PM2 (#/processes): daftar proses PM2 di dalam PRoot dan proses
 * teratas Debian, dari GET /api/system backend Rust.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, hasPermission, showToast } from "../store.js";

export async function renderProcessesPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat daftar proses PM2...")}</div>`;

  try {
    const sys = await api.get("/api/system");
    const pm2List = sys.pm2 || [];
    const topProcs = sys.top_processes || [];
    const canControl = hasPermission("apps:control");
    const online = pm2List.filter((p) => p.status === "online");
    const totalCpu = online.reduce((sum, p) => sum + Number(p.cpu || 0), 0);
    const totalMem = online.reduce((sum, p) => sum + Number(p.memory_mb || 0), 0);

    const rowHtml = (p) => `
      <tr>
        <td data-label="ID" class="mono">${escapeHtml(String(p.pm_id ?? "-"))}</td>
        <td data-label="Nama" class="mono">${escapeHtml(p.name || "-")}</td>
        <td data-label="Status"><span class="role-tag ${p.status === "online" ? "ok" : "stop"}">${escapeHtml(p.status || "-")}</span></td>
        <td data-label="Restart" class="mono">${escapeHtml(String(p.restarts ?? 0))}</td>
        <td data-label="CPU" class="mono">${escapeHtml(String(p.cpu ?? 0))}%</td>
        <td data-label="RAM" class="mono">${escapeHtml(String(p.memory_mb ?? 0))} MB</td>
        <td class="ta-r">${
          canControl
            ? `<button class="btn" type="button" data-pm2-restart="${escapeHtml(p.name || "")}">Restart</button>`
            : "-"
        }</td>
      </tr>`;

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Proses PM2</h1>
            <p>Proses yang dijaga PM2 di dalam PRoot Debian, plus proses teratas host.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="procRefresh"><span class="ms" aria-hidden="true">refresh</span>Muat ulang</button>
          </div>
        </div>

        <div class="readout">
          <div class="cell"><div class="k">Online</div><div class="v">${online.length}<span class="u">/${pm2List.length}</span></div><div class="f">proses PM2 aktif</div></div>
          <div class="cell"><div class="k">Tidak online</div><div class="v">${pm2List.length - online.length}</div><div class="f">stopped atau errored</div></div>
          <div class="cell"><div class="k">CPU PM2</div><div class="v">${totalCpu.toFixed(1)}<span class="u">%</span></div><div class="f">gabungan proses online</div></div>
          <div class="cell"><div class="k">RAM PM2</div><div class="v">${totalMem.toFixed(0)}<span class="u">MB</span></div><div class="f">gabungan proses online</div></div>
        </div>

        <div class="toolbar" style="margin-top:16px">
          <input id="procSearch" type="search" placeholder="Saring nama proses" aria-label="Saring proses PM2" style="max-width:320px">
          <span class="count" id="procCount">${pm2List.length} proses</span>
        </div>

        <section class="panel" aria-labelledby="pm2Title">
          <h2 id="pm2Title">Daftar proses PM2</h2>
          <div class="table-wrap"><table>
            <thead><tr><th>ID</th><th>Nama</th><th>Status</th><th>Restart</th><th>CPU</th><th>RAM</th><th class="ta-r">Aksi</th></tr></thead>
            <tbody id="procRows">${
              pm2List.length
                ? pm2List.map(rowHtml).join("")
                : `<tr><td colspan="7">Tidak ada proses PM2 terdeteksi di PRoot.</td></tr>`
            }</tbody>
          </table></div>
        </section>

        <section class="panel" style="margin-top:16px" aria-labelledby="topProcTitle">
          <h2 id="topProcTitle">Proses teratas Debian / PRoot</h2>
          <div class="table-wrap"><table>
            <thead><tr><th>PID</th><th>Command</th><th>CPU %</th><th>RAM (MB)</th></tr></thead>
            <tbody>${
              topProcs.length
                ? topProcs
                    .slice(0, 15)
                    .map(
                      (pr) => `<tr>
                        <td data-label="PID" class="mono">${escapeHtml(String(pr.pid))}</td>
                        <td data-label="Command" class="mono">${escapeHtml(pr.comm || "-")}</td>
                        <td data-label="CPU %" class="mono">${escapeHtml(String(pr.cpu_pct ?? 0))}%</td>
                        <td data-label="RAM (MB)" class="mono">${escapeHtml(String(pr.rss_mb ?? 0))} MB</td>
                      </tr>`
                    )
                    .join("")
                : `<tr><td colspan="4">Tidak ada data proses host.</td></tr>`
            }</tbody>
          </table></div>
        </section>
      </div>`;

    const bindRows = () => {
      container.querySelectorAll("[data-pm2-restart]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const name = btn.getAttribute("data-pm2-restart");
          const ok = await confirmDialog({
            title: `Restart ${name}?`,
            body: `Proses PM2 '${name}' akan dimuat ulang.`,
            confirmLabel: "Restart",
          });
          if (!ok) return;
          btn.disabled = true;
          try {
            await api.post(`/api/pm2/${encodeURIComponent(name)}/restart`);
            showToast(`PM2 '${name}' berhasil di-restart`);
            await renderProcessesPage(container);
          } catch (err) {
            showToast(err.message || "Gagal restart PM2");
            btn.disabled = false;
          }
        });
      });
    };
    bindRows();

    document.getElementById("procRefresh")?.addEventListener("click", () => renderProcessesPage(container));
    document.getElementById("procSearch")?.addEventListener("input", (ev) => {
      const q = ev.target.value.trim().toLowerCase();
      const shown = pm2List.filter((p) => !q || `${p.name || ""} ${p.status || ""}`.toLowerCase().includes(q));
      const tbody = document.getElementById("procRows");
      if (tbody) {
        tbody.innerHTML = shown.length
          ? shown.map(rowHtml).join("")
          : `<tr><td colspan="7">Tidak ada proses yang cocok dengan saringan.</td></tr>`;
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
