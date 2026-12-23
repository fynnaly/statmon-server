/**
 * Overview dashboard (#/overview) wired to Statmon Rust v0.2.0 endpoints (ARSITEKTUR.md).
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, hasPermission, showToast } from "../store.js";

function fmtUptime(sec) {
  if (!sec && sec !== 0) return "-";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${d}h ${h}j ${m}m`;
}

function fmtGb(mb) {
  if (mb == null) return "-";
  return `${(mb / 1024).toFixed(2)} GiB`;
}

function fmtBytes(b) {
  if (b == null) return "-";
  if (b > 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b > 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  return `${(b / 1e3).toFixed(0)} KB`;
}

export async function renderOverviewPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat ringkasan server...")}</div>`;

  try {
    const [sys, batt, therm, net, rootInfo] = await Promise.all([
      api.get("/api/system"),
      api.get("/api/android/battery").catch(() => null),
      api.get("/api/android/thermal").catch(() => null),
      api.get("/api/android/network").catch(() => null),
      api.get("/api/android/root").catch(() => null),
    ]);

    const mem = sys.memory || {};
    const disk = sys.disk || {};
    const cpu = sys.cpu || {};
    const pm2List = sys.pm2 || [];
    const topProcs = sys.top_processes || [];
    const canControl = hasPermission("apps:control");

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Ringkasan Server</h1>
            <p>${escapeHtml(rootInfo?.device?.model || "Infinix X650C")} · ${escapeHtml(sys.os || "Debian 13")} · Uptime ${fmtUptime(sys.uptime_sec)}</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="refreshOverviewBtn">
              <span class="ms" aria-hidden="true">refresh</span>Refresh
            </button>
            <a class="btn primary" href="#/android-apps">
              <span class="ms" aria-hidden="true">apps</span>Kelola Apps Android
            </a>
          </div>
        </div>

        <div class="cards">
          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">RAM & Swap</span></div>
            <div class="sub-line">Fisik ${fmtGb(mem.used_mb)} / ${fmtGb(mem.total_mb)} (${mem.used_pct ?? 0}%)</div>
            <div class="metrics">
              <span>Tersedia <b>${fmtGb(mem.available_mb)}</b></span>
              <span>Swap <b>${fmtGb(mem.swap_used_mb)} / ${fmtGb(mem.swap_total_mb)}</b></span>
            </div>
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">CPU (${escapeHtml(cpu.model || "ARM64")})</span></div>
            <div class="sub-line">${cpu.cores || 8} core · Load ${escapeHtml(cpu.loadavg || "-")}</div>
            <div class="metrics">
              <span>Usage <b>${cpu.usage_pct ?? 0}%</b></span>
              <span>P0/P4 <b>${cpu.policy0_cur_mhz ?? "-"} / ${cpu.policy4_cur_mhz ?? "-"} MHz</b></span>
            </div>
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">Baterai & Suhu</span></div>
            <div class="sub-line">${batt ? `${batt.capacity_pct ?? "-"}% · ${escapeHtml(batt.status || "-")} · ${batt.voltage_v ?? "-"}V` : "SSH Android tidak terjangkau"}</div>
            <div class="metrics">
              <span>CPU <b>${therm?.summary?.cpu_c ?? "-"} C</b></span>
              <span>Baterai <b>${batt?.temp_c ?? "-"} C</b></span>
            </div>
            ${batt?.note ? `<div class="sub-line" style="margin-top:4px">${escapeHtml(batt.note)}</div>` : ""}
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">Disk & Jaringan</span></div>
            <div class="sub-line">Disk ${fmtGb(disk.used_mb)} / ${fmtGb(disk.total_mb)} (${disk.used_pct ?? 0}%, ${escapeHtml(disk.fstype || "-")})</div>
            <div class="metrics">
              <span>WiFi <b>${escapeHtml(net?.wifi?.ssid || "-")}</b> (${net?.wifi?.rssi_dbm ?? "-"} dBm)</span>
              <span>Tailscale <b>${escapeHtml(sys.network?.tailscale_ip || "-")}</b></span>
            </div>
            <div class="sub-line" style="margin-top:4px">wlan0 RX ${fmtBytes(sys.network?.wlan0?.rx_bytes)} · TX ${fmtBytes(sys.network?.wlan0?.tx_bytes)}</div>
          </article>
        </div>

        <section class="panel" style="margin-top:20px">
          <h2>Proses PM2 (${pm2List.length})</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>Nama</th><th>Status</th><th>Restart</th><th>CPU</th><th>RAM</th><th class="ta-r">Aksi</th></tr></thead>
              <tbody>
                ${
                  pm2List.length
                    ? pm2List
                        .map(
                          (p) => `
                          <tr>
                            <td data-label="ID" class="mono">${escapeHtml(String(p.pm_id ?? "-"))}</td>
                            <td data-label="Nama" class="mono">${escapeHtml(p.name || "-")}</td>
                            <td data-label="Status"><span class="role-tag ${p.status === "online" ? "ok" : "stop"}">${escapeHtml(p.status || "-")}</span></td>
                            <td data-label="Restart" class="mono">${escapeHtml(String(p.restarts ?? 0))}</td>
                            <td data-label="CPU" class="mono">${escapeHtml(String(p.cpu ?? 0))}%</td>
                            <td data-label="RAM" class="mono">${escapeHtml(String(p.memory_mb ?? 0))} MB</td>
                            <td class="ta-r">
                              ${
                                canControl
                                  ? `<button class="btn" type="button" data-pm2-restart="${escapeHtml(p.name || "")}">Restart</button>`
                                  : "-"
                              }
                            </td>
                          </tr>
                        `
                        )
                        .join("")
                    : `<tr><td colspan="7">Tidak ada proses PM2 terdeteksi.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel" style="margin-top:20px">
          <h2>Top Proses Debian / PRoot</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>PID</th><th>Command</th><th>CPU %</th><th>RAM (MB)</th></tr></thead>
              <tbody>
                ${topProcs
                  .slice(0, 10)
                  .map(
                    (pr) => `
                    <tr>
                      <td data-label="PID" class="mono">${pr.pid}</td>
                      <td data-label="Command" class="mono">${escapeHtml(pr.comm)}</td>
                      <td data-label="CPU %" class="mono">${pr.cpu_pct}%</td>
                      <td data-label="RAM (MB)" class="mono">${pr.rss_mb} MB</td>
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    document.getElementById("refreshOverviewBtn")?.addEventListener("click", () => {
      renderOverviewPage(container);
    });

    container.querySelectorAll("[data-pm2-restart]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const name = btn.getAttribute("data-pm2-restart");
        const ok = await confirmDialog({
          title: `Restart ${name}?`,
          body: `Proses PM2 '${name}' akan dimuat ulang.`,
          confirmLabel: "Restart",
        });
        if (!ok) return;
        try {
          await api.post(`/api/pm2/${encodeURIComponent(name)}/restart`);
          showToast(`PM2 '${name}' berhasil di-restart`);
          renderOverviewPage(container);
        } catch (err) {
          showToast(err.message || "Gagal restart PM2");
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderOverviewPage(container));
  }
}
