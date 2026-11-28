/**
 * Login page (#/login) with rate-limit notice and instant theme switch.
 */

import { api } from "../api.js";
import { getTheme, setAuth, showToast, toggleTheme } from "../store.js";

export function renderLoginPage(root) {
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
        <h1>Konsol server Android/Termux</h1>
        <p class="lead">Pantau proses, baca log, buka konsol PTY asli, dan deploy ulang dari satu antarmuka.</p>
        <dl class="host-readout">
          <dt>Panel</dt><dd>127.0.0.1:8080</dd>
          <dt>Akses</dt><dd>tailscale serve port 8444</dd>
          <dt>Sesi</dt><dd>Cookie HTTP-only (30 hari)</dd>
        </dl>
      </div>
      <div class="login-card">
        <h2 style="font-size:1.125rem;margin-bottom:4px">Masuk ke panel</h2>
        <p class="sub-line" style="margin-bottom:16px">Akun dibuat oleh admin lewat menu Pengguna.</p>
        <div class="banner" id="loginErr" role="alert" hidden>
          <span class="ms" aria-hidden="true">error</span>
          <span id="loginErrMsg"></span>
        </div>
        <form id="loginForm" novalidate>
          <div class="field">
            <label for="lu">Username <span class="req" aria-hidden="true">*</span></label>
            <input id="lu" name="username" autocomplete="username" spellcheck="false" required aria-required="true">
          </div>
          <div class="field">
            <label for="lp">Password <span class="req" aria-hidden="true">*</span></label>
            <input id="lp" name="password" type="password" autocomplete="current-password" placeholder="masukkan password" required aria-required="true">
          </div>
          <button class="btn primary wide" type="submit" id="loginBtn">
            <span class="ms" aria-hidden="true">login</span>Masuk
          </button>
        </form>
      </div>
    </div>
  `;

  root.querySelector("[data-theme-toggle]")?.addEventListener("click", toggleTheme);

  const form = document.getElementById("loginForm");
  const errBox = document.getElementById("loginErr");
  const errMsg = document.getElementById("loginErrMsg");
  const btn = document.getElementById("loginBtn");

  form?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    errBox.hidden = true;
    const username = document.getElementById("lu").value.trim();
    const password = document.getElementById("lp").value;
    if (!username || !password) {
      errMsg.textContent = "Username dan password wajib diisi.";
      errBox.hidden = false;
      return;
    }

    btn.disabled = true;
    try {
      const auth = await api.post("/api/auth/login", { username, password }, { skipAuthRedirect: true });
      setAuth(auth);
      showToast(`Masuk sebagai ${auth.user.username}`);
      location.hash = "#/overview";
    } catch (err) {
      errMsg.textContent = err.message || "Gagal masuk.";
      errBox.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
}
