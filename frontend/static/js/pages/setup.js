/**
 * Initial setup wizard page (#/setup) for creating the first admin account.
 */

import { api } from "../api.js";
import { getTheme, setAuth, showToast, toggleTheme } from "../store.js";

export function renderSetupPage(root) {
  const iconName = getTheme() === "dark" ? "light_mode" : "dark_mode";
  root.innerHTML = `
    <div class="login-tools">
      <button class="btn iconbtn" type="button" data-theme-toggle aria-label="Ganti tema">
        <span class="ms" aria-hidden="true">${iconName}</span>
      </button>
    </div>
    <div class="login-wrap">
      <div class="login-brand">
        <span class="wordmark">portal</span>
        <h1>Bootstrap Admin Pertama</h1>
        <p class="lead">Instalasi baru terdeteksi. Buat akun administrator pertama sebelum panel dapat digunakan.</p>
        <dl class="host-readout">
          <dt>Panel</dt><dd>127.0.0.1:8080</dd>
          <dt>Akses</dt><dd>Tailscale port 8444</dd>
          <dt>Keamanan</dt><dd>Endpoint setup terkunci permanen setelah admin dibuat</dd>
        </dl>
      </div>
      <div class="login-card">
        <h2 style="font-size:1.125rem;margin-bottom:4px">Buat Akun Admin</h2>
        <p class="sub-line" style="margin-bottom:16px">Akun ini memiliki izin penuh termasuk kelola pengguna dan app.</p>
        <div class="banner" id="setupErr" role="alert" hidden>
          <span class="ms" aria-hidden="true">error</span>
          <span id="setupErrMsg"></span>
        </div>
        <form id="setupForm" novalidate>
          <div class="field">
            <label for="suName">Nama lengkap <span class="req" aria-hidden="true">*</span></label>
            <input id="suName" name="name" placeholder="Nama admin" required aria-required="true">
          </div>
          <div class="field">
            <label for="suUser">Username <span class="req" aria-hidden="true">*</span></label>
            <input id="suUser" name="username" placeholder="admin" autocomplete="username" spellcheck="false" required aria-required="true">
          </div>
          <div class="field">
            <label for="suEmail">Email (opsional)</label>
            <input id="suEmail" name="email" type="email" placeholder="admin@example.com" autocomplete="email">
          </div>
          <div class="field">
            <label for="suPass">Password <span class="req" aria-hidden="true">*</span></label>
            <input id="suPass" name="password" type="password" placeholder="minimal 8 karakter" autocomplete="new-password" required aria-required="true">
          </div>
          <button class="btn primary wide" type="submit" id="setupBtn">
            <span class="ms" aria-hidden="true">save</span>Selesaikan Setup
          </button>
        </form>
      </div>
    </div>
  `;

  root.querySelector("[data-theme-toggle]")?.addEventListener("click", toggleTheme);

  const form = document.getElementById("setupForm");
  const errBox = document.getElementById("setupErr");
  const errMsg = document.getElementById("setupErrMsg");
  const btn = document.getElementById("setupBtn");

  form?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    errBox.hidden = true;
    const payload = {
      name: document.getElementById("suName").value.trim(),
      username: document.getElementById("suUser").value.trim(),
      email: document.getElementById("suEmail").value.trim() || null,
      password: document.getElementById("suPass").value,
    };

    if (!payload.name || !payload.username || payload.password.length < 8) {
      errMsg.textContent = "Lengkapi nama, username, dan password minimal 8 karakter.";
      errBox.hidden = false;
      return;
    }

    btn.disabled = true;
    try {
      const auth = await api.post("/api/setup", payload, { skipAuthRedirect: true });
      setAuth(auth);
      showToast("Admin pertama berhasil dibuat");
      location.hash = "#/overview";
    } catch (err) {
      errMsg.textContent = err.message || "Gagal menyelesaikan setup.";
      errBox.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
}
