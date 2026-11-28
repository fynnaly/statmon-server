/**
 * Reusable 4-state view renderers: loading skeleton, empty, error (with retry), and 403 forbidden.
 */

import { escapeHtml } from "../store.js";

export function renderLoadingState(label = "Memuat data...") {
  return `
    <div class="statebox" role="status" aria-live="polite">
      <div class="skel" aria-hidden="true">
        <i></i><i></i><i style="width:72%"></i><i style="width:45%"></i>
      </div>
      <div class="sub-line" style="margin-top:12px">${escapeHtml(label)}</div>
    </div>
  `;
}

export function renderEmptyState({ title, description, ctaLabel = "", ctaHref = "", onCtaId = "" }) {
  const ctaHtml = ctaLabel
    ? ctaHref
      ? `<a class="btn primary" href="${escapeHtml(ctaHref)}">${escapeHtml(ctaLabel)}</a>`
      : `<button class="btn primary" type="button" id="${escapeHtml(onCtaId)}">${escapeHtml(ctaLabel)}</button>`
    : "";
  return `
    <div class="statebox">
      <div>
        <div class="st-title">${escapeHtml(title)}</div>
        <div class="st-desc">${escapeHtml(description)}</div>
        ${ctaHtml}
      </div>
    </div>
  `;
}

export function renderErrorState({ title = "Gagal memuat data", detail, retryId = "retryBtn" }) {
  return `
    <div class="statebox" role="alert">
      <div>
        <div class="st-title" style="color:var(--crit)">${escapeHtml(title)}</div>
        <div class="st-desc">${escapeHtml(detail || "Periksa koneksi ke panel dan coba lagi.")}</div>
        <button class="btn" type="button" id="${escapeHtml(retryId)}">Coba lagi</button>
      </div>
    </div>
  `;
}

export function renderForbiddenState(detail = "Role akun Anda tidak memiliki izin untuk membuka halaman ini.") {
  return `
    <div class="statebox" role="alert">
      <div>
        <div class="st-title">Akses ditolak (403)</div>
        <div class="st-desc">${escapeHtml(detail)}</div>
        <a class="btn" href="#/overview">Kembali ke Overview</a>
      </div>
    </div>
  `;
}
