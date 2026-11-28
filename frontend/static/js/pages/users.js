/**
 * Users management (#/users) and Create User (#/new) pages.
 */

import { api } from "../api.js";
import { renderErrorState, renderForbiddenState, renderLoadingState } from "../components/state-view.js";
import { confirmDialog, escapeHtml, hasPermission, showToast, state } from "../store.js";

let roleFilter = "";
let queryFilter = "";

export async function renderUsersPage(container) {
  if (!hasPermission("users:manage")) {
    container.innerHTML = `<div class="page">${renderForbiddenState("Hanya admin yang dapat mengelola akun pengguna.")}</div>`;
    return;
  }

  container.innerHTML = `<div class="page">${renderLoadingState("Memuat daftar pengguna...")}</div>`;

  try {
    const params = new URLSearchParams();
    if (roleFilter) params.set("role", roleFilter);
    if (queryFilter) params.set("q", queryFilter);
    const [users, sessions] = await Promise.all([
      api.get(`/api/users?${params.toString()}`),
      api.get("/api/users/me/sessions"),
    ]);

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Pengguna</h1>
            <p>${users.length} akun terdaftar. Role ditegakkan di server.</p>
          </div>
          <div class="actions"><a class="btn primary" href="#/new"><span class="ms" aria-hidden="true">person_add</span>Tambah pengguna</a></div>
        </div>

        <div class="toolbar">
          ${[
            ["", "Semua"],
            ["admin", "Admin"],
            ["operator", "Operator"],
            ["viewer", "Viewer"],
          ]
            .map(([r, lbl]) => `<button class="chip" type="button" data-role="${r}" aria-pressed="${roleFilter === r}">${lbl}</button>`)
            .join("")}
          <label class="search" for="userSearchInput">
            <span class="ms" aria-hidden="true">search</span>
            <input id="userSearchInput" value="${escapeHtml(queryFilter)}" placeholder="Cari username, nama, email" autocomplete="off">
          </label>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Pengguna</th><th>Role</th><th>Status</th><th class="ta-r">Aksi</th></tr></thead>
            <tbody>
              ${users
                .map(
                  (u) => `
                  <tr>
                    <td data-label="Pengguna">
                      <div class="nm">${escapeHtml(u.name)} <span class="em mono">(@${escapeHtml(u.username)})</span></div>
                      <div class="em">${escapeHtml(u.email || "-")}</div>
                    </td>
                    <td data-label="Role"><span class="role-tag ${u.role === "admin" ? "admin" : ""}">${escapeHtml(u.role)}</span></td>
                    <td data-label="Status"><span class="role-tag ${u.is_active ? "ok" : "stop"}">${u.is_active ? "Aktif" : "Nonaktif"}</span></td>
                    <td class="ta-r">
                      <div class="cellact">
                        <button class="btn" type="button" data-reset="${u.id}" data-uname="${escapeHtml(u.username)}">Reset password</button>
                        ${
                          u.id !== state.user?.id
                            ? u.is_active
                              ? `<button class="btn danger" type="button" data-deact="${u.id}" data-uname="${escapeHtml(u.username)}">Nonaktifkan</button>`
                              : `<button class="btn" type="button" data-act="${u.id}">Aktifkan</button>`
                            : ""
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

        <section class="panel" style="margin-top:24px" aria-labelledby="sessTitle">
          <h2 id="sessTitle">Sesi aktif Anda (${sessions.length})</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID Sesi</th><th>IP</th><th>Dibuat</th><th class="ta-r">Aksi</th></tr></thead>
              <tbody>
                ${sessions
                  .map(
                    (s) => `
                    <tr>
                      <td data-label="ID Sesi" class="mono">${escapeHtml(s.id.slice(0, 8))} ${s.is_current ? "(saat ini)" : ""}</td>
                      <td data-label="IP">${escapeHtml(s.ip || "-")}</td>
                      <td data-label="Dibuat">${escapeHtml(s.created_at)}</td>
                      <td class="ta-r">
                        <button class="btn danger" type="button" data-revoke-sid="${escapeHtml(s.id)}">Cabut</button>
                      </td>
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

    container.querySelectorAll("[data-role]").forEach((btn) => {
      btn.addEventListener("click", () => {
        roleFilter = btn.getAttribute("data-role");
        renderUsersPage(container);
      });
    });

    let qTimer = null;
    document.getElementById("userSearchInput")?.addEventListener("input", (ev) => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => {
        queryFilter = ev.target.value.trim();
        renderUsersPage(container);
      }, 300);
    });

    container.querySelectorAll("[data-reset]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await api.post(`/api/users/${btn.getAttribute("data-reset")}/reset-password`);
        await confirmDialog({
          title: `Password sementara untuk ${btn.getAttribute("data-uname")}`,
          body: `Salin password ini sekarang (hanya tampil sekali): ${res.temporary_password}`,
          confirmLabel: "Sudah disalin",
          danger: false,
        });
      });
    });

    container.querySelectorAll("[data-deact]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uname = btn.getAttribute("data-uname");
        const ok = await confirmDialog({
          title: `Nonaktifkan ${uname}?`,
          body: `Akun ${uname} akan dinonaktifkan dan seluruh sesi aktifnya dicabut.`,
          confirmLabel: "Nonaktifkan",
        });
        if (!ok) return;
        await api.post(`/api/users/${btn.getAttribute("data-deact")}/deactivate`);
        showToast(`Akun ${uname} dinonaktifkan`);
        renderUsersPage(container);
      });
    });

    container.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api.post(`/api/users/${btn.getAttribute("data-act")}/activate`);
        showToast("Akun diaktifkan kembali");
        renderUsersPage(container);
      });
    });

    container.querySelectorAll("[data-revoke-sid]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api.del(`/api/users/me/sessions/${encodeURIComponent(btn.getAttribute("data-revoke-sid"))}`);
        showToast("Sesi dicabut");
        renderUsersPage(container);
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderUsersPage(container));
  }
}

