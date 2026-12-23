/**
 * Overview dashboard (#/overview): incident band, host readout, apps table/card switch,
 * combined CPU/RAM chart, active alerts, and recent logs.
 */

import { api } from "../api.js";
import { openConsole } from "../components/console-drawer.js";
import { renderEmptyState, renderErrorState, renderLoadingState } from "../components/state-view.js";
import { renderMetricChart } from "../components/metric-chart.js";
import { escapeHtml, hasPermission, showToast, state } from "../store.js";

function statusDotClass(status) {
  if (status === "running") return "dot";
  if (status === "stopped") return "dot stop";
  return "dot crit";
}

function statusLabel(status) {
  if (status === "running") return "jalan";
  if (status === "stopped") return "berhenti";
  if (status === "crashed") return "crashed";
  return "broken";
}

function renderAppIcon(app) {
  const cls = app.status === "running" ? "ok" : app.status === "stopped" ? "stop" : "crit";
  if (app.icon) {
    return `<span class="app-icon ${cls}"><span class="ms" aria-hidden="true">${escapeHtml(app.icon)}</span></span>`;
  }
  return `<span class="${statusDotClass(app.status)}" aria-hidden="true"></span>`;
}

export async function renderOverviewPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat ringkasan server...")}</div>`;

  try {
    const [sys, apps, stats, alertsRes, logsRes, ts] = await Promise.all([
      api.get("/api/system"),
      api.get("/api/apps"),
      api.get("/api/system/stats?range=24h"),
      api.get("/api/alerts?acked=false"),
      api.get("/api/logs?limit=8"),
      api.get("/api/system/tailscale").catch(() => ({ connected: false })),
    ]);

    state.apps = apps;
    state.unreadAlerts = alertsRes.unread_count || 0;

    const brokenOrCrashed = apps.filter((a) => a.status === "crashed" || a.status === "broken");
    const incidentHtml = brokenOrCrashed.length
      ? `
        <div class="incident" role="alert">
          <div>
            <div class="kicker"><span class="ms" aria-hidden="true">error</span>Perlu tindakan (${brokenOrCrashed.length})</div>
            <h2>${escapeHtml(brokenOrCrashed.map((a) => a.name || a.slug).join(", "))}</h2>
            <p>Proses berhenti tak terduga atau manifest invalid. Periksa konsol atau mulai ulang.</p>
          </div>
          <div class="actions">
            ${
              hasPermission("apps:control") && brokenOrCrashed[0].status === "crashed"
                ? `<button class="btn primary" type="button" data-action="restart" data-slug="${escapeHtml(brokenOrCrashed[0].slug)}"><span class="ms" aria-hidden="true">restart_alt</span>Mulai ulang ${escapeHtml(brokenOrCrashed[0].slug)}</button>`
                : ""
            }
          </div>
        </div>
      `
      : "";

    const appMetricsBySlug = new Map((sys.apps || []).map((a) => [a.slug, a]));
    const canControl = hasPermission("apps:control");
    const canManage = hasPermission("apps:manage");

    const appsContent = !apps.length
      ? renderEmptyState({
          title: "Belum ada app terdaftar",
          description: "Buat app baru atau tambahkan manifest.json di folder APPS_ROOT.",
          ctaLabel: canManage ? "Buat app pertama" : "",
          ctaHref: "#/new-app",
        })
      : state.appViewMode === "cards"
      ? `<div class="cards">${apps
          .map((app) => {
            const m = appMetricsBySlug.get(app.slug) || { cpu_pct: 0, mem_mb: 0 };
            return `
              <article class="card ${app.status === "crashed" || app.status === "broken" ? "crit" : ""}">
                <div class="card-top">
                  ${renderAppIcon(app)}
                  <span class="nm">${escapeHtml(app.name || app.slug)}</span>
                  <span class="port">:${escapeHtml(app.port || "-")}</span>
                </div>
                <div class="sub-line">${escapeHtml(app.slug)} · ${statusLabel(app.status)}</div>
                <div class="metrics">
                  <span>CPU <b>${Number(m.cpu_pct || 0).toFixed(1)}%</b></span>
                  <span>RAM <b>${Number(m.mem_mb || 0).toFixed(1)} MB</b></span>
                </div>
                <div class="actions" style="margin-top:4px">
                  ${
                    canControl && app.status === "running"
                      ? `<button class="btn" type="button" data-console="${escapeHtml(app.slug)}"><span class="ms" aria-hidden="true">terminal</span>Konsol</button>`
                      : ""
                  }
                  ${
                    canControl
                      ? app.status === "running"
                        ? `<button class="btn danger" type="button" data-action="stop" data-slug="${escapeHtml(app.slug)}">Hentikan</button>`
                        : `<button class="btn primary" type="button" data-action="start" data-slug="${escapeHtml(app.slug)}">Nyalakan</button>`
                      : ""
                  }
                  <a class="btn quiet" href="#/app-stats?slug=${encodeURIComponent(app.slug)}">Statistik</a>
                </div>
              </article>
            `;
          })
          .join("")}</div>`
      : `<div class="table-wrap"><table>
          <thead><tr><th>App</th><th>Port</th><th>Status</th><th>CPU</th><th>RAM</th><th class="ta-r">Aksi</th></tr></thead>
          <tbody>${apps
            .map((app) => {
              const m = appMetricsBySlug.get(app.slug) || { cpu_pct: 0, mem_mb: 0 };
              return `
                <tr>
                  <td data-label="App">
                    <div class="statecell">
                      ${renderAppIcon(app)}
                      <div><div class="nm">${escapeHtml(app.name || app.slug)}</div><div class="em mono">${escapeHtml(app.slug)}</div></div>
                    </div>
                  </td>
                  <td data-label="Port" class="mono">:${escapeHtml(app.port || "-")}</td>
                  <td data-label="Status"><span class="role-tag ${app.status === "running" ? "ok" : "stop"}">${statusLabel(app.status)}</span></td>
                  <td data-label="CPU">${Number(m.cpu_pct || 0).toFixed(1)}%</td>
                  <td data-label="RAM">${Number(m.mem_mb || 0).toFixed(1)} MB</td>
                  <td class="ta-r">
                    <div class="cellact">
                      ${canControl && app.status === "running" ? `<button class="btn" type="button" data-console="${escapeHtml(app.slug)}"><span class="ms" aria-hidden="true">terminal</span>Konsol</button>` : ""}
                      ${
                        canControl
                          ? app.status === "running"
                            ? `<button class="btn danger" type="button" data-action="stop" data-slug="${escapeHtml(app.slug)}">Hentikan</button>`
                            : `<button class="btn primary" type="button" data-action="start" data-slug="${escapeHtml(app.slug)}">Nyalakan</button>`
                          : ""
                      }
                      <a class="btn quiet" href="#/app-stats?slug=${encodeURIComponent(app.slug)}">Statistik</a>
                    </div>
                  </td>
                </tr>
              `;
            })
            .join("")}</tbody>
        </table></div>`;

    const battText = sys.battery ? `${sys.battery.pct ?? "-"}% (${sys.battery.temperature ?? "-"} C)` : "Tidak tersedia";
    const memPct = Number(sys.mem?.pct || 0).toFixed(1);
    const diskPct = Number(sys.disk?.pct || 0).toFixed(1);

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Overview</h1>
            <p>${apps.filter((a) => a.status === "running").length} dari ${apps.length} app berjalan.</p>
          </div>
          <div class="actions">
            ${canManage ? `<a class="btn primary" href="#/new-app"><span class="ms" aria-hidden="true">add_box</span>Buat app</a>` : ""}
          </div>
        </div>

        ${incidentHtml}

        <div class="readout">
          <div class="cell"><div class="k">CPU Host</div><div class="v">${Number(sys.cpu_pct || 0).toFixed(1)}<span class="u">%</span></div><div class="f">Sampler background</div></div>
          <div class="cell"><div class="k">RAM</div><div class="v">${memPct}<span class="u">%</span></div><div class="f">${Number(sys.mem?.used_mb || 0).toFixed(0)} / ${Number(sys.mem?.total_mb || 0).toFixed(0)} MB</div></div>
          <div class="cell"><div class="k">Disk</div><div class="v">${diskPct}<span class="u">%</span></div><div class="f ${diskPct >= 90 ? "crit" : ""}">${Number(sys.disk?.avail_mb || 0).toFixed(0)} MB bebas</div></div>
          <div class="cell"><div class="k">Baterai</div><div class="v">${sys.battery ? escapeHtml(String(sys.battery.pct ?? "-")) : "-"}<span class="u">${sys.battery ? "%" : ""}</span></div><div class="f">${escapeHtml(battText)}</div></div>
        </div>

        <div class="netbar">
          <span class="dot ${ts.connected ? "" : "off"}" aria-hidden="true"></span>
          <b>${ts.connected ? "Tailscale tersambung" : "Tailscale offline"}</b>
          <span class="neturl">${escapeHtml(ts.serve_url || "127.0.0.1:8080")}</span>
          <a class="netlink" href="#/deploy">Lihat jaringan</a>
        </div>

        <div class="sec-head">
          <h2>Proses</h2>
          <span class="count">${apps.length} terdaftar</span>
          <div class="seg" role="group" aria-label="Tampilan daftar proses" style="margin-left:auto">
            <button type="button" id="viewTableBtn" aria-pressed="${state.appViewMode !== "cards"}"><span class="ms" aria-hidden="true">view_list</span>Tabel</button>
            <button type="button" id="viewCardsBtn" aria-pressed="${state.appViewMode === "cards"}"><span class="ms" aria-hidden="true">grid_view</span>Kartu</button>
          </div>
        </div>
        ${appsContent}

        <div class="cols">
          <section class="panel" aria-labelledby="hostChartTitle">
            <h2 id="hostChartTitle">Beban CPU dan RAM host, 24 jam terakhir</h2>
            <div id="overviewHostChart"></div>
          </section>
          <section class="panel" aria-labelledby="ovAlertTitle">
            <h2 id="ovAlertTitle">Alert aktif <span class="count">${alertsRes.unread_count}</span></h2>
            ${
              alertsRes.items.length
                ? alertsRes.items.slice(0, 5).map((al) => `
                    <div class="alertrow">
                      <span class="dot ${al.severity === "critical" ? "crit" : "warn"}" aria-hidden="true"></span>
                      <div class="body">
                        <b>${escapeHtml(al.kind)}</b>
                        <div>${escapeHtml(al.msg)}</div>
                      </div>
                      <span class="t">x${al.count}</span>
                    </div>
                  `).join("")
                : `<p class="sub-line">Tidak ada alert aktif.</p>`
            }
          </section>
        </div>

        <section class="panel" style="margin-top:16px" aria-labelledby="ovLogTitle">
          <h2 id="ovLogTitle">Log terbaru</h2>
          <div class="logmini">
            ${
              logsRes.items.length
                ? logsRes.items.map((l) => `
                    <div class="logrow">
                      <span class="lv ${escapeHtml(l.level)}">${escapeHtml(l.level.toUpperCase())}</span>
                      <span>${escapeHtml(l.msg)}</span>
                      <span class="t">${escapeHtml(l.source)}</span>
                    </div>
                  `).join("")
                : `<div class="logrow"><span>-</span><span>Belum ada log tercatat.</span><span class="t">-</span></div>`
            }
          </div>
        </section>
      </div>
    `;

    renderMetricChart(document.getElementById("overviewHostChart"), {
      points: stats.points || [],
      sortMode: "jam",
      series: [
        { key: "cpu_avg", label: "CPU", cls: "l-cpu", dotCls: "cpu", unit: "%", minMax: 100 },
        { key: "mem_avg", label: "RAM (MB)", cls: "l-ram", dotCls: "ram", unit: " MB", minMax: 512 },
      ],
    });

    document.getElementById("viewTableBtn")?.addEventListener("click", () => {
      state.appViewMode = "table";
      localStorage.setItem("portal-app-view", "table");
      renderOverviewPage(container);
    });
    document.getElementById("viewCardsBtn")?.addEventListener("click", () => {
      state.appViewMode = "cards";
      localStorage.setItem("portal-app-view", "cards");
      renderOverviewPage(container);
    });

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
          await renderOverviewPage(container);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderOverviewPage(container));
  }
}
