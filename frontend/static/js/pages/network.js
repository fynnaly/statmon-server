/**
 * Jaringan (#/network): WiFi, Tailscale, dan lalu lintas antarmuka host
 * dari backend Rust. Tidak ada riwayat trafik, jadi tidak ada grafik palsu.
 */

import { api } from "../api.js";
import { renderErrorState, renderLoadingState } from "../components/state-view.js";
import { escapeHtml } from "../store.js";

function fmtBytes(b) {
  if (b == null) return "-";
  if (b > 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b > 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  return `${(b / 1e3).toFixed(0)} KB`;
}

export async function renderNetworkPage(container) {
  container.innerHTML = `<div class="page">${renderLoadingState("Memuat keadaan jaringan...")}</div>`;

  try {
    const [sys, net] = await Promise.all([
      api.get("/api/system"),
      api.get("/api/android/network").catch(() => null),
    ]);
    const wifi = net?.wifi || {};
    const tailscaleIp = sys.network?.tailscale_ip || "-";
    const wlan0 = sys.network?.wlan0 || {};

    container.innerHTML = `
      <div class="page">
        <div class="pagehead">
          <div>
            <h1>Jaringan</h1>
            <p>WiFi perangkat, alamat Tailscale, dan lalu lintas antarmuka sejak boot.</p>
          </div>
          <div class="actions">
            <button class="btn" type="button" id="netRefresh"><span class="ms" aria-hidden="true">refresh</span>Muat ulang</button>
          </div>
        </div>

        <div class="readout">
          <div class="cell"><div class="k">WiFi</div><div class="v" style="font-size:1.25rem;padding-top:6px">${escapeHtml(wifi.ssid || "-")}</div><div class="f">${wifi.rssi_dbm ?? "-"} dBm</div></div>
          <div class="cell"><div class="k">Tailscale</div><div class="v mono" style="font-size:1.25rem;padding-top:6px">${escapeHtml(tailscaleIp)}</div><div class="f">alamat node di tailnet</div></div>
          <div class="cell"><div class="k">wlan0 masuk</div><div class="v">${fmtBytes(wlan0.rx_bytes)}</div><div class="f">total sejak boot</div></div>
          <div class="cell"><div class="k">wlan0 keluar</div><div class="v">${fmtBytes(wlan0.tx_bytes)}</div><div class="f">total sejak boot</div></div>
        </div>

        <section class="panel" style="margin-top:16px" aria-labelledby="netDetailTitle">
          <h2 id="netDetailTitle">Rincian antarmuka</h2>
          <div class="kv">
            <span>SSID WiFi</span><span>${escapeHtml(wifi.ssid || "-")}</span>
            <span>Kekuatan sinyal</span><span>${wifi.rssi_dbm ?? "-"} dBm</span>
            <span>IP Tailscale</span><code>${escapeHtml(tailscaleIp)}</code>
            <span>wlan0 RX</span><span class="mono">${fmtBytes(wlan0.rx_bytes)}</span>
            <span>wlan0 TX</span><span class="mono">${fmtBytes(wlan0.tx_bytes)}</span>
          </div>
          <p class="sub-line" style="margin-top:14px">Backend Rust belum menyimpan riwayat trafik per waktu, jadi halaman ini menampilkan angka saat ini saja. Grafik riwayat menyusul setelah endpoint sampler tersedia.</p>
        </section>
      </div>`;

    document.getElementById("netRefresh")?.addEventListener("click", () => renderNetworkPage(container));
  } catch (err) {
    container.innerHTML = `<div class="page">${renderErrorState({ detail: err.message })}</div>`;
    document.getElementById("retryBtn")?.addEventListener("click", () => renderNetworkPage(container));
  }
}