export function renderNewUserPage(container) {
  if (!hasPermission("users:manage")) {
    container.innerHTML = `<div class="page">${renderForbiddenState("Hanya admin yang dapat menambah pengguna.")}</div>`;
    return;
  }

  container.innerHTML = `
    <div class="page">
      <div class="pagehead">
        <div><h1>Buat pengguna</h1><p>Akun baru langsung aktif. Tidak ada pendaftaran mandiri publik.</p></div>
        <div class="actions"><a class="btn" href="#/users">Batal</a></div>
      </div>

      <div class="banner" id="nuErr" role="alert" hidden><span class="ms" aria-hidden="true">error</span><span id="nuErrMsg"></span></div>

      <form class="fcard" id="newUserForm" style="max-width:640px" novalidate>
        <div class="frow">
          <div class="field">
            <label for="nuName">Nama lengkap <span class="req" aria-hidden="true">*</span></label>
            <input id="nuName" required aria-required="true">
          </div>
          <div class="field">
            <label for="nuUser">Username <span class="req" aria-hidden="true">*</span></label>
            <input id="nuUser" spellcheck="false" required aria-required="true">
          </div>
        </div>
        <div class="frow">
          <div class="field">
            <label for="nuEmail">Email</label>
            <input id="nuEmail" type="email">
          </div>
          <div class="field">
            <label for="nuRole">Role</label>
            <select id="nuRole">
              <option value="operator" selected>Operator</option>
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="nuPass">Password awal <span class="req" aria-hidden="true">*</span></label>
          <input id="nuPass" type="text" class="mono" placeholder="minimal 8 karakter" required aria-required="true">
        </div>
        <button class="btn primary" type="submit" id="nuSubmit"><span class="ms" aria-hidden="true">save</span>Simpan pengguna</button>
      </form>
    </div>
  `;

  document.getElementById("newUserForm")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const errBox = document.getElementById("nuErr");
    const errMsg = document.getElementById("nuErrMsg");
    errBox.hidden = true;
    const btn = document.getElementById("nuSubmit");
    btn.disabled = true;
    try {
      await api.post("/api/users", {
        name: document.getElementById("nuName").value.trim(),
        username: document.getElementById("nuUser").value.trim(),
        email: document.getElementById("nuEmail").value.trim() || null,
        role: document.getElementById("nuRole").value,
        password: document.getElementById("nuPass").value,
        must_change_password: true,
      });
      showToast("Pengguna baru dibuat");
      location.hash = "#/users";
    } catch (err) {
      errMsg.textContent = err.message;
      errBox.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
}
