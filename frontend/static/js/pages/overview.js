/**
 * Overview dashboard (#/overview) with visual progress meters, health score, live mini chart, and auto-refresh.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { renderSvgChart } from "../components/svg-chart.js";
import { confirmDialog, escapeHtml, hasPermission, showToast } from "../store.js";

let autoRefreshSec = 0;
let refreshTimer = null;

export function stopOverviewTimer() {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
}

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

function meterHtml(pct, warnAt = 70, critAt = 85) {
  const val = Math.max(0, Math.min(100, Number(pct || 0)));
  const cls = val >= critAt ? "crit" : val >= warnAt ? "warn" : "ok";
  return `<div class="meter" role="progressbar" aria-valuenow="${val.toFixed(0)}" aria-valuemin="0" aria-valuemax="100"><div class="meter-fill ${cls}" style="width:${val.toFixed(1)}%"></div></div>`;
}

export async function renderOverviewPage(container, { silent = false } = {}) {
  stopOverviewTimer();
  if (!silent) {
    container.innerHTML = `<div class="page">${renderLoadingState("Memuat ringkasan server...")}</div>`;
  }

  try {
    const [sys, batt, therm, net, rootInfo, hist, analysis] = await Promise.all([
      api.get("/api/system"),
      api.get("/api/android/battery").catch(() => null),
      api.get("/api/android/thermal").catch(() => null),
      api.get("/api/android/network").catch(() => null),
      api.get("/api/android/root").catch(() => null),
      api.get("/api/stats/history?range=1h").catch(() => ({ points: [] })),
      api.get("/api/analytics/summary").catch(() => null),
    ]);

    const mem = sys.memory || {};
    const disk = sys.disk || {};
    const cpu = sys.cpu || {};
    const pm2List = sys.pm2 || [];
    const topProcs = sys.top_processes || [];
    const canControl = hasPermission("apps:control");
    const swapPct = mem.swap_total_mb ? (mem.swap_used_mb / mem.swap_total_mb) * 100 : 0;
    const score = analysis?.health_score ?? null;
    const scoreCls = score == null ? "" : score >= 85 ? "ok" : score >= 65 ? "warn" : "stop";

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Ringkasan Server</h1>
            <p>${escapeHtml(rootInfo?.device?.model || "Infinix X650C")} · ${escapeHtml(sys.os || "Debian 13")} · Uptime ${fmtUptime(sys.uptime_sec)}</p>
          </div>
          <div class="actions">
            ${
              score != null
                ? `<a class="btn" href="#/analytics"><span class="role-tag ${scoreCls}">Skor ${score}</span>Analisis</a>`
                : ""
            }
            <select id="autoRefreshSelect" class="live-select" aria-label="Auto refresh">
              <option value="0" ${autoRefreshSec === 0 ? "selected" : ""}>Auto: Off</option>
              <option value="5" ${autoRefreshSec === 5 ? "selected" : ""}>Auto: 5d</option>
              <option value="15" ${autoRefreshSec === 15 ? "selected" : ""}>Auto: 15d</option>
              <option value="30" ${autoRefreshSec === 30 ? "selected" : ""}>Auto: 30d</option>
            </select>
            <button class="btn" type="button" id="refreshOverviewBtn">
              <span class="ms" aria-hidden="true">refresh</span>Refresh
            </button>
          </div>
        </div>

        <div class="cards">
          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">RAM Fisik & Swap</span><span class="port">${mem.used_pct ?? 0}%</span></div>
            ${meterHtml(mem.used_pct, 72, 85)}
            <div class="sub-line">Terpakai ${fmtGb(mem.used_mb)} / ${fmtGb(mem.total_mb)} · Sisa <b>${fmtGb(mem.available_mb)}</b></div>
            <div class="sub-line">Swap ${fmtGb(mem.swap_used_mb)} / ${fmtGb(mem.swap_total_mb)} (${swapPct.toFixed(0)}%)</div>
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">CPU (${escapeHtml(cpu.model || "ARM64")})</span><span class="port">${cpu.usage_pct ?? 0}%</span></div>
            ${meterHtml(cpu.usage_pct, 65, 85)}
            <div class="sub-line">${cpu.cores || 8} core · Load ${escapeHtml(cpu.loadavg || "-")}</div>
            <div class="sub-line">Cluster P0/P4: <b>${cpu.policy0_cur_mhz ?? "-"} / ${cpu.policy4_cur_mhz ?? "-"} MHz</b></div>
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">Baterai & Suhu</span><span class="port">${batt?.capacity_pct ?? "-"}%</span></div>
            ${meterHtml(batt?.capacity_pct, 95, 99)}
            <div class="sub-line">${batt ? `${escapeHtml(batt.status || "-")} · ${batt.voltage_v ?? "-"}V · CPU ${therm?.summary?.cpu_c ?? "-"} C · Batt ${batt.temp_c ?? "-"} C` : "SSH Android tidak terjangkau"}</div>
            ${batt?.note ? `<div class="sub-line">${escapeHtml(batt.note)}</div>` : ""}
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">Disk & Jaringan</span><span class="port">${disk.used_pct ?? 0}%</span></div>
            ${meterHtml(disk.used_pct, 75, 88)}
            <div class="sub-line">${fmtGb(disk.used_mb)} / ${fmtGb(disk.total_mb)} (${escapeHtml(disk.fstype || "-")})</div>
            <div class="sub-line">WiFi <b>${escapeHtml(net?.wifi?.ssid || "-")}</b> (${net?.wifi?.rssi_dbm ?? "-"} dBm) · TS <b>${escapeHtml(sys.network?.tailscale_ip || "-")}</b></div>
            <div class="sub-line">wlan0 RX ${fmtBytes(sys.network?.wlan0?.rx_bytes)} · TX ${fmtBytes(sys.network?.wlan0?.tx_bytes)}</div>
          </article>
        </div>

        <section class="panel" style="margin-top:16px">
          <div class="pagehead" style="margin-bottom:8px">
            <h2>Grafik CPU & RAM (1 Jam Terakhir)</h2>
            <a class="btn quiet" href="#/analytics">Buka Statistik Lengkap</a>
          </div>
          <div id="overviewChart"></div>
        </section>

        <section class="panel" style="margin-top:16px">
          <div class="pagehead" style="margin-bottom:8px">
            <h2>Proses PM2 (${pm2List.length})</h2>
            <a class="btn quiet" href="#/vps">Panel VPS & Log</a>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Nama</th><th>Status</th><th>Restart</th><th>CPU</th><th>RAM</th><th class="ta-r">Aksi</th></tr></thead>
              <tbody>
                ${
                  pm2List.length
                    ? pm2List
                        .map(
                          (p) => `
                          <tr>
                            <td data-label="Nama" class="mono"><b>${escapeHtml(p.name || "-")}</b> <span class="sub-line">(#${p.pm_id ?? "-"})</span></td>
                            <td data-label="Status"><span class="role-tag ${p.status === "online" ? "ok" : "stop"}">${escapeHtml(p.status || "-")}</span></td>
                            <td data-label="Restart" class="mono">${escapeHtml(String(p.restarts ?? 0))}</td>
                            <td data-label="CPU" class="mono">${escapeHtml(String(p.cpu ?? 0))}%</td>
                            <td data-label="RAM" class="mono">${escapeHtml(String(p.memory_mb ?? 0))} MB</td>
                            <td class="ta-r">
                              <div class="cellact">
                                ${
                                  canControl
                                    ? `<button class="btn" type="button" data-pm2-restart="${escapeHtml(p.name || "")}">Restart</button>`
                                    : "-"
                                }
                              </div>
                            </td>
                          </tr>
                        `
                        )
                        .join("")
                    : `<tr><td colspan="6">Tidak ada proses PM2 terdeteksi.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel" style="margin-top:16px">
          <h2>Top Proses Debian / PRoot</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>PID</th><th>Command</th><th>CPU %</th><th>RAM (MB)</th></tr></thead>
              <tbody>
                ${topProcs
                  .slice(0, 8)
                  .map(
                    (pr) => `
                    <tr>
                      <td data-label="PID" class="mono">${pr.pid}</td>
                      <td data-label="Command" class="mono">${escapeHtml(pr.comm)}</td>
                      <td data-label="CPU %" class="mono">${pr.cpu_pct}%</td>
                      <td data-label="RAM" class="mono">${pr.rss_mb} MB</td>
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

    renderSvgChart(document.getElementById("overviewChart"), {
      points: hist.points || [],
      sortMode: "jam",
      unit: "%",
      series: [
        { key: "cpu_pct", label: "CPU", cls: "l-cpu", dotCls: "cpu", minMax: 100 },
        { key: "ram_pct", label: "RAM", cls: "l-ram", dotCls: "ram", minMax: 100 },
      ],
    });

    document.getElementById("refreshOverviewBtn")?.addEventListener("click", () => {
      renderOverviewPage(container);
    });

    document.getElementById("autoRefreshSelect")?.addEventListener("change", (ev) => {
      autoRefreshSec = Number(ev.target.value || 0);
      stopOverviewTimer();
      if (autoRefreshSec > 0) {
        refreshTimer = setInterval(() => {
          if ((location.hash || "#/overview").startsWith("#/overview")) {
            renderOverviewPage(container, { silent: true });
          } else {
            stopOverviewTimer();
          }
        }, autoRefreshSec * 1000);
        showToast(`Auto-refresh aktif tiap ${autoRefreshSec} detik`);
      }
    });

    if (autoRefreshSec > 0) {
      refreshTimer = setInterval(() => {
        if ((location.hash || "#/overview").startsWith("#/overview")) {
          renderOverviewPage(container, { silent: true });
        } else {
          stopOverviewTimer();
        }
      }, autoRefreshSec * 1000);
    }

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
