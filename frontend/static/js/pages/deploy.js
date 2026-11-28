/**
 * Deployment, rollback history, preview proxy URL, and Tailscale status page (#/deploy).
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml, hasPermission, showToast } from "../store.js";

export async function renderDeployPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat riwayat deploy...")}</div>`;

  try {
    const [apps, history, ts] = await Promise.all([
      api.get("/api/apps"),
      api.get("/api/deployments?limit=30"),
      api.get("/api/system/tailscale").catch(() => ({ connected: false })),
    ]);

    const canDeploy = hasPermission("deploy:run");
    const defaultSlug = apps[0]?.slug || "";

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Deploy</h1>
            <p>Tarik perubahan git, restart sesi tmux, dan rollback otomatis jika gagal.</p>
          </div>
        </div>

        <div class="deploygrid">
          <div>
            ${
              canDeploy && apps.length
                ? `
                <form class="fcard" id="deployForm">
                  <h2>Deploy app</h2>
                  <div class="frow">
                    <div class="field">
                      <label for="dApp">App</label>
                      <select id="dApp">${apps.map((a) => `<option value="${escapeHtml(a.slug)}">${escapeHtml(a.name || a.slug)}</option>`).join("")}</select>
                    </div>
                    <div class="field">
                      <label for="dBranch">Branch (opsional)</label>
                      <input id="dBranch" placeholder="main" spellcheck="false">
                    </div>
                  </div>
                  <button class="btn primary" type="submit" id="deployRunBtn"><span class="ms" aria-hidden="true">cloud_upload</span>Deploy sekarang</button>
                  <div class="notice" id="deployMsg" hidden style="margin-top:12px"></div>
                </form>
              `
                : ""
            }

            <section class="fcard" aria-labelledby="depHistTitle">
              <h2 id="depHistTitle">Riwayat deploy (${history.length})</h2>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>App</th><th>Aksi</th><th>Commit</th><th>Status</th><th>Waktu</th><th class="ta-r">Rollback</th></tr></thead>
                  <tbody>
                    ${
                      history.length
                        ? history
                            .map(
                              (h) => `
                              <tr>
                                <td data-label="App" class="mono">${escapeHtml(h.app_id)}</td>
                                <td data-label="Aksi">${escapeHtml(h.action)}</td>
                                <td data-label="Commit" class="mono">${escapeHtml(h.ref || "-")}</td>
                                <td data-label="Status"><span class="role-tag ${h.status === "success" ? "ok" : "stop"}">${escapeHtml(h.status)}</span></td>
                                <td data-label="Waktu">${escapeHtml(h.started_at)}</td>
                                <td class="ta-r">
                                  ${
                                    canDeploy && h.ref && h.status === "success"
                                      ? `<button class="btn" type="button" data-rb-slug="${escapeHtml(h.app_id)}" data-rb-ref="${escapeHtml(h.ref)}">Rollback</button>`
                                      : "-"
                                  }
                                </td>
                              </tr>
                            `
                            )
                            .join("")
                        : `<tr><td colspan="6">Belum ada riwayat deploy.</td></tr>`
                    }
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <aside class="side">
            <section class="fcard">
              <h2>Jaringan Tailscale</h2>
              <div class="statecell" style="margin-bottom:10px">
                <span class="dot ${ts.connected ? "" : "off"}" aria-hidden="true"></span>
                <b>${ts.connected ? "Tersambung" : "Tidak aktif"}</b>
                <span class="count">${ts.peers || 0} peer</span>
              </div>
              <div class="kv">
                <span>Tailnet</span><code>${escapeHtml(ts.hostname || "-")}</code>
                <span>Serve</span><code>${escapeHtml(ts.serve_url || "https://<tailnet>:8444")}</code>
                <span>Lokal</span><code>127.0.0.1:8080</code>
              </div>
              ${
                ts.serve_url
                  ? `<div class="actions" style="margin-top:12px"><button class="btn" type="button" id="copyTsBtn"><span class="ms" aria-hidden="true">content_copy</span>Salin URL</button></div>`
                  : ""
              }
            </section>

            ${
              defaultSlug
                ? `
                <section class="fcard">
                  <h2>Preview Proxy</h2>
                  <div class="field">
                    <label for="previewAppSel">App</label>
                    <select id="previewAppSel">${apps.map((a) => `<option value="${escapeHtml(a.slug)}">${escapeHtml(a.slug)}</option>`).join("")}</select>
                  </div>
                  <div class="actions">
                    <a class="btn" id="openPreviewLink" href="/p/${encodeURIComponent(defaultSlug)}/" target="_blank" rel="noopener">Buka Preview</a>
                  </div>
                </section>
              `
                : ""
            }
          </aside>
        </div>
      </div>
    `;

    document.getElementById("copyTsBtn")?.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(ts.serve_url);
      showToast("URL Tailscale disalin");
    });

    document.getElementById("previewAppSel")?.addEventListener("change", (ev) => {
      const link = document.getElementById("openPreviewLink");
      if (link) link.href = `/p/${encodeURIComponent(ev.target.value)}/`;
    });

    document.getElementById("deployForm")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const slug = document.getElementById("dApp").value;
      const branch = document.getElementById("dBranch").value.trim() || null;
      const btn = document.getElementById("deployRunBtn");
      const msgEl = document.getElementById("deployMsg");
      btn.disabled = true;
      msgEl.hidden = true;
      try {
        const res = await api.post(`/api/apps/${encodeURIComponent(slug)}/deploy`, { branch, strategy: "rolling" });
        showToast(`Deploy ${slug} sukses (${res.ref || "-"})`);
        renderDeployPage(container);
      } catch (err) {
        msgEl.className = "notice crit";
        msgEl.textContent = err.message;
        msgEl.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });

    container.querySelectorAll("[data-rb-slug]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const slug = btn.getAttribute("data-rb-slug");
        const ref = btn.getAttribute("data-rb-ref");
        btn.disabled = true;
        try {
          await api.post(`/api/apps/${encodeURIComponent(slug)}/rollback`, { ref });
          showToast(`Rollback ${slug} ke ${ref} selesai`);
          renderDeployPage(container);
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderDeployPage(container));
  }
}
