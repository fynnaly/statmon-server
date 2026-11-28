/**
 * App creation form (#/new-app) with live manifest preview, icon picker, and unregistered list.
 */

import { api } from "../api.js";
import { openConsole } from "../components/console-drawer.js";
import { renderForbiddenState } from "../components/state-view.js";
import { ALLOWED_ICONS, escapeHtml, hasPermission, showToast } from "../store.js";

export async function renderNewAppPage(container) {
  if (!hasPermission("apps:manage")) {
    container.innerHTML = `<div class="page">${renderForbiddenState("Hanya admin yang dapat membuat atau mendaftarkan app baru.")}</div>`;
    return;
  }

  let unregistered = [];
  try {
    unregistered = await api.get("/api/apps/unregistered");
  } catch (_) {}

  const iconChoices = ["", ...ALLOWED_ICONS];

  container.innerHTML = `
    <div class="page">
      <div class="pagehead">
        <div>
          <h1>Buat app</h1>
          <p>Satu folder, satu manifest. Panel membaca manifest dan mengirim sinyal ke sesi tmux.</p>
        </div>
        <div class="actions"><a class="btn" href="#/overview">Kembali</a></div>
      </div>

      ${
        unregistered.length
          ? `<div class="notice"><span>Folder belum terdaftar ditemukan: <b>${escapeHtml(unregistered.map((u) => u.folder).join(", "))}</b></span></div>`
          : ""
      }

      <div class="banner" id="appErr" role="alert" hidden><span class="ms" aria-hidden="true">error</span><span id="appErrMsg"></span></div>

      <div class="formgrid">
        <form id="newAppForm" novalidate>
          <div class="fcard">
            <h2>Identitas</h2>
            <div class="frow">
              <div class="field">
                <label for="aSlug">Slug <span class="req" aria-hidden="true">*</span></label>
                <input id="aSlug" placeholder="stok-app" spellcheck="false" required aria-required="true">
                <div class="help">Huruf kecil, angka, tanda hubung. Menjadi sesi tmux portal-&lt;slug&gt;.</div>
              </div>
              <div class="field">
                <label for="aName">Nama app <span class="req" aria-hidden="true">*</span></label>
                <input id="aName" placeholder="Stok App" required aria-required="true">
              </div>
            </div>
            <div class="field">
              <label for="aDesc">Deskripsi</label>
              <input id="aDesc" placeholder="Deskripsi singkat aplikasi">
            </div>
            <div class="field">
              <span class="flabel">Ikon app (opsional)</span>
              <div class="icongrid" id="iconGrid">
                ${iconChoices
                  .map(
                    (ic, i) => `
                    <label class="iconopt" title="${escapeHtml(ic || "Tanpa ikon (lingkaran status)")}">
                      <input type="radio" name="icon" value="${escapeHtml(ic)}" ${i === 0 ? "checked" : ""}>
                      ${ic ? `<span class="ms" aria-hidden="true">${escapeHtml(ic)}</span>` : `<span class="icon-none" aria-hidden="true"></span>`}
                    </label>
                  `
                  )
                  .join("")}
              </div>
            </div>
            <div class="field">
              <label for="aVersion">Versi <span class="req" aria-hidden="true">*</span></label>
              <input id="aVersion" value="0.1.0" required aria-required="true">
            </div>
          </div>

          <div class="fcard">
            <h2>Runtime</h2>
            <div class="frow">
              <div class="field">
                <label for="aRuntime">Tipe runtime</label>
                <select id="aRuntime">
                  <option value="node">Node.js</option>
                  <option value="python">Python</option>
                  <option value="bash">Bash</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <div class="field">
                <label for="aEntry">Entry <span class="req" aria-hidden="true">*</span></label>
                <input id="aEntry" value="index.js" spellcheck="false" required aria-required="true">
              </div>
            </div>
            <div class="frow">
              <div class="field">
                <label for="aPort">Port <span class="req" aria-hidden="true">*</span></label>
                <input id="aPort" type="number" min="1024" max="65535" value="3003" required aria-required="true">
              </div>
              <div class="field">
                <label for="aPreview">URL preview</label>
                <input id="aPreview" value="http://127.0.0.1:3003" spellcheck="false">
              </div>
            </div>
          </div>

          <div class="actions" style="margin-top:16px">
            <a class="btn" href="#/overview">Batal</a>
            <button class="btn primary" type="submit" id="saveAppBtn"><span class="ms" aria-hidden="true">add_box</span>Buat app</button>
          </div>
        </form>

        <aside class="side">
          <div class="fcard">
            <h2>Yang akan dibuat</h2>
            <div class="kv">
              <span>Folder</span><code id="sumFolder">/root/apps/...</code>
              <span>Tmux</span><code id="sumTmux">portal-...</code>
              <span>Port</span><code id="sumPort">3003</code>
            </div>
          </div>
          <div class="fcard">
            <h2>Pratinjau manifest.json</h2>
            <pre id="manifestPre">{}</pre>
          </div>
        </aside>
      </div>
    </div>
  `;

  const buildManifest = () => {
    const slug = document.getElementById("aSlug").value.trim() || "stok-app";
    const port = Number(document.getElementById("aPort").value) || 3003;
    const iconVal = container.querySelector('input[name="icon"]:checked')?.value || "";
    const previewUrl = document.getElementById("aPreview").value.trim();

    return {
      schema: 1,
      slug,
      name: document.getElementById("aName").value.trim() || slug,
      description: document.getElementById("aDesc").value.trim(),
      author: "",
      version: document.getElementById("aVersion").value.trim() || "0.1.0",
      runtime: {
        type: document.getElementById("aRuntime").value,
        entry: document.getElementById("aEntry").value.trim() || "index.js",
        cwd: ".",
        env: { PORT: String(port) },
      },
      port,
      preview: previewUrl ? { url: previewUrl, healthcheck: "/" } : null,
      logs: { dir: "logs", pattern: "*.log" },
      depends_on: [],
      tags: [],
      icon: iconVal || null,
    };
  };

  const refreshPreview = () => {
    const m = buildManifest();
    document.getElementById("sumFolder").textContent = `/root/apps/${m.slug}`;
    document.getElementById("sumTmux").textContent = `portal-${m.slug}`;
    document.getElementById("sumPort").textContent = String(m.port);
    document.getElementById("manifestPre").textContent = JSON.stringify(m, null, 2);
  };

  container.querySelectorAll("input, select").forEach((el) => el.addEventListener("input", refreshPreview));
  refreshPreview();

  const errBox = document.getElementById("appErr");
  const errMsg = document.getElementById("appErrMsg");
  document.getElementById("newAppForm")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    errBox.hidden = true;
    const manifest = buildManifest();
    const btn = document.getElementById("saveAppBtn");
    btn.disabled = true;
    try {
      const created = await api.post("/api/apps", manifest);
      showToast(`App '${created.slug}' berhasil dibuat`);
      if (created.status === "running") openConsole(created.slug);
      location.hash = "#/overview";
    } catch (err) {
      errMsg.textContent = err.message || "Gagal membuat app.";
      errBox.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
}
