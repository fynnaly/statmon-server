/**
 * Local zero-dependency SVG multi-series line chart with Jam/Hari/Mingguan axis & hover/touch tooltip.
 */

import { escapeHtml } from "../store.js";

function formatTimestamp(ts, sortMode) {
  const d = new Date(ts * 1000);
  if (sortMode === "jam") {
    return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  }
  if (sortMode === "mingguan") {
    return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
  }
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit" }) +
    " " +
    d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

export function renderSvgChart(container, { points, series, sortMode = "jam", unit = "" }) {
  if (!container) return;
  if (!points || points.length === 0) {
    container.innerHTML = `<div class="sub-line" style="padding:24px 0;text-align:center">Belum ada sampel di rentang ini.</div>`;
    return;
  }

  const w = 640;
  const h = 160;
  const padY = 10;
  let maxVal = 1;
  for (const pt of points) {
    for (const s of series) {
      const v = Number(pt[s.key] ?? 0);
      if (v > maxVal) maxVal = v;
    }
  }
  maxVal = Math.max(maxVal, series[0]?.minMax || 10);

  const mapX = (idx) => (points.length === 1 ? w / 2 : (idx / (points.length - 1)) * w);
  const mapY = (val) => h - padY - (Math.max(0, val) / maxVal) * (h - padY * 2);

  const gridLines = [0.25, 0.5, 0.75]
    .map((f) => `<line class="grid" x1="0" y1="${(h * f).toFixed(1)}" x2="${w}" y2="${(h * f).toFixed(1)}"></line>`)
    .join("");

  const polylines = series
    .map((s) => {
      const coords = points
        .map((pt, idx) => `${mapX(idx).toFixed(1)},${mapY(Number(pt[s.key] ?? 0)).toFixed(1)}`)
        .join(" ");
      return `<polyline class="${escapeHtml(s.cls)}" points="${coords}"></polyline>`;
    })
    .join("");

  const last = points[points.length - 1];
  const legendHtml = series
    .map((s) => {
      const val = Number(last[s.key] ?? 0).toFixed(1);
      return `<span><i class="${escapeHtml(s.dotCls)}"></i>${escapeHtml(s.label)}: <b>${val}${escapeHtml(s.unit ?? unit)}</b></span>`;
    })
    .join("");

  const firstTs = formatTimestamp(points[0].ts, sortMode);
  const midTs = formatTimestamp(points[Math.floor(points.length / 2)].ts, sortMode);
  const lastTs = formatTimestamp(last.ts, sortMode);

  container.innerHTML = `
    <div class="legend">${legendHtml}</div>
    <div class="chartwrap">
      <svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Grafik metrik">
        ${gridLines}
        ${polylines}
      </svg>
      <div class="charttip" hidden></div>
    </div>
    <div class="axis" aria-hidden="true">
      <span>${escapeHtml(firstTs)}</span>
      <span>${escapeHtml(midTs)}</span>
      <span>${escapeHtml(lastTs)}</span>
    </div>
  `;

  const svg = container.querySelector("svg");
  const tip = container.querySelector(".charttip");
  if (!svg || !tip) return;

  const showAtClientX = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.min(points.length - 1, Math.round(ratio * (points.length - 1)));
    const pt = points[idx];
    const rows = series
      .map((s) => `<div>${escapeHtml(s.label)}: <b>${Number(pt[s.key] ?? 0).toFixed(1)}${escapeHtml(s.unit ?? unit)}</b></div>`)
      .join("");
    tip.innerHTML = `<div class="sub-line">${escapeHtml(formatTimestamp(pt.ts, sortMode))}</div>${rows}`;
    tip.style.left = `${Math.min(rect.width - 150, Math.max(8, ratio * rect.width - 60))}px`;
    tip.hidden = false;
  };

  svg.addEventListener("pointermove", (ev) => showAtClientX(ev.clientX));
  svg.addEventListener("pointerdown", (ev) => showAtClientX(ev.clientX));
  svg.addEventListener("pointerleave", () => {
    tip.hidden = true;
  });
}
