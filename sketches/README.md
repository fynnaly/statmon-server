# Sketches Portal App

Mockup HTML mandiri tanpa build step dan tanpa ketergantungan jaringan untuk menguji arah antarmuka sebelum menulis kode produksi. Arah desain lengkap tertulis di [DESIGN.md](../DESIGN.md).

## Mockup aktif

`007-console/index.html` adalah satu-satunya mockup acuan yang aktif. Gaya **Infra Ops Dual-Theme** (disiplin konsol developer setara Cloudflare, Altare, dan Vercel Console): permukaan netral karbon-zinc di mode Gelap dan kertas-slate di mode Terang, sudut presisi `8px / 6px / 4px`, garis rambut `1px`, dan aksen tunggal *Infra Copper*.

```powershell
start sketches\007-console\index.html
```

Font **Lexend** (`007-console/fonts/lexend-latin.woff2`) dan **Material Symbols Outlined** (`007-console/fonts/material-symbols-outlined.ttf`) dibundel lokal sehingga seluruh ikon dan tipografi tetap tampil utuh saat offline. Bukti pemeriksaan kualitas ada di `007-console/DELIVERY-GATE.md`.

Pindah layar lewat navigasi kiri, bar bawah (HP), harness pratinjau, atau hash URL: `#login`, `#overview`, `#users`, `#new`, `#new-app`, `#stats`, `#app-stats`, `#logs`, `#alerts`, `#deploy`, `#states`.

| Layar | Isi utama |
|---|---|
| Login | Kartu masuk teknis dengan status simpul host, sakelar tema Gelap/Terang, validasi kosong, sandi salah, status memuat, dan masuk ke panel |
| Overview | Pita insiden untuk proses gagal start, strip telemetri host menyatu 4 sel, status jaringan Tailscale, sakelar tampilan Tabel/Kartu untuk proses `tmux`, grafik gabungan 24 jam, umpan log terbaru, dan alert aktif |
| Pengguna | Filter role, pencarian langsung, tabel padat yang bertransformasi menjadi kartu di layar sempit, modal konfirmasi nonaktifkan/aktifkan |
| Buat pengguna | Form identitas, pilihan role dengan pratinjau matriks izin efektif di sisi kanan, pembuat password otomatis, dan sakelar wajib ganti password |
| Buat app | Form dua kolom: konfigurasi manifest dan pemilih ikon Material Symbols di kiri, ringkasan path/tmux/port serta JSON manifest hidup di kanan |
| Statistik | Telemetri gabungan host dan semua proses: rentang 1 jam sampai 1 tahun, sortir sumbu Jam/Hari/Mingguan, grafik SVG interaktif ber-tooltip, peringkat beban CPU per proses |
| Statistik app | Diagnostik satu proses terpilih: CPU, RAM, trafik masuk/keluar, detail proses, dan tabel 6 sampel terakhir (jujur bernilai nol saat proses berhenti) |
| Logs | Aliran log terpusat dengan filter level, filter sumber app, pencarian kata kunci, pemuatan bertahap 10 baris, dan empty state dengan tombol reset |
| Alerts | Daftar peringatan terdeduplikasi per masalah, filter tingkat keparahan, aksi tandai dibaca satuan maupun massal, lencana hitungan langsung di navigasi |
| Deploy | Eksekusi rilis 4 tahap berurutan, simulasi sukses dan gagal healthcheck, riwayat commit dengan rollback, serta panel uji koneksi & URL preview Tailscale |
| Konsol | Drawer PTY penuh: nyalakan, hentikan (`SIGTERM`), kirim `Ctrl+C`, bersihkan layar, input perintah interaktif (`status`, `ls`, `help`, `clear`, `npm start`), dan jebakan fokus aksesibel |
| State | Pratinjau 8 state wajib: kosong apps, kosong logs, memuat (skeleton), gagal 500, offline WS, terlarang 403, tidak ditemukan 404, dan sesi berakhir |

## Sketch arsip

- `006-signal`: iterasi sebelumnya dengan palet *Night watch blue-slate* dan sudut 16px (diarsipkan, digantikan `007-console`).
- `005-kendali`: iterasi awal dengan palet amber grafit (diarsipkan).

## Yang belum masuk cakupan mockup statis

- Aliran PTY WebSocket sungguhan dari backend FastAPI (`WS /ws/console/:slug`).
- Setup wizard pembuatan akun admin pertama kali saat database masih kosong.
