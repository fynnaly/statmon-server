/**
 * Statistics & Server Health Analytics page (#/analytics): SVG history charts, health score, findings & disk breakdown.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { renderSvgChart } from "../components/svg-chart.js";
import { escapeHtml, showToast } from "../store.js";

let currentRange = "1h";

function fmtAgg(a, unit = "") {
  if (!a) return "-";
  return `${a.avg}${unit} (min ${a.min}, max ${a.max})`;
}

export async function renderAnalyticsPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat statistik & analisis server...")}</div>`;

  try {
    const [hist, analysis] = await Promise.all([
      api.get(`/api/stats/history?range=${encodeURIComponent(currentRange)}`),
      api.get("/api/analytics/summary"),
    ]);

    const pts = hist.points || [];
    const sum = hist.summary || {};
    const score = analysis.health_score ?? 0;
    const scoreCls = score >= 85 ? "" : score >= 65 ? "warn" : "crit";
    const findings = analysis.findings || [];

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Statistik & Analisis Server</h1>
            <p>Sampling otomatis setiap 30 detik di SQLite (retensi 7 hari) disertai diagnosis kesehatan server.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="analyticsRefreshBtn">
              <span class="ms" aria-hidden="true">refresh</span>Refresh
            </button>
          </div>
        </div>

        <section class="score-card" aria-label="Skor kesehatan server">
          <div class="score-badge ${scoreCls}">${score}</div>
          <div style="flex:1;min-width:200px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <h2 style="margin:0;font-size:1.05rem">Kesehatan Server: ${escapeHtml(analysis.grade || "-")}</h2>
              <span class="role-tag ${scoreCls || "ok"}">${findings.length} pemeriksaan</span>
            </div>
            <p class="sub-line" style="margin-top:4px">
              Sampel rentang ${escapeHtml(currentRange)}: <b>${hist.count ?? 0}</b> titik · Beban background Android: <b>${analysis.android_bg_rss_mb ?? 0} MB RSS</b>
            </p>
          </div>
          <div class="actions">
            <a class="btn primary" href="#/android-apps">
              <span class="ms" aria-hidden="true">cleaning_services</span>Optimasi RAM
            </a>
          </div>
        </section>

        <div class="toolbar">
          <div class="chip-row">
            ${[
              ["1h", "1 Jam"],
              ["6h", "6 Jam"],
              ["24h", "24 Jam"],
              ["7d", "7 Hari"],
            ]
              .map(
                ([r, lbl]) =>
                  `<button class="chip" type="button" data-range="${r}" aria-pressed="${currentRange === r}">${lbl}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi">
            <span class="kpi-lbl">CPU Rata-rata</span>
            <span class="kpi-val">${sum.cpu_pct ? `${sum.cpu_pct.avg}%` : "-"}</span>
            <span class="kpi-sub">${fmtAgg(sum.cpu_pct, "%")}</span>
          </div>
          <div class="kpi">
            <span class="kpi-lbl">RAM Rata-rata</span>
            <span class="kpi-val">${sum.ram_pct ? `${sum.ram_pct.avg}%` : "-"}</span>
            <span class="kpi-sub">${fmtAgg(sum.ram_pct, "%")}</span>
          </div>
          <div class="kpi">
            <span class="kpi-lbl">Suhu CPU</span>
            <span class="kpi-val">${sum.cpu_temp_c ? `${sum.cpu_temp_c.latest} C` : "-"}</span>
            <span class="kpi-sub">${fmtAgg(sum.cpu_temp_c, " C")}</span>
          </div>
          <div class="kpi">
            <span class="kpi-lbl">Trafik wlan0</span>
            <span class="kpi-val">${sum.rx_kbps ? `${sum.rx_kbps.latest} KB/s` : "-"}</span>
            <span class="kpi-sub">Max RX ${sum.rx_kbps?.max ?? 0} · TX ${sum.tx_kbps?.max ?? 0} KB/s</span>
          </div>
        </div>

        <div class="cols even" style="margin-top:0">
          <section class="panel">
            <h2>Tren CPU & RAM (%)</h2>
            <div id="chartCpuRam"></div>
          </section>
          <section class="panel">
            <h2>Tren Suhu CPU & Baterai (C)</h2>
            <div id="chartThermal"></div>
          </section>
        </div>

        <section class="panel" style="margin-top:16px">
          <h2>Trafik Jaringan wlan0 (KB/s)</h2>
          <div id="chartNet"></div>
        </section>

        <section class="panel" style="margin-top:16px">
          <h2>Diagnosis & Rekomendasi Otomatis</h2>
          <div class="finding-list">
            ${findings
              .map(
                (f) => `
                <article class="finding ${escapeHtml(f.severity)}">
                  <span class="role-tag ${f.severity === "ok" ? "ok" : f.severity === "crit" ? "stop" : "warn"}">${escapeHtml(f.category)}</span>
                  <div class="finding-body">
                    <div class="finding-title">${escapeHtml(f.title)}</div>
                    <div class="sub-line">${escapeHtml(f.detail)}</div>
                    ${f.suggestion ? `<div class="sub-line" style="color:var(--text)">Saran: ${escapeHtml(f.suggestion)}</div>` : ""}
                  </div>
                </article>
              `
              )
              .join("")}
          </div>
        </section>

        <section class="panel" style="margin-top:16px">
          <div class="pagehead" style="margin-bottom:10px">
            <div>
              <h2>Rincian Storage /data/*</h2>
              <p>Pembacaan du -sk /data/* di-cache 1 jam (refresh manual butuh 20-60 detik).</p>
            </div>
            <div class="actions">
              <button class="btn" type="button" id="loadDiskBreakdownBtn">Muat / Refresh /data/*</button>
            </div>
          </div>
          <div id="diskBreakdownBox" class="sub-line">Klik tombol di atas untuk memuat rincian pemakaian folder /data/*.</div>
        </section>
      </div>
    `;

    const sortMode = currentRange === "7d" ? "mingguan" : currentRange === "24h" ? "hari" : "jam";

    renderSvgChart(document.getElementById("chartCpuRam"), {
      points: pts,
      sortMode,
      unit: "%",
      series: [
        { key: "cpu_pct", label: "CPU", cls: "l-cpu", dotCls: "cpu", minMax: 100 },
        { key: "ram_pct", label: "RAM", cls: "l-ram", dotCls: "ram", minMax: 100 },
      ],
    });

    renderSvgChart(document.getElementById("chartThermal"), {
      points: pts,
      sortMode,
      unit: " C",
      series: [
        { key: "cpu_temp_c", label: "CPU", cls: "l-cpu", dotCls: "cpu", minMax: 65 },
        { key: "batt_temp_c", label: "Baterai", cls: "l-rx", dotCls: "rx", minMax: 65 },
      ],
    });

    renderSvgChart(document.getElementById("chartNet"), {
      points: pts,
      sortMode,
      unit: " KB/s",
      series: [
        { key: "rx_kbps", label: "Download (RX)", cls: "l-rx", dotCls: "rx", minMax: 50 },
        { key: "tx_kbps", label: "Upload (TX)", cls: "l-tx", dotCls: "tx", minMax: 50 },
      ],
    });

    container.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentRange = btn.getAttribute("data-range") || "1h";
        renderAnalyticsPage(container);
      });
    });

    document.getElementById("analyticsRefreshBtn")?.addEventListener("click", () => {
      renderAnalyticsPage(container);
    });

    document.getElementById("loadDiskBreakdownBtn")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      const box = document.getElementById("diskBreakdownBox");
      btn.disabled = true;
      if (box) box.textContent = "Menghitung ukuran /data/* via SSH root...";
      try {
        const res = await api.get("/api/android/disk-breakdown");
        const entries = res.entries || [];
        if (box) {
          box.innerHTML = `
            <div class="table-wrap">
              <table>
                <thead><tr><th>Path</th><th>Ukuran (MB)</th></tr></thead>
                <tbody>
                  ${entries
                    .map(
                      (e) =>
                        `<tr><td data-label="Path" data-stack="1" class="mono">${escapeHtml(e.path)}</td><td data-label="Ukuran" class="mono">${e.size_mb} MB</td></tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          `;
        }
      } catch (err) {
        if (box) box.textContent = err.message || "Gagal memuat disk breakdown.";
        showToast(err.message || "Gagal memuat disk breakdown");
      } finally {
        btn.disabled = false;
      }
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderAnalyticsPage(container));
  }
}
