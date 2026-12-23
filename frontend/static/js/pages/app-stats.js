/**
 * Per-application statistics page (#/app-stats?slug=...).
 */

import { api } from "../api.js";
import { openConsole } from "../components/console-drawer.js";
import { renderEmptyState, renderErrorState, renderLoadingState } from "../components/state-view.js";
import { renderMetricChart } from "../components/metric-chart.js";
import { escapeHtml, hasPermission, state } from "../store.js";

export async function renderAppStatsPage(container, query) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat statistik aplikasi...")}</div>`;

  try {
    const apps = await api.get("/api/apps");
    state.apps = apps;
    if (!apps.length) {
      container.innerHTML = `<div class="page">${renderEmptyState({
        title: "Belum ada app",
        description: "Daftarkan aplikasi terlebih dahulu untuk melihat statistik proses.",
        ctaLabel: hasPermission("apps:manage") ? "Buat app" : "",
        ctaHref: "#/new-app",
      })}</div>`;
      return;
    }

    const selectedSlug = query.get("slug") && apps.some((a) => a.slug === query.get("slug"))
      ? query.get("slug")
      : apps[0].slug;
    const selectedApp = apps.find((a) => a.slug === selectedSlug);
    const range = query.get("range") || "24h";

    const stats = await api.get(`/api/apps/${encodeURIComponent(selectedSlug)}/stats?range=${encodeURIComponent(range)}`);
    const points = stats.points || [];
    const last = points[points.length - 1] || { cpu_avg: 0, mem_avg: 0, net_rx: 0, net_tx: 0 };
    const isRunning = selectedApp.status === "running";

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Statistik app</h1>
            <p>Pemakaian satu proses terpilih (${escapeHtml(selectedApp.slug)}). Proses berhenti menampilkan nilai nol.</p>
          </div>
        </div>

        <div class="toolbar">
          <select id="appStatSelect" style="width:auto" aria-label="Pilih app">
            ${apps.map((a) => `<option value="${escapeHtml(a.slug)}" ${a.slug === selectedSlug ? "selected" : ""}>${escapeHtml(a.name || a.slug)}</option>`).join("")}
          </select>
          ${["1h", "24h", "30d", "1y"]
            .map(
              (r) =>
                `<button class="chip" type="button" data-range="${r}" aria-pressed="${range === r}">${r}</button>`
            )
            .join("")}
          ${hasPermission("console:open") && isRunning ? `<button class="btn" type="button" id="openAppConsole"><span class="ms" aria-hidden="true">terminal</span>Buka konsol</button>` : ""}
          <a class="btn" href="#/stats"><span class="ms" aria-hidden="true">monitoring</span>Statistik semua</a>
        </div>

        <div class="statgrid">
          <div class="statcard"><div class="k">Status</div><div class="v">${escapeHtml(selectedApp.status)}</div></div>
          <div class="statcard"><div class="k">CPU Terakhir</div><div class="v">${isRunning ? Number(last.cpu_avg || 0).toFixed(1) : "0.0"}%</div></div>
          <div class="statcard"><div class="k">RAM Terakhir</div><div class="v">${isRunning ? Number(last.mem_avg || 0).toFixed(1) : "0.0"} MB</div></div>
          <div class="statcard"><div class="k">Port</div><div class="v mono">:${escapeHtml(selectedApp.port || "-")}</div></div>
        </div>

        <section class="panel" aria-labelledby="appPerfTitle">
          <h2 id="appPerfTitle">Pemakaian CPU dan RAM proses</h2>
          <div id="appPerfChart"></div>
        </section>

        <section class="panel" style="margin-top:16px" aria-labelledby="appSamplesTitle">
          <h2 id="appSamplesTitle">Sampel terakhir</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Waktu</th><th>CPU</th><th>RAM</th><th>Masuk</th><th>Keluar</th></tr></thead>
              <tbody>
                ${
                  points.length
                    ? points.slice(-10).reverse().map((p) => `
                        <tr>
                          <td data-label="Waktu" class="mono">${new Date(p.ts * 1000).toLocaleString("id-ID")}</td>
                          <td data-label="CPU">${Number(p.cpu_avg || 0).toFixed(1)}%</td>
                          <td data-label="RAM">${Number(p.mem_avg || 0).toFixed(1)} MB</td>
                          <td data-label="Masuk">${Number(p.net_rx || 0).toFixed(0)} B</td>
                          <td data-label="Keluar">${Number(p.net_tx || 0).toFixed(0)} B</td>
                        </tr>
                      `).join("")
                    : `<tr><td colspan="5">Belum ada sampel di rentang ini.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    renderMetricChart(document.getElementById("appPerfChart"), {
      points,
      sortMode: range === "1y" ? "mingguan" : "jam",
      series: [
        { key: "cpu_avg", label: "CPU", cls: "l-cpu", dotCls: "cpu", unit: "%", minMax: 100 },
        { key: "mem_avg", label: "RAM (MB)", cls: "l-ram", dotCls: "ram", unit: " MB", minMax: 256 },
      ],
    });

    document.getElementById("appStatSelect")?.addEventListener("change", (ev) => {
      location.hash = `#/app-stats?slug=${encodeURIComponent(ev.target.value)}&range=${encodeURIComponent(range)}`;
    });

    container.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        location.hash = `#/app-stats?slug=${encodeURIComponent(selectedSlug)}&range=${encodeURIComponent(btn.getAttribute("data-range"))}`;
      });
    });

    document.getElementById("openAppConsole")?.addEventListener("click", () => openConsole(selectedSlug));
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderAppStatsPage(container, query));
  }
}
