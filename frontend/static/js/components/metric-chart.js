/**
 * Interactive multi-series line chart on vendored Chart.js (MIT, see
 * static/vendor/README.md). Loaded lazily so pages without charts stay light.
 * Series keep the old shape: { key, label, cls, unit, minMax }.
 */

import { escapeHtml } from "../store.js";

const TOKEN_BY_CLS = {
  "l-cpu": "--c-cpu",
  "l-ram": "--c-ram",
  "l-rx": "--c-rx",
  "l-tx": "--c-tx",
};
const DASH_BY_CLS = { "l-ram": [7, 4], "l-tx": [2, 3] };

let chartJsPromise = null;
function loadChartJs() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (!chartJsPromise) {
    chartJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/static/vendor/chart.umd.min.js";
      script.onload = () => resolve(window.Chart);
      script.onerror = () => reject(new Error("Chart.js gagal dimuat"));
      document.head.appendChild(script);
    });
  }
  return chartJsPromise;
}

function token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function withAlpha(hex, alpha) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function formatTimestamp(ts, sortMode) {
  const d = new Date(ts * 1000);
  if (sortMode === "jam") {
    return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  }
  if (sortMode === "mingguan") {
    return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
  }
  return (
    d.toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit" }) +
    " " +
    d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
  );
}

const crosshair = {
  id: "statmonCrosshair",
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.() || [];
    if (!active.length) return;
    const { ctx, chartArea } = chart;
    const x = active[0].element.x;
    ctx.save();
    ctx.strokeStyle = token("--line-2");
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

function paintDatasets(chart, series) {
  chart.data.datasets.forEach((ds, i) => {
    const color = token(TOKEN_BY_CLS[series[i].cls] || "--accent");
    ds.borderColor = color;
    ds.backgroundColor = withAlpha(color, 0.12);
    ds.pointHoverBackgroundColor = color;
  });
  const dim = token("--dim");
  const line = token("--line");
  for (const scale of Object.values(chart.options.scales)) {
    scale.ticks.color = dim;
    if (scale.grid) scale.grid.color = line;
    if (scale.border) scale.border.color = line;
  }
  Object.assign(chart.options.plugins.tooltip, {
    backgroundColor: token("--surf-2"),
    titleColor: token("--text"),
    bodyColor: token("--text"),
    borderColor: token("--line-2"),
  });
  chart.options.plugins.legend.labels.color = token("--muted");
}

export async function renderMetricChart(container, { points, series, sortMode = "jam", unit = "" }) {
  if (!container) return;
  container._statmonChart?.destroy();
  container._statmonChart = null;
  container._statmonThemeObserver?.disconnect();

  if (!points || points.length === 0) {
    container.innerHTML = `<div class="sub-line" style="padding:24px 0;text-align:center">Belum ada sampel di rentang ini.</div>`;
    return;
  }

  container.innerHTML = `<div class="chartbox"><canvas role="img" aria-label="Grafik metrik interaktif"></canvas></div>`;
  const canvas = container.querySelector("canvas");

  let Chart;
  try {
    Chart = await loadChartJs();
  } catch (err) {
    container.innerHTML = `<div class="sub-line" style="padding:24px 0;text-align:center">${escapeHtml(err.message)}. Muat ulang halaman untuk mencoba lagi.</div>`;
    return;
  }
  if (!container.isConnected) return;

  const last = points[points.length - 1];
  const dualAxis = series.length > 1 && (series[0].unit ?? unit) !== (series[1].unit ?? unit);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const chart = new Chart(canvas, {
    type: "line",
    data: {
      labels: points.map((pt) => formatTimestamp(pt.ts, sortMode)),
      datasets: series.map((s, i) => ({
        label: `${s.label}: ${Number(last[s.key] ?? 0).toFixed(1)}${s.unit ?? unit}`,
        data: points.map((pt) => Number(pt[s.key] ?? 0)),
        yAxisID: dualAxis && i > 0 ? "y1" : "y",
        borderWidth: 2,
        borderDash: DASH_BY_CLS[s.cls] || [],
        fill: true,
        tension: 0.35,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointHitRadius: 12,
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 550, easing: "easeOutQuart" },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          align: "start",
          labels: { usePointStyle: true, pointStyle: "line", boxWidth: 22, boxHeight: 2, padding: 14 },
        },
        tooltip: {
          borderWidth: 1,
          padding: 10,
          displayColors: true,
          callbacks: {
            label: (item) => {
              const s = series[item.datasetIndex];
              return ` ${s.label}: ${Number(item.parsed.y).toFixed(1)}${s.unit ?? unit}`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { maxTicksLimit: 6, maxRotation: 0, font: { size: 12 } },
          grid: { display: false },
        },
        y: {
          beginAtZero: true,
          suggestedMax: series[0]?.minMax || undefined,
          ticks: { maxTicksLimit: 5, font: { size: 12 } },
        },
        ...(dualAxis
          ? {
              y1: {
                beginAtZero: true,
                suggestedMax: series[1]?.minMax || undefined,
                position: "right",
                grid: { drawOnChartArea: false },
                ticks: { maxTicksLimit: 5, font: { size: 12 } },
              },
            }
          : {}),
      },
    },
    plugins: [crosshair],
  });

  paintDatasets(chart, series);
  chart.update("none");
  container._statmonChart = chart;

  const observer = new MutationObserver(() => {
    paintDatasets(chart, series);
    chart.update("none");
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  container._statmonThemeObserver = observer;
}
