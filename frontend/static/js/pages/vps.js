/**
 * VPS Control Panel (#/vps): Open Ports, PM2 Service Manager + Live Log Viewer, Tailscale Funnel, Swap, Tools & Password Change.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, hasPermission, showToast, state } from "../store.js";

let selectedLogApp = "statmon-rust";
let selectedLogLines = 80;
let selectedLogStream = "stdout";

export async function renderVpsPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat panel VPS...")}</div>`;

  try {
    const data = await api.get("/api/vps/overview");
    const ports = data.ports || [];
    const swaps = data.swaps || [];
    const peers = data.tailscale?.peers || [];
    const funnelStatus = data.tailscale?.funnel_status || "-";
    const pm2 = data.pm2 || [];
    const tools = data.tools || [];
    const canOperate = hasPermission("apps:control");
    const isSuperadmin = state.role === "superadmin";

    if (pm2.length && !pm2.some((p) => p.name === selectedLogApp)) {
      selectedLogApp = pm2[0].name;
    }

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Panel VPS & Jaringan</h1>
            <p>Manajemen port terbuka, PM2 + log live, Tailscale Funnel, swap device, tools runtime, dan keamanan akun.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="vpsRefreshBtn">
              <span class="ms" aria-hidden="true">refresh</span>Refresh
            </button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi">
            <span class="kpi-lbl">Port Listening</span>
            <span class="kpi-val">${ports.length}</span>
            <span class="kpi-sub">TCP / UDP aktif</span>
          </div>
          <div class="kpi">
            <span class="kpi-lbl">PM2 Online</span>
            <span class="kpi-val">${pm2.filter((p) => p.status === "online").length} / ${pm2.length}</span>
            <span class="kpi-sub">Daemon Debian</span>
          </div>
          <div class="kpi">
            <span class="kpi-lbl">Tailscale Peer</span>
            <span class="kpi-val">${peers.length}</span>
            <span class="kpi-sub">Jaringan Tailnet</span>
          </div>
          <div class="kpi">
            <span class="kpi-lbl">Swap Devices</span>
            <span class="kpi-val">${swaps.length}</span>
            <span class="kpi-sub">${swaps.map((s) => s.type).join(" + ") || "-"}</span>
          </div>
        </div>

        <section class="panel">
          <h2>PM2 Services & Live Log Viewer</h2>
          <div class="table-wrap" style="margin-bottom:14px">
            <table>
              <thead><tr><th>Service</th><th>Status</th><th>Restart</th><th>RAM</th><th class="ta-r">Aksi</th></tr></thead>
              <tbody>
                ${
                  pm2.length
                    ? pm2
                        .map(
                          (p) => `
                          <tr>
                            <td data-label="Service" class="mono"><b>${escapeHtml(p.name)}</b> <span class="sub-line">(#${p.pm_id})</span></td>
                            <td data-label="Status"><span class="role-tag ${p.status === "online" ? "ok" : "stop"}">${escapeHtml(p.status)}</span></td>
                            <td data-label="Restart" class="mono">${p.restarts ?? 0}</td>
                            <td data-label="RAM" class="mono">${p.memory_mb ?? 0} MB</td>
                            <td class="ta-r">
                              <div class="cellact">
                                ${canOperate ? `<button class="btn" type="button" data-pick-log="${escapeHtml(p.name)}">Log</button>` : ""}
                                ${canOperate ? `<button class="btn" type="button" data-pm2-act="restart" data-pm2-name="${escapeHtml(p.name)}">Restart</button>` : ""}
                                ${canOperate && p.name !== "statmon-rust" ? `<button class="btn danger" type="button" data-pm2-act="stop" data-pm2-name="${escapeHtml(p.name)}">Stop</button>` : ""}
                              </div>
                            </td>
                          </tr>
                        `
                        )
                        .join("")
                    : `<tr><td colspan="5">Tidak ada proses PM2.</td></tr>`
                }
              </tbody>
            </table>
          </div>

          ${
            canOperate
              ? `<div class="toolbar">
                  <select id="logAppSelect" class="live-select">
                    ${pm2.map((p) => `<option value="${escapeHtml(p.name)}" ${p.name === selectedLogApp ? "selected" : ""}>${escapeHtml(p.name)}</option>`).join("")}
                  </select>
                  <select id="logStreamSelect" class="live-select">
                    <option value="stdout" ${selectedLogStream === "stdout" ? "selected" : ""}>stdout</option>
                    <option value="stderr" ${selectedLogStream === "stderr" ? "selected" : ""}>stderr</option>
                  </select>
                  <select id="logLinesSelect" class="live-select">
                    ${[50, 80, 150, 250].map((n) => `<option value="${n}" ${n === selectedLogLines ? "selected" : ""}>${n} baris</option>`).join("")}
                  </select>
                  <button class="btn primary" type="button" id="fetchLogBtn">Muat Log</button>
                </div>
                <pre id="pm2LogOutput" class="logbox">Klik "Muat Log" atau tombol "Log" pada tabel service di atas.</pre>`
              : `<div class="sub-line">Role minimal operator diperlukan untuk melihat log PM2.</div>`
          }
        </section>

        <div class="cols even" style="margin-top:16px">
          <section class="panel">
            <h2>Port Terbuka (${ports.length})</h2>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Proto</th><th>Port</th><th>Alamat</th><th>Proses</th></tr></thead>
                <tbody>
                  ${ports
                    .map(
                      (pt) => `
                      <tr>
                        <td data-label="Proto" class="mono">${escapeHtml(pt.proto)}</td>
                        <td data-label="Port" class="mono"><b>${pt.port ?? "-"}</b></td>
                        <td data-label="Alamat" class="mono">${escapeHtml(pt.local_addr)}</td>
                        <td data-label="Proses" data-stack="1" class="mono">${escapeHtml(pt.process)}</td>
                      </tr>
                    `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </section>

          <section class="panel">
            <h2>Tailscale & Funnel Publik</h2>
            <div class="sub-line" style="margin-bottom:8px">Status Funnel saat ini:</div>
            <pre class="logbox" style="margin-bottom:12px">${escapeHtml(funnelStatus)}</pre>
            ${
              isSuperadmin
                ? `<div class="toolbar">
                    <input id="funnelPortInput" type="number" min="1025" max="65535" value="8080" class="live-select" style="width:120px" aria-label="Port Funnel">
                    <button class="btn primary" type="button" id="funnelEnableBtn">Aktifkan Funnel</button>
                    <button class="btn danger" type="button" id="funnelOffBtn">Matikan Funnel</button>
                  </div>`
                : ""
            }
            <div class="table-wrap" style="margin-top:10px">
              <table>
                <thead><tr><th>Host</th><th>IP Tailnet</th><th>OS</th><th>Status</th></tr></thead>
                <tbody>
                  ${peers
                    .map(
                      (pr) => `
                      <tr>
                        <td data-label="Host" class="mono">${escapeHtml(pr.host)}</td>
                        <td data-label="IP" class="mono">${escapeHtml(pr.ip)}</td>
                        <td data-label="OS">${escapeHtml(pr.os)}</td>
                        <td data-label="Status" class="sub-line">${escapeHtml(pr.status || "online")}</td>
                      </tr>
                    `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div class="cols even" style="margin-top:16px">
          <section class="panel">
            <h2>Swap Devices & Runtime Tools</h2>
            <div class="table-wrap" style="margin-bottom:12px">
              <table>
                <thead><tr><th>Device</th><th>Tipe</th><th>Terpakai / Total</th><th>Prioritas</th></tr></thead>
                <tbody>
                  ${
                    swaps.length
                      ? swaps
                          .map(
                            (s) => `
                            <tr>
                              <td data-label="Device" class="mono">${escapeHtml(s.filename)}</td>
                              <td data-label="Tipe">${escapeHtml(s.type)}</td>
                              <td data-label="Ukuran" class="mono">${s.used_mb} / ${s.size_mb} MB</td>
                              <td data-label="Prioritas" class="mono">${escapeHtml(s.priority)}</td>
                            </tr>
                          `
                          )
                          .join("")
                      : `<tr><td colspan="4">Tidak ada data /proc/swaps.</td></tr>`
                  }
                </tbody>
              </table>
            </div>
            <div class="pill-grid">
              ${tools
                .map(
                  (t) =>
                    `<span class="role-tag ${t.installed ? "ok" : ""}">${escapeHtml(t.name)} ${t.installed ? "OK" : "-"}</span>`
                )
                .join("")}
            </div>
          </section>

          <section class="panel">
            <h2>Ganti Password (${escapeHtml(state.user?.username || "-")})</h2>
            <p class="sub-line" style="margin-bottom:12px">Disarankan memakai password kuat minimal 8 karakter sebelum membuka panel ke Tailscale Funnel.</p>
            <form id="changePwForm">
              <div class="field">
                <label for="curPwInput">Password saat ini</label>
                <input id="curPwInput" type="password" required autocomplete="current-password">
              </div>
              <div class="field">
                <label for="newPwInput">Password baru (minimal 8 karakter)</label>
                <input id="newPwInput" type="password" required minlength="8" autocomplete="new-password">
              </div>
              <button class="btn primary" type="submit">Simpan Password Baru</button>
            </form>
          </section>
        </div>
      </div>
    `;

    document.getElementById("vpsRefreshBtn")?.addEventListener("click", () => renderVpsPage(container));

    const loadPm2Log = async () => {
      const pre = document.getElementById("pm2LogOutput");
      if (!pre) return;
      selectedLogApp = document.getElementById("logAppSelect")?.value || selectedLogApp;
      selectedLogStream = document.getElementById("logStreamSelect")?.value || selectedLogStream;
      selectedLogLines = Number(document.getElementById("logLinesSelect")?.value || 80);
      pre.textContent = `Memuat log ${selectedLogApp} (${selectedLogStream})...`;
      try {
        const res = await api.get(
          `/api/vps/pm2-logs?name=${encodeURIComponent(selectedLogApp)}&lines=${selectedLogLines}`
        );
        const content = selectedLogStream === "stderr" ? res.stderr : res.stdout;
        pre.textContent = content || `(Log ${selectedLogStream} kosong untuk ${selectedLogApp})`;
      } catch (err) {
        pre.textContent = err.message || "Gagal memuat log.";
      }
    };

    document.getElementById("fetchLogBtn")?.addEventListener("click", loadPm2Log);
    container.querySelectorAll("[data-pick-log]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedLogApp = btn.getAttribute("data-pick-log");
        const sel = document.getElementById("logAppSelect");
        if (sel) sel.value = selectedLogApp;
        loadPm2Log();
      });
    });

    container.querySelectorAll("[data-pm2-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.getAttribute("data-pm2-act");
        const name = btn.getAttribute("data-pm2-name");
        const ok = await confirmDialog({
          title: `${act} PM2 '${name}'?`,
          body: name === "start-ts" && act === "stop"
            ? "Menghentikan start-ts akan mematikan Tailscale."
            : `Jalankan pm2 ${act} ${name}?`,
          confirmLabel: act,
        });
        if (!ok) return;
        try {
          const qs = name === "start-ts" && act === "stop" ? "?confirm=true" : "";
          await api.post(`/api/pm2/${encodeURIComponent(name)}/${act}${qs}`);
          showToast(`PM2 ${act} '${name}' berhasil`);
          renderVpsPage(container);
        } catch (err) {
          showToast(err.message || `Gagal ${act} ${name}`);
        }
      });
    });

    document.getElementById("funnelEnableBtn")?.addEventListener("click", async () => {
      const port = Number(document.getElementById("funnelPortInput")?.value || 8080);
      const ok = await confirmDialog({
        title: `Ekspos port ${port} ke internet publik (Funnel)?`,
        body: `tailscale funnel --bg ${port} akan membuka layanan ke HTTPS publik. Pastikan autentikasi sudah aktif dan password kuat.`,
        confirmLabel: "Aktifkan",
      });
      if (!ok) return;
      try {
        await api.post("/api/vps/tailscale/funnel", { action: "enable", port, confirm: true });
        showToast(`Tailscale Funnel aktif di port ${port}`);
        renderVpsPage(container);
      } catch (err) {
        showToast(err.message || "Gagal mengaktifkan Funnel");
      }
    });

    document.getElementById("funnelOffBtn")?.addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: "Matikan Tailscale Funnel?",
        body: "Menjalankan tailscale funnel reset agar tidak ada port yang terekspos ke publik.",
        confirmLabel: "Matikan",
      });
      if (!ok) return;
      try {
        await api.post("/api/vps/tailscale/funnel", { action: "off", confirm: true });
        showToast("Tailscale Funnel dimatikan");
        renderVpsPage(container);
      } catch (err) {
        showToast(err.message || "Gagal mematikan Funnel");
      }
    });

    document.getElementById("changePwForm")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const cur = document.getElementById("curPwInput").value;
      const nextPw = document.getElementById("newPwInput").value;
      try {
        await api.post("/api/auth/change-password", {
          current_password: cur,
          new_password: nextPw,
        });
        document.getElementById("curPwInput").value = "";
        document.getElementById("newPwInput").value = "";
        showToast("Password berhasil diperbarui");
      } catch (err) {
        showToast(err.message || "Gagal mengganti password");
      }
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderVpsPage(container));
  }
}
