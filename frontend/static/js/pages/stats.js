/**
 * Combined system & all-apps statistics page (#/stats).
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { renderMetricChart } from "../components/metric-chart.js";
import { escapeHtml, hasPermission, showToast } from "../store.js";

let currentRange = "24h";
let currentSort = "jam";

export async function renderStatsPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat statistik sistem...")}</div>`;

  try {
    const [sys, stats] = await Promise.all([
      api.get("/api/system"),
      api.get(`/api/system/stats?range=${encodeURIComponent(currentRange)}`),
    ]);

    const points = stats.points || [];
    const batt = sys.battery;
    const canAndroid = hasPermission("android:action");

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Statistik</h1>
            <p>Gabungan host dan seluruh proses. Rentang mengubah bucket sampel (${escapeHtml(stats.bucket)}).</p>
          </div>
          ${
            canAndroid
              ? `<div class="actions">
                  <button class="btn" type="button" id="wakelockBtn"><span class="ms" aria-hidden="true">bolt</span>Pasang Wake-Lock</button>
                </div>`
              : ""
          }
        </div>

        <div class="toolbar">
          ${["1h", "24h", "30d", "1y"]
            .map(
              (r) =>
                `<button class="chip" type="button" data-range="${r}" aria-pressed="${currentRange === r}">${r}</button>`
            )
            .join("")}
          <label class="count" for="statSortSelect">Sortir sumbu</label>
          <select id="statSortSelect" style="width:auto">
            <option value="jam" ${currentSort === "jam" ? "selected" : ""}>Jam</option>
            <option value="hari" ${currentSort === "hari" ? "selected" : ""}>Hari</option>
            <option value="mingguan" ${currentSort === "mingguan" ? "selected" : ""}>Mingguan</option>
          </select>
        </div>

        <div class="statgrid">
          <div class="statcard"><div class="k">CPU Host</div><div class="v">${Number(sys.cpu_pct || 0).toFixed(1)}%</div></div>
          <div class="statcard"><div class="k">RAM Terpakai</div><div class="v">${Number(sys.mem?.used_mb || 0).toFixed(0)} MB</div></div>
          <div class="statcard"><div class="k">Disk</div><div class="v">${Number(sys.disk?.pct || 0).toFixed(1)}%</div></div>
          <div class="statcard"><div class="k">Baterai</div><div class="v">${batt ? `${batt.pct ?? "-"}% · ${batt.temperature ?? "-"} C` : "-"}</div></div>
        </div>

        <section class="panel" aria-labelledby="cpuRamTitle">
          <h2 id="cpuRamTitle">Beban CPU dan RAM host</h2>
          <div id="sysCpuChart"></div>
        </section>

        <section class="panel" style="margin-top:16px" aria-labelledby="netChartTitle">
          <h2 id="netChartTitle">Beban jaringan masuk dan keluar host</h2>
          <div id="sysNetChart"></div>
        </section>
      </div>
    `;

    renderMetricChart(document.getElementById("sysCpuChart"), {
      points,
      sortMode: currentSort,
      series: [
        { key: "cpu_avg", label: "CPU", cls: "l-cpu", dotCls: "cpu", unit: "%", minMax: 100 },
        { key: "mem_avg", label: "RAM (MB)", cls: "l-ram", dotCls: "ram", unit: " MB", minMax: 512 },
      ],
    });

    renderMetricChart(document.getElementById("sysNetChart"), {
      points,
      sortMode: currentSort,
      series: [
        { key: "net_rx", label: "Masuk (B)", cls: "l-rx", dotCls: "rx", unit: " B", minMax: 100 },
        { key: "net_tx", label: "Keluar (B)", cls: "l-tx", dotCls: "tx", unit: " B", minMax: 100 },
      ],
    });

    container.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentRange = btn.getAttribute("data-range");
        renderStatsPage(container);
      });
    });

    document.getElementById("statSortSelect")?.addEventListener("change", (ev) => {
      currentSort = ev.target.value;
      renderStatsPage(container);
    });

    document.getElementById("wakelockBtn")?.addEventListener("click", async () => {
      try {
        await api.post("/api/system/android-action", { action: "wakelock" });
        showToast("termux-wake-lock aktif");
      } catch (err) {
        showToast(err.message);
      }
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderStatsPage(container));
  }
}
