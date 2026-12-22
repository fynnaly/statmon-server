/**
 * Android Application Manager (#/android-apps): 199 packages, 4-tier safety, UAD-ng, and gentle RAM clean.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, hasPermission, showToast, state } from "../store.js";

let activeFilter = "running";
let searchQuery = "";
let excludeList = "com.duckduckgo.mobile.android,ai.bixberry.app";

function tierBadge(tier, label) {
  const cls = tier === 0 || tier === 1 ? "stop" : tier === 2 ? "admin" : "ok";
  return `<span class="role-tag ${cls}">T${tier} · ${escapeHtml(label)}</span>`;
}

export async function renderAndroidAppsPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat daftar aplikasi Android...")}</div>`;

  try {
    const params = new URLSearchParams({ filter: activeFilter });
    if (searchQuery) params.set("search", searchQuery);
    const data = await api.get(`/api/android/apps?${params.toString()}`);
    const summary = data.summary || {};
    const apps = data.apps || [];
    const canControl = hasPermission("android:control");
    const isSuperadmin = state.role === "superadmin";

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Aplikasi Android (${summary.total ?? 0})</h1>
            <p>User: ${summary.third_party ?? 0} · Sistem: ${summary.system ?? 0} · Disabled: ${summary.disabled ?? 0} · UAD-ng cache: ${summary.uad_entries_cached ?? 0}</p>
          </div>
          <div class="actions">
            ${
              canControl
                ? `<button class="btn" type="button" id="syncUadBtn"><span class="ms" aria-hidden="true">sync</span>Sync UAD-ng</button>`
                : ""
            }
            ${
              canControl
                ? `<button class="btn primary" type="button" id="cleanRamBtn"><span class="ms" aria-hidden="true">cleaning_services</span>Clean RAM Lembut</button>`
                : ""
            }
          </div>
        </div>

        ${
          canControl
            ? `<div class="panel" style="margin-bottom:16px">
                <div class="field" style="margin:0">
                  <label for="excludeRamInput">Pengecualian Clean RAM (pisahkan koma; foreground otomatis aman)</label>
                  <input id="excludeRamInput" value="${escapeHtml(excludeList)}" autocomplete="off" spellcheck="false">
                </div>
              </div>`
            : ""
        }

        <div class="toolbar">
          <div class="chip-row">
            ${[
              ["running", "Berjalan"],
              ["user", "Third-Party"],
              ["system", "Sistem"],
              ["disabled", "Disabled"],
              ["all", "Semua"],
            ]
              .map(
                ([f, lbl]) =>
                  `<button class="chip" type="button" data-filter="${f}" aria-pressed="${activeFilter === f}">${lbl}</button>`
              )
              .join("")}
          </div>
          <label class="search" for="appSearchInput">
            <span class="ms" aria-hidden="true">search</span>
            <input id="appSearchInput" value="${escapeHtml(searchQuery)}" placeholder="Cari package (mis. google, transsion)" autocomplete="off">
          </label>
          <button class="btn" type="button" id="appSearchBtn">Cari</button>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Package & Info UAD-ng</th><th>Tier Keamanan</th><th>Status / RAM</th><th class="ta-r">Aksi</th></tr></thead>
            <tbody>
              ${
                apps.length
                  ? apps
                      .map((a) => {
                        const blocked = a.safety_tier === 0 || a.safety_tier === 1;
                        const needAdmin = a.safety_tier === 2 && !isSuperadmin;
                        const desc = a.uad?.description ? escapeHtml(a.uad.description).slice(0, 140) : "";
                        return `
                          <tr>
                            <td data-label="Package" data-stack="1">
                              <div class="nm mono">${escapeHtml(a.package)}</div>
                              <div class="em mono">${escapeHtml(a.apk_path || "-")}</div>
                              ${desc ? `<div class="sub-line">${desc}</div>` : ""}
                            </td>
                            <td data-label="Tier">${tierBadge(a.safety_tier, a.safety_label)}</td>
                            <td data-label="Status">
                              <span class="role-tag ${a.enabled ? "ok" : "stop"}">${a.enabled ? "Aktif" : "Disabled"}</span>
                              ${a.running ? `<div class="mono" style="margin-top:4px">${a.rss_mb} MB</div>` : ""}
                            </td>
                            <td class="ta-r">
                              <div class="cellact">
                                ${
                                  !canControl || blocked || needAdmin
                                    ? `<span class="sub-line">${blocked ? "Dilindungi" : "-"}</span>`
                                    : `
                                      ${a.running ? `<button class="btn" type="button" data-act="kill" data-pkg="${escapeHtml(a.package)}" data-tier="${a.safety_tier}">Kill</button>` : ""}
                                      <button class="btn danger" type="button" data-act="force-stop" data-pkg="${escapeHtml(a.package)}" data-tier="${a.safety_tier}">Force-Stop</button>
                                      ${
                                        isSuperadmin
                                          ? a.enabled
                                            ? `<button class="btn danger" type="button" data-act="disable" data-pkg="${escapeHtml(a.package)}" data-tier="${a.safety_tier}">Disable</button>`
                                            : `<button class="btn primary" type="button" data-act="enable" data-pkg="${escapeHtml(a.package)}" data-tier="${a.safety_tier}">Enable</button>`
                                          : ""
                                      }
                                    `
                                }
                              </div>
                            </td>
                          </tr>
                        `;
                      })
                      .join("")
                  : `<tr><td colspan="4">Tidak ada aplikasi pada filter ini.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeFilter = btn.getAttribute("data-filter") || "all";
        renderAndroidAppsPage(container);
      });
    });

    const runSearch = () => {
      searchQuery = document.getElementById("appSearchInput")?.value.trim() || "";
      renderAndroidAppsPage(container);
    };
    document.getElementById("appSearchBtn")?.addEventListener("click", runSearch);
    document.getElementById("appSearchInput")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") runSearch();
    });

    document.getElementById("excludeRamInput")?.addEventListener("change", (ev) => {
      excludeList = ev.target.value;
    });

    document.getElementById("syncUadBtn")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        const res = await api.post("/api/android/apps/uad-sync");
        showToast(`UAD-ng tersinkronisasi (${res.synced_packages} paket)`);
        renderAndroidAppsPage(container);
      } catch (err) {
        showToast(err.message || "Gagal sinkronisasi UAD-ng");
        btn.disabled = false;
      }
    });

    document.getElementById("cleanRamBtn")?.addEventListener("click", async () => {
      const excl = (document.getElementById("excludeRamInput")?.value || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const ok = await confirmDialog({
        title: "Clean RAM Android (Mode Lembut)?",
        body: `Menjalankan am kill pada aplikasi background Tier 3 saja. Termux, Debian, foreground aktif, dan pengecualian (${excl.join(", ") || "tidak ada"}) tidak disentuh.`,
        confirmLabel: "Jalankan",
      });
      if (!ok) return;
      try {
        const res = await api.post("/api/android/apps/action", {
          action: "clean-ram-gentle",
          exclude: excl,
        });
        showToast(`Clean RAM selesai: ${(res.killed_gentle || []).length} app idle dihentikan`);
        renderAndroidAppsPage(container);
      } catch (err) {
        showToast(err.message || "Gagal membersihkan RAM");
      }
    });

    container.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.getAttribute("data-act");
        const pkg = btn.getAttribute("data-pkg");
        const tier = Number(btn.getAttribute("data-tier") || "3");
        const needsConfirm = tier === 2 || action === "disable";
        const ok = await confirmDialog({
          title: `${action} ${pkg}?`,
          body:
            action === "disable"
              ? `Paket ${pkg} (Tier ${tier}) akan dinonaktifkan secara persisten sampai di-enable kembali.`
              : `Jalankan '${action}' pada ${pkg} (Tier ${tier})?`,
          confirmLabel: action,
        });
        if (!ok) return;
        try {
          await api.post("/api/android/apps/action", {
            action,
            package: pkg,
            confirm: needsConfirm,
          });
          showToast(`Berhasil ${action} ${pkg}`);
          renderAndroidAppsPage(container);
        } catch (err) {
          showToast(err.message || `Gagal ${action} ${pkg}`);
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderAndroidAppsPage(container));
  }
}
