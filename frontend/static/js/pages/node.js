/**
 * Node page (#/node): the host device itself, resource usage with meters,
 * battery, Tailscale identity, and Android actions.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml, hasPermission, showToast, state } from "../store.js";

function meter(label, pct, detail) {
  const value = Math.max(0, Math.min(100, Number(pct || 0)));
  const cls = value >= 90 ? "crit" : value >= 75 ? "warn" : "";
  return `
    <div class="meter-row">
      <div class="meter-head"><span>${escapeHtml(label)}</span><b>${value.toFixed(1)}%</b></div>
      <div class="meter" role="progressbar" aria-label="${escapeHtml(label)}" aria-valuenow="${value.toFixed(0)}" aria-valuemin="0" aria-valuemax="100">
        <i class="${cls}" style="width:${value.toFixed(1)}%"></i>
      </div>
      <div class="f">${escapeHtml(detail)}</div>
    </div>`;
}

export async function renderNodePage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat keadaan node...")}</div>`;

  try {
    const [sys, apps, ts] = await Promise.all([
      api.get("/api/system"),
      api.get("/api/apps"),
      api.get("/api/system/tailscale").catch(() => ({ connected: false })),
    ]);
    state.apps = apps;
    const batt = sys.battery;
    const running = apps.filter((a) => a.status === "running").length;

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Node</h1>
            <p>Perangkat host yang menjalankan seluruh app dan sampler.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="nodeRefresh"><span class="ms" aria-hidden="true">refresh</span>Muat ulang</button>
            ${
              hasPermission("android:action")
                ? `<button class="btn primary" type="button" id="nodeWakelock"><span class="ms" aria-hidden="true">bolt</span>Pasang Wake-Lock</button>`
                : ""
            }
          </div>
        </div>

        <div class="readout">
          <div class="cell"><div class="k">CPU Host</div><div class="v">${Number(sys.cpu_pct || 0).toFixed(1)}<span class="u">%</span></div><div class="f">sampler background</div></div>
          <div class="cell"><div class="k">RAM</div><div class="v">${Number(sys.mem?.pct || 0).toFixed(1)}<span class="u">%</span></div><div class="f">${Number(sys.mem?.used_mb || 0).toFixed(0)} / ${Number(sys.mem?.total_mb || 0).toFixed(0)} MB</div></div>
          <div class="cell"><div class="k">Disk</div><div class="v">${Number(sys.disk?.pct || 0).toFixed(1)}<span class="u">%</span></div><div class="f">${Number(sys.disk?.avail_mb || 0).toFixed(0)} MB bebas</div></div>
          <div class="cell"><div class="k">Baterai</div><div class="v">${batt ? escapeHtml(String(batt.pct ?? "-")) : "-"}<span class="u">${batt ? "%" : ""}</span></div><div class="f">${batt ? `${escapeHtml(String(batt.temperature ?? "-"))} C` : "Tidak tersedia"}</div></div>
        </div>

        <div class="cols" style="margin-top:16px">
          <section class="panel" aria-labelledby="nodeUsageTitle">
            <h2 id="nodeUsageTitle">Pemakaian sumber daya</h2>
            ${meter("CPU", sys.cpu_pct, "Beban host saat ini")}
            ${meter("RAM", sys.mem?.pct, `${Number(sys.mem?.used_mb || 0).toFixed(0)} MB dari ${Number(sys.mem?.total_mb || 0).toFixed(0)} MB`)}
            ${meter("Disk", sys.disk?.pct, `${Number(sys.disk?.avail_mb || 0).toFixed(0)} MB masih bebas`)}
            ${batt ? meter("Baterai", batt.pct, `Suhu ${batt.temperature ?? "-"} C`) : ""}
          </section>

          <section class="panel" aria-labelledby="nodeIdentityTitle">
            <h2 id="nodeIdentityTitle">Identitas node</h2>
            <div class="kv">
              <span>Tailscale</span><span><span class="role-tag ${ts.connected ? "ok" : "stop"}">${ts.connected ? "tersambung" : "offline"}</span></span>
              <span>Alamat serve</span><code>${escapeHtml(ts.serve_url || "127.0.0.1:8080")}</code>
              <span>App berjalan</span><span>${running} dari ${apps.length} terdaftar</span>
              <span>RAM total</span><span>${Number(sys.mem?.total_mb || 0).toFixed(0)} MB</span>
              <span>Disk bebas</span><span>${Number(sys.disk?.avail_mb || 0).toFixed(0)} MB</span>
            </div>
            <div class="actions" style="margin-top:16px">
              <a class="btn" href="#/network">Lihat network</a>
              <a class="btn" href="#/processes">Lihat proses</a>
              <a class="btn" href="#/stats">Statistik host</a>
            </div>
          </section>
        </div>
      </div>`;

    document.getElementById("nodeRefresh")?.addEventListener("click", () => renderNodePage(container));
    document.getElementById("nodeWakelock")?.addEventListener("click", async (ev) => {
      ev.currentTarget.disabled = true;
      try {
        await api.post("/api/system/android-action", { action: "wakelock" });
        showToast("termux-wake-lock aktif");
      } catch (err) {
        showToast(err.message);
      } finally {
        ev.currentTarget.disabled = false;
      }
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderNodePage(container));
  }
}
