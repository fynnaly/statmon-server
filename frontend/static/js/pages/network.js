/**
 * Network page (#/network): Tailscale link state, host traffic chart,
 * and the port map of every registered app.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { renderMetricChart } from "../components/metric-chart.js";
import { escapeHtml, state } from "../store.js";

let currentRange = "24h";

function formatBytes(value) {
  const n = Number(value || 0);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n.toFixed(0)} B`;
}

export async function renderNetworkPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat keadaan jaringan...")}</div>`;

  try {
    const [apps, stats, ts] = await Promise.all([
      api.get("/api/apps"),
      api.get(`/api/system/stats?range=${encodeURIComponent(currentRange)}`),
      api.get("/api/system/tailscale").catch(() => ({ connected: false })),
    ]);
    state.apps = apps;
    const points = stats.points || [];
    const last = points[points.length - 1] || {};

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Network</h1>
            <p>Tautan Tailscale node ini dan trafik host masuk-keluar.</p>
          </div>
          <div class="seg" role="group" aria-label="Rentang trafik">
            ${["1h", "24h", "30d"]
              .map((r) => `<button type="button" data-range="${r}" aria-pressed="${currentRange === r}">${r}</button>`)
              .join("")}
          </div>
        </div>

        <div class="readout">
          <div class="cell"><div class="k">Tailscale</div><div class="v" style="font-size:1.25rem;padding-top:6px">${ts.connected ? "Tersambung" : "Offline"}</div><div class="f mono">${escapeHtml(ts.serve_url || "127.0.0.1:8080")}</div></div>
          <div class="cell"><div class="k">Masuk terakhir</div><div class="v">${formatBytes(last.net_rx)}</div><div class="f">sampel bucket ${escapeHtml(stats.bucket || "-")}</div></div>
          <div class="cell"><div class="k">Keluar terakhir</div><div class="v">${formatBytes(last.net_tx)}</div><div class="f">sampel bucket ${escapeHtml(stats.bucket || "-")}</div></div>
          <div class="cell"><div class="k">Port app</div><div class="v">${apps.filter((a) => a.port).length}</div><div class="f">dari ${apps.length} app terdaftar</div></div>
        </div>

        <section class="panel" style="margin-top:16px" aria-labelledby="netChartTitle">
          <h2 id="netChartTitle">Trafik jaringan masuk dan keluar host</h2>
          <div id="netPageChart"></div>
        </section>

        <div class="sec-head"><h2>Peta port app</h2><span class="count">${apps.length} app</span></div>
        ${
          apps.length
            ? `<div class="table-wrap"><table>
                <thead><tr><th>App</th><th>Port</th><th>Status</th><th class="ta-r">Statistik</th></tr></thead>
                <tbody>${apps
                  .map(
                    (app) => `<tr>
                      <td data-label="App"><div class="statecell"><span class="dot ${app.status === "running" ? "" : app.status === "stopped" ? "stop" : "crit"}" aria-hidden="true"></span><div><div class="nm">${escapeHtml(app.name || app.slug)}</div><div class="em mono">${escapeHtml(app.slug)}</div></div></div></td>
                      <td data-label="Port" class="mono">:${escapeHtml(app.port || "-")}</td>
                      <td data-label="Status"><span class="role-tag ${app.status === "running" ? "ok" : "stop"}">${escapeHtml(app.status)}</span></td>
                      <td class="ta-r"><a class="btn quiet" href="#/app-stats?slug=${encodeURIComponent(app.slug)}">Lihat</a></td>
                    </tr>`
                  )
                  .join("")}</tbody>
              </table></div>`
            : `<section class="panel"><p class="sub-line">Belum ada app terdaftar, jadi belum ada port yang dipetakan.</p></section>`
        }
      </div>`;

    renderMetricChart(document.getElementById("netPageChart"), {
      points,
      sortMode: currentRange === "30d" ? "hari" : "jam",
      series: [
        { key: "net_rx", label: "Masuk", cls: "l-rx", dotCls: "rx", unit: " B", minMax: 100 },
        { key: "net_tx", label: "Keluar", cls: "l-tx", dotCls: "tx", unit: " B", minMax: 100 },
      ],
    });

    container.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentRange = btn.getAttribute("data-range");
        renderNetworkPage(container);
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderNetworkPage(container));
  }
}
