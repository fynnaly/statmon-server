/**
 * Debian & Termux File Manager (#/files) with Z1-Z6 zones, Editable/Read-Only split & RBAC.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, showToast } from "../store.js";

let currentPath = "/srv/agy-workspaces";
let openedFile = null;

function parentPath(p) {
  if (!p || p === "/") return "/";
  const trimmed = p.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  return idx <= 0 ? "/" : trimmed.slice(0, idx);
}

export async function renderFilesPage(container, query) {
  if (query?.get("path")) {
    currentPath = query.get("path");
  }
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat File Manager RBAC...")}</div>`;

  try {
    const zonesRes = await api.get("/api/fs/zones");
    const zones = zonesRes.zones || [];

    let listRes = null;
    let listError = null;
    try {
      listRes = await api.get(`/api/fs/list?path=${encodeURIComponent(currentPath)}`);
    } catch (e) {
      listError = e.message || "Akses direktori ditolak";
    }

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>File Manager RBAC</h1>
            <p>Role aktif: <b>${escapeHtml(zonesRes.role || "-")}</b>${zonesRes.allowed_dir ? ` · Jail: <span class="mono">${escapeHtml(zonesRes.allowed_dir)}</span>` : ""} · Pemisahan zona Editable vs Read-Only ditegakkan di backend Rust.</p>
          </div>
        </div>

        <div class="toolbar">
          <div class="chip-row">
            ${zones
              .filter((z) => z.exists && z.permissions?.read)
              .map(
                (z) =>
                  `<button class="chip" type="button" data-jump="${escapeHtml(z.path)}" aria-pressed="${currentPath === z.path}">${escapeHtml(z.zone)} · ${escapeHtml(z.path)} (${z.permissions.write ? "RW" : "RO"})</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="panel" style="margin-bottom:16px">
          <div class="toolbar" style="margin:0">
            <button class="btn" type="button" id="fsUpBtn"><span class="ms" aria-hidden="true">arrow_upward</span>Naik</button>
            <label class="search" for="fsPathInput" style="flex:1">
              <span class="ms" aria-hidden="true">folder_open</span>
              <input id="fsPathInput" value="${escapeHtml(currentPath)}" autocomplete="off" spellcheck="false">
            </label>
            <button class="btn" type="button" id="fsGoBtn">Buka</button>
            ${
              listRes?.can_write_here
                ? `<button class="btn primary" type="button" id="fsNewFileBtn">File Baru</button>
                   <button class="btn" type="button" id="fsMkdirBtn">Folder Baru</button>`
                : ""
            }
          </div>
          ${
            listRes
              ? `<div class="sub-line" style="margin-top:8px">Zona: <b>${escapeHtml(listRes.zone)} (${escapeHtml(listRes.zone_label)})</b> · Mode: <b>${listRes.can_write_here ? "Editable (Read/Write)" : "Read-Only"}</b></div>`
              : `<div class="banner" style="margin-top:8px"><span class="ms" aria-hidden="true">block</span><span>${escapeHtml(listError || "Tidak dapat membuka path")}</span></div>`
          }
        </div>

        ${
          listRes
            ? `<div class="table-wrap">
                <table>
                  <thead><tr><th>Nama</th><th>Tipe</th><th>Mode</th><th>Ukuran</th><th>Zona / Izin</th><th class="ta-r">Aksi</th></tr></thead>
                  <tbody>
                    ${
                      listRes.entries.length
                        ? listRes.entries
                            .map(
                              (e) => `
                              <tr>
                                <td data-label="Nama" data-stack="1" class="mono">${escapeHtml(e.name)}</td>
                                <td data-label="Tipe">${escapeHtml(e.kind)}</td>
                                <td data-label="Mode" class="mono">${escapeHtml(e.mode || "-")}</td>
                                <td data-label="Ukuran" class="mono">${e.size_bytes} B</td>
                                <td data-label="Zona">
                                  ${
                                    e.blocked_secret
                                      ? `<span class="role-tag stop">Rahasia (Diblokir)</span>`
                                      : `<span class="role-tag ${e.editable ? "ok" : ""}">${escapeHtml(e.zone)} · ${e.editable ? "Editable" : "RO"}</span>`
                                  }
                                </td>
                                <td class="ta-r">
                                  <div class="cellact">
                                    ${
                                      e.blocked_secret
                                        ? `<span class="sub-line">Diblokir</span>`
                                        : e.kind === "dir"
                                        ? `<button class="btn" type="button" data-open-dir="${escapeHtml(e.path)}">Buka</button>`
                                        : `<button class="btn" type="button" data-read-file="${escapeHtml(e.path)}">${e.editable ? "Baca / Edit" : "Baca"}</button>`
                                    }
                                    ${
                                      !e.blocked_secret && e.editable
                                        ? `<button class="btn danger" type="button" data-del-path="${escapeHtml(e.path)}">Hapus</button>`
                                        : ""
                                    }
                                  </div>
                                </td>
                              </tr>
                            `
                            )
                            .join("")
                        : `<tr><td colspan="6">Direktori kosong.</td></tr>`
                    }
                  </tbody>
                </table>
              </div>`
            : ""
        }

        ${
          openedFile
            ? `<section class="panel" style="margin-top:20px" id="editorPanel">
                <div class="pagehead" style="margin-bottom:8px">
                  <div>
                    <h2 class="mono">${escapeHtml(openedFile.path)}</h2>
                    <p>Zona ${escapeHtml(openedFile.zone)} · ${openedFile.editable ? "Bisa diedit" : "Hanya baca (Read-Only)"}</p>
                  </div>
                  <div class="actions">
                    ${openedFile.editable ? `<button class="btn primary" type="button" id="fsSaveBtn">Simpan</button>` : ""}
                    <button class="btn quiet" type="button" id="fsCloseEditorBtn">Tutup</button>
                  </div>
                </div>
                <textarea id="fsEditorArea" rows="16" style="width:100%;font-family:monospace;padding:12px;border-radius:8px;background:var(--surf-2);color:var(--text);border:1px solid var(--line-2)" ${openedFile.editable ? "" : "readonly"}>${escapeHtml(openedFile.content)}</textarea>
              </section>`
            : ""
        }
      </div>
    `;

    container.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentPath = btn.getAttribute("data-jump");
        openedFile = null;
        renderFilesPage(container);
      });
    });

    document.getElementById("fsUpBtn")?.addEventListener("click", () => {
      currentPath = parentPath(currentPath);
      openedFile = null;
      renderFilesPage(container);
    });

    const goPath = () => {
      const val = document.getElementById("fsPathInput")?.value.trim();
      if (val) {
        currentPath = val;
        openedFile = null;
        renderFilesPage(container);
      }
    };
    document.getElementById("fsGoBtn")?.addEventListener("click", goPath);
    document.getElementById("fsPathInput")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") goPath();
    });

    container.querySelectorAll("[data-open-dir]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentPath = btn.getAttribute("data-open-dir");
        openedFile = null;
        renderFilesPage(container);
      });
    });

    container.querySelectorAll("[data-read-file]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const p = btn.getAttribute("data-read-file");
        try {
          openedFile = await api.get(`/api/fs/read?path=${encodeURIComponent(p)}`);
          renderFilesPage(container);
        } catch (err) {
          showToast(err.message || "Gagal membaca file");
        }
      });
    });

    document.getElementById("fsNewFileBtn")?.addEventListener("click", () => {
      const fname = prompt("Nama file baru di " + currentPath + ":");
      if (!fname || fname.includes("/") || fname.includes("..")) return;
      openedFile = {
        path: `${currentPath.replace(/\/+$/, "")}/${fname}`,
        zone: listRes?.zone || "Z1",
        editable: true,
        content: "",
      };
      renderFilesPage(container);
    });

    document.getElementById("fsMkdirBtn")?.addEventListener("click", async () => {
      const dname = prompt("Nama folder baru di " + currentPath + ":");
      if (!dname || dname.includes("/") || dname.includes("..")) return;
      try {
        await api.post("/api/fs/mkdir", { path: `${currentPath.replace(/\/+$/, "")}/${dname}` });
        showToast(`Folder '${dname}' dibuat`);
        renderFilesPage(container);
      } catch (err) {
        showToast(err.message || "Gagal membuat folder");
      }
    });

    document.getElementById("fsSaveBtn")?.addEventListener("click", async () => {
      if (!openedFile) return;
      const content = document.getElementById("fsEditorArea")?.value ?? "";
      try {
        const data = await api.put("/api/fs/write", {
          path: openedFile.path,
          content,
          backup: false,
        });
        showToast(`Disimpan (${data.bytes_written} byte)`);
        openedFile.content = content;
        renderFilesPage(container);
      } catch (err) {
        showToast(err.message || "Gagal menyimpan file");
      }
    });

    document.getElementById("fsCloseEditorBtn")?.addEventListener("click", () => {
      openedFile = null;
      renderFilesPage(container);
    });

    container.querySelectorAll("[data-del-path]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const p = btn.getAttribute("data-del-path");
        const ok = await confirmDialog({
          title: "Hapus target?",
          body: `Target '${p}' akan dihapus permanen (folder hanya bisa dihapus jika kosong).`,
          confirmLabel: "Hapus",
        });
        if (!ok) return;
        try {
          await api.del(`/api/fs/delete?path=${encodeURIComponent(p)}`);
          showToast("Berhasil dihapus");
          if (openedFile?.path === p) openedFile = null;
          renderFilesPage(container);
        } catch (err) {
          showToast(err.message || "Gagal menghapus");
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderFilesPage(container));
  }
}
