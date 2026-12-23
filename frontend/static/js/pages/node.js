/**
 * Host Termux (#/node): perangkat, PRoot Debian, dan Termux yang
 * menjalankan StatMon, dari backend Rust.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml } from "../store.js";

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
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat keadaan host Termux...")}</div>`;

  try {
    const [sys, batt, therm, rootInfo, termux] = await Promise.all([
      api.get("/api/system"),
      api.get("/api/android/battery").catch(() => null),
      api.get("/api/android/thermal").catch(() => null),
      api.get("/api/android/root").catch(() => null),
      api.get("/api/termux/status").catch(() => null),
    ]);
    const mem = sys.memory || {};
    const disk = sys.disk || {};
    const cpu = sys.cpu || {};
    const device = rootInfo?.device || {};

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Host Termux</h1>
            <p>${escapeHtml(device.model || "Infinix X650C")} menjalankan Termux dan PRoot ${escapeHtml(sys.os || "Debian 13")}. Uptime ${fmtUptime(sys.uptime_sec)}.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="nodeRefresh"><span class="ms" aria-hidden="true">refresh</span>Muat ulang</button>
            <a class="btn" href="#/android-system">Android & Root</a>
          </div>
        </div>

        <div class="readout">
          <div class="cell"><div class="k">CPU</div><div class="v">${cpu.usage_pct ?? 0}<span class="u">%</span></div><div class="f">${escapeHtml(cpu.model || "ARM64")} · ${cpu.cores || 8} core</div></div>
          <div class="cell"><div class="k">RAM</div><div class="v">${mem.used_pct ?? 0}<span class="u">%</span></div><div class="f">${fmtGb(mem.used_mb)} / ${fmtGb(mem.total_mb)}</div></div>
          <div class="cell"><div class="k">Disk</div><div class="v">${disk.used_pct ?? 0}<span class="u">%</span></div><div class="f">${fmtGb(disk.used_mb)} / ${fmtGb(disk.total_mb)} · ${escapeHtml(disk.fstype || "-")}</div></div>
          <div class="cell"><div class="k">Baterai</div><div class="v">${batt ? escapeHtml(String(batt.capacity_pct ?? "-")) : "-"}<span class="u">${batt ? "%" : ""}</span></div><div class="f">${batt ? `${escapeHtml(batt.status || "-")} · ${batt.temp_c ?? "-"} C` : "SSH Android tidak terjangkau"}</div></div>
        </div>

        <div class="cols" style="margin-top:16px">
          <section class="panel" aria-labelledby="nodeUsageTitle">
            <h2 id="nodeUsageTitle">Pemakaian sumber daya</h2>
            ${meter("CPU", cpu.usage_pct, `Load ${cpu.loadavg || "-"} · P0/P4 ${cpu.policy0_cur_mhz ?? "-"} / ${cpu.policy4_cur_mhz ?? "-"} MHz`)}
            ${meter("RAM", mem.used_pct, `${fmtGb(mem.used_mb)} dari ${fmtGb(mem.total_mb)} · tersedia ${fmtGb(mem.available_mb)}`)}
            ${meter("Swap", mem.swap_total_mb ? (mem.swap_used_mb / mem.swap_total_mb) * 100 : 0, `${fmtGb(mem.swap_used_mb)} dari ${fmtGb(mem.swap_total_mb)}`)}
            ${meter("Disk", disk.used_pct, `${fmtGb(disk.used_mb)} dari ${fmtGb(disk.total_mb)}`)}
            ${batt ? meter("Baterai", batt.capacity_pct, `${batt.status || "-"} · ${batt.voltage_v ?? "-"}V · CPU ${therm?.summary?.cpu_c ?? "-"} C`) : ""}
          </section>

          <section class="panel" aria-labelledby="nodeIdentityTitle">
            <h2 id="nodeIdentityTitle">Identitas host</h2>
            <div class="kv">
              <span>Perangkat</span><span>${escapeHtml(device.model || "Infinix X650C")}</span>
              <span>Sistem PRoot</span><span>${escapeHtml(sys.os || "Debian 13")}</span>
              <span>Uptime</span><span>${fmtUptime(sys.uptime_sec)}</span>
              <span>IP Tailscale</span><code>${escapeHtml(sys.network?.tailscale_ip || "-")}</code>
              <span>Paket Termux</span><span>${termux?.pkg_count ?? "-"}</span>
              <span>termux-services</span><span>${termux?.capabilities?.termux_services_sv_installed ? "terpasang" : "tidak terpasang"}</span>
              <span>termux-api CLI</span><span>${termux?.capabilities?.termux_api_cli_installed ? "terpasang" : "tidak terpasang"}</span>
              <span>Home Termux</span><code>${escapeHtml(termux?.paths?.home || "-")}</code>
            </div>
            <div class="actions" style="margin-top:16px">
              <a class="btn" href="#/processes">Proses PM2</a>
              <a class="btn" href="#/network">Jaringan</a>
              <a class="btn" href="#/files">Berkas</a>
            </div>
          </section>
        </div>
      </div>`;

    document.getElementById("nodeRefresh")?.addEventListener("click", () => renderNodePage(container));
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderNodePage(container));
  }
}
