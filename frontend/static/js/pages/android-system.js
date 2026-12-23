/**
 * Android Hardware, Magisk Root, Thermal, CPU Governor, Gesture XOS, Users/Google Accounts & Termux (#/android-system).
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, showToast, state } from "../store.js";

export async function renderAndroidSystemPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat info Android, Root & Termux...")}</div>`;

  try {
    const [rootInfo, cpuInfo, thermal, gesture, usersAcc, termux] = await Promise.all([
      api.get("/api/android/root"),
      api.get("/api/android/cpu"),
      api.get("/api/android/thermal"),
      api.get("/api/android/gesture"),
      api.get("/api/android/users-accounts"),
      api.get("/api/termux/status"),
    ]);

    const isSuperadmin = state.role === "superadmin";
    const r = rootInfo.root || {};
    const d = rootInfo.device || {};
    const mods = rootInfo.modules || [];
    const zones = thermal.zones || [];
    const govs = cpuInfo.available_governors || [];

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Android, Root & Termux</h1>
            <p>${escapeHtml(d.brand || "")} ${escapeHtml(d.model || "")} · Android ${escapeHtml(d.android || "-")} · Kernel asli ${escapeHtml((d.kernel_real || "").split(" ")[2] || "-")}</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="refreshAndroidSysBtn">
              <span class="ms" aria-hidden="true">refresh</span>Refresh
            </button>
          </div>
        </div>

        <div class="cards">
          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">Magisk & Kondisi Root</span></div>
            <div class="sub-line">${escapeHtml(r.manager || "-")} (${escapeHtml(r.su_version || "-")})</div>
            <div class="metrics">
              <span>SELinux <b>${escapeHtml(r.selinux || "-")}</b></span>
              <span>Boot <b>${escapeHtml(r.verified_boot || "-")}</b></span>
            </div>
            <div class="sub-line" style="margin-top:4px">DenyList: ${escapeHtml(r.denylist || "-")} · Swappiness: ${escapeHtml(rootInfo.memory_tuning?.swappiness || "-")} · zRAM: ${escapeHtml(rootInfo.memory_tuning?.zram_algorithm || "-")}</div>
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">User & Akun Google</span></div>
            <div class="sub-line">Android: ${escapeHtml((usersAcc.android_users || []).join(", ") || "-")}</div>
            <div class="metrics">
              <span>Akun Google <b>${usersAcc.google_accounts?.count ?? 0}</b></span>
              <span>Termux <b>${escapeHtml(usersAcc.termux_user || "-")}</b></span>
            </div>
            <div class="sub-line mono" style="margin-top:4px">${escapeHtml((usersAcc.google_accounts?.accounts || []).join(", ") || "-")}</div>
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">Gesture Android 9 XOS</span></div>
            <div class="sub-line">${escapeHtml(gesture.display?.size || "-")} · ${escapeHtml(gesture.display?.wakefulness || "-")}</div>
            <div class="metrics">
              <span>Nav XOS <b>${escapeHtml(gesture.xos_android9?.os_navigationbar_gesture || "-")}</b></span>
              <span>Double-Tap <b>${escapeHtml(gesture.aosp_secure?.double_tap_to_wake || "-")}</b></span>
            </div>
            ${
              isSuperadmin
                ? `<div class="actions" style="margin-top:8px">
                    <button class="btn" type="button" data-keyevent="224">Wake</button>
                    <button class="btn" type="button" data-keyevent="3">Home</button>
                    <button class="btn" type="button" data-keyevent="4">Back</button>
                    <button class="btn" type="button" data-keyevent="223">Sleep</button>
                  </div>`
                : ""
            }
          </article>

          <article class="card">
            <div class="card-top"><span class="dot"></span><span class="nm">Termux Host</span></div>
            <div class="sub-line">Paket: ${termux.pkg_count ?? "-"} · sv terpasang: ${termux.capabilities?.termux_services_sv_installed ? "Ya" : "Tidak"} · termux-api CLI: ${termux.capabilities?.termux_api_cli_installed ? "Ya" : "Tidak"}</div>
            <div class="sub-line mono" style="margin-top:4px">${escapeHtml(termux.paths?.home || "-")}</div>
          </article>
        </div>

        <section class="panel" style="margin-top:20px">
          <h2>CPU Governor & Cluster (policy0 / policy4)</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Cluster</th><th>Core</th><th>Saat Ini</th><th>Min / Max (kHz)</th><th>HW Max (kHz)</th><th>Governor</th></tr></thead>
              <tbody>
                <tr>
                  <td data-label="Cluster" class="mono">policy0</td>
                  <td data-label="Core">0-3</td>
                  <td data-label="Saat Ini" class="mono">${cpuInfo.policy0?.cur_mhz ?? "-"} MHz</td>
                  <td data-label="Min/Max" class="mono">${cpuInfo.policy0?.min_khz ?? "-"} / ${cpuInfo.policy0?.max_khz ?? "-"}</td>
                  <td data-label="HW Max" class="mono">${cpuInfo.policy0?.hw_max_khz ?? "-"}</td>
                  <td data-label="Governor" class="mono">${escapeHtml(cpuInfo.policy0?.governor || "-")}</td>
                </tr>
                <tr>
                  <td data-label="Cluster" class="mono">policy4</td>
                  <td data-label="Core">4-7</td>
                  <td data-label="Saat Ini" class="mono">${cpuInfo.policy4?.cur_mhz ?? "-"} MHz</td>
                  <td data-label="Min/Max" class="mono">${cpuInfo.policy4?.min_khz ?? "-"} / ${cpuInfo.policy4?.max_khz ?? "-"}</td>
                  <td data-label="HW Max" class="mono">${cpuInfo.policy4?.hw_max_khz ?? "-"}</td>
                  <td data-label="Governor" class="mono">${escapeHtml(cpuInfo.policy4?.governor || "-")}</td>
                </tr>
              </tbody>
            </table>
          </div>
          ${
            isSuperadmin && govs.length
              ? `<div class="toolbar" style="margin-top:12px">
                  <select id="govSelect" class="btn">${govs.map((g) => `<option value="${escapeHtml(g)}" ${g === cpuInfo.policy0?.governor ? "selected" : ""}>${escapeHtml(g)}</option>`).join("")}</select>
                  <button class="btn primary" type="button" id="applyGovBtn">Terapkan Governor (policy0 + policy4)</button>
                </div>`
              : ""
          }
        </section>

        <section class="panel" style="margin-top:20px">
          <h2>Modul Magisk (${mods.length}) & service.d</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>Nama</th><th>Versi</th><th>Status</th></tr></thead>
              <tbody>
                ${mods
                  .map(
                    (m) => `
                    <tr>
                      <td data-label="ID" class="mono">${escapeHtml(m.id)}</td>
                      <td data-label="Nama">${escapeHtml(m.name)}</td>
                      <td data-label="Versi" class="mono">${escapeHtml(m.version)}</td>
                      <td data-label="Status"><span class="role-tag ${m.state === "enabled" ? "ok" : "stop"}">${escapeHtml(m.state)}</span></td>
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
          <div class="sub-line mono" style="margin-top:8px">service.d: ${escapeHtml((rootInfo.service_d || []).join(", ") || "-")}</div>
        </section>

        <section class="panel" style="margin-top:20px">
          <h2>Sensor Suhu Aktif (${zones.length})</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Zone</th><th>Type</th><th>Suhu (C)</th></tr></thead>
              <tbody>
                ${zones
                  .map(
                    (z) => `
                    <tr>
                      <td data-label="Zone" class="mono">${escapeHtml(z.zone)}</td>
                      <td data-label="Type" class="mono">${escapeHtml(z.sensor_type)}</td>
                      <td data-label="Suhu" class="mono">${z.temp_c} C</td>
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel" style="margin-top:20px">
          <h2>Isi Direktori Home Termux (${(termux.home_entries || []).length})</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Nama</th><th>Tipe</th><th>Ukuran</th><th>Status</th></tr></thead>
              <tbody>
                ${(termux.home_entries || [])
                  .map(
                    (e) => `
                    <tr>
                      <td data-label="Nama" class="mono">${escapeHtml(e.name)}</td>
                      <td data-label="Tipe">${escapeHtml(e.kind)}</td>
                      <td data-label="Ukuran" class="mono">${e.size_bytes} B</td>
                      <td data-label="Status">${e.sensitive ? `<span class="role-tag stop">Sensitif</span>` : `<span class="role-tag ok">Normal</span>`}</td>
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

    document.getElementById("refreshAndroidSysBtn")?.addEventListener("click", () => {
      renderAndroidSystemPage(container);
    });

    document.getElementById("applyGovBtn")?.addEventListener("click", async () => {
      const gov = document.getElementById("govSelect")?.value;
      const ok = await confirmDialog({
        title: `Ganti governor ke '${gov}'?`,
        body: "Perubahan berlaku sementara (hilang setelah reboot / bisa di-override thermal MediaTek).",
        confirmLabel: "Terapkan",
      });
      if (!ok) return;
      try {
        await api.post("/api/android/cpu/governor", { governor: gov, policy: "all" });
        showToast(`Governor diubah ke ${gov}`);
        renderAndroidSystemPage(container);
      } catch (err) {
        showToast(err.message || "Gagal mengubah governor");
      }
    });

    container.querySelectorAll("[data-keyevent]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const code = Number(btn.getAttribute("data-keyevent"));
        try {
          await api.post("/api/android/gesture/exec", { action: "keyevent", keycode: code });
          showToast(`Keyevent ${code} dikirim`);
        } catch (err) {
          showToast(err.message || "Gagal mengirim keyevent");
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderAndroidSystemPage(container));
  }
}
