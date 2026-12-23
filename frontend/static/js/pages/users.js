/**
 * Users & 4-Role RBAC Management (#/users & #/new) wired to Statmon Rust v0.2.0.
 */

import { api } from "../api.js";
import { renderErrorState, renderForbiddenState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, hasPermission, showToast, state } from "../store.js";

function fmtTs(ts) {
  if (!ts) return "-";
  return new Date(ts * 1000).toLocaleString("id-ID");
}

export async function renderUsersPage(container) {
  if (!hasPermission("users:manage")) {
    container.innerHTML = `<div class="page">${renderForbiddenState("Hanya superadmin yang dapat mengelola pengguna.")}</div>`;
    return;
  }

  container.innerHTML = `<div class="page">${renderLoadingState("Memuat daftar pengguna...")}</div>`;

  try {
    const res = await api.get("/api/users");
    const users = res.users || [];

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Pengguna & RBAC (${users.length})</h1>
            <p>Role non-root (viewer, developer, operator) ditegakkan di backend Rust beserta path jail direktori.</p>
          </div>
          <div class="actions"><a class="btn primary" href="#/new"><span class="ms" aria-hidden="true">person_add</span>Tambah pengguna</a></div>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Username</th><th>Role</th><th>Allowed Dir (Jail)</th><th>Status</th><th>Dibuat</th><th class="ta-r">Aksi</th></tr></thead>
            <tbody>
              ${users
                .map(
                  (u) => `
                  <tr>
                    <td data-label="Username" class="mono">${escapeHtml(u.username)}</td>
                    <td data-label="Role"><span class="role-tag ${u.role === "superadmin" ? "admin" : ""}">${escapeHtml(u.role)}</span></td>
                    <td data-label="Jail" class="mono">${escapeHtml(u.allowed_dir || "-")}</td>
                    <td data-label="Status"><span class="role-tag ${u.is_active ? "ok" : "stop"}">${u.is_active ? "Aktif" : "Nonaktif"}</span></td>
                    <td data-label="Dibuat" class="mono">${escapeHtml(fmtTs(u.created_at))}</td>
                    <td class="ta-r">
                      <div class="cellact">
                        ${
                          u.id !== state.user?.id
                            ? u.is_active
                              ? `<button class="btn danger" type="button" data-toggle="${u.id}" data-act="deactivate" data-uname="${escapeHtml(u.username)}">Nonaktifkan</button>`
                              : `<button class="btn primary" type="button" data-toggle="${u.id}" data-act="activate" data-uname="${escapeHtml(u.username)}">Aktifkan</button>`
                            : `<span class="sub-line">Akun aktif</span>`
                        }
                      </div>
                    </td>
                  </tr>
                `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-toggle]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-toggle");
        const act = btn.getAttribute("data-act");
        const uname = btn.getAttribute("data-uname");
        const ok = await confirmDialog({
          title: `${act === "deactivate" ? "Nonaktifkan" : "Aktifkan"} ${uname}?`,
          body: act === "deactivate" ? "Semua sesi aktif akun ini akan langsung dicabut." : "Akun akan dapat masuk kembali.",
          confirmLabel: "Lanjutkan",
        });
        if (!ok) return;
        try {
          await api.post(`/api/users/${id}/${act}`);
          showToast(`Status ${uname} diperbarui`);
          renderUsersPage(container);
        } catch (err) {
          showToast(err.message || "Gagal memperbarui status user");
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderUsersPage(container));
  }
}

export function renderNewUserPage(container) {
  if (!hasPermission("users:manage")) {
    container.innerHTML = `<div class="page">${renderForbiddenState("Hanya superadmin yang dapat membuat akun baru.")}</div>`;
    return;
  }

  container.innerHTML = `
    <div class="page">
      <div class="pagehead">
        <div>
          <h1>Buat Pengguna Baru</h1>
          <p>Tentukan role RBAC dan direktori jail opsional untuk role developer.</p>
        </div>
        <div class="actions"><a class="btn" href="#/users">Kembali</a></div>
      </div>

      <form class="panel" id="createUserForm" style="max-width:520px">
        <div class="banner" id="newUserErr" role="alert" hidden>
          <span class="ms" aria-hidden="true">error</span>
          <span id="newUserErrMsg"></span>
        </div>
        <div class="field">
          <label for="nuUser">Username</label>
          <input id="nuUser" required placeholder="mis. dev_andi" autocomplete="off">
        </div>
        <div class="field">
          <label for="nuPass">Password (minimal 8 karakter)</label>
          <input id="nuPass" type="password" required placeholder="minimal 8 karakter" autocomplete="new-password">
        </div>
        <div class="field">
          <label for="nuRole">Role RBAC</label>
          <select id="nuRole" class="btn" style="width:100%">
            <option value="viewer">viewer (Read-Only Z1/Z2 + metrik non-PII)</option>
            <option value="developer">developer (Read/Write Z1 atau folder jail)</option>
            <option value="operator">operator (PM2 + Kill/Force-Stop Android Tier 3)</option>
            <option value="superadmin">superadmin (Kontrol penuh, tetap patuh Tier 0-1)</option>
          </select>
        </div>
        <div class="field">
          <label for="nuDir">Allowed Dir / Path Jail (opsional, khusus developer)</label>
          <input id="nuDir" placeholder="mis. /srv/agy-workspaces/default" autocomplete="off">
        </div>
        <button class="btn primary" type="submit" id="nuSubmitBtn">Buat Akun</button>
      </form>
    </div>
  `;

  document.getElementById("createUserForm")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const errBox = document.getElementById("newUserErr");
    const errMsg = document.getElementById("newUserErrMsg");
    errBox.hidden = true;
    const payload = {
      username: document.getElementById("nuUser").value.trim(),
      password: document.getElementById("nuPass").value,
      role: document.getElementById("nuRole").value,
      allowed_dir: document.getElementById("nuDir").value.trim() || null,
    };
    try {
      await api.post("/api/users", payload);
      showToast(`Pengguna '${payload.username}' berhasil dibuat`);
      location.hash = "#/users";
    } catch (err) {
      errMsg.textContent = err.message || "Gagal membuat pengguna.";
      errBox.hidden = false;
    }
  });
}
