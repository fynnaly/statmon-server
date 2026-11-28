# Delivery Gate 006-signal

Deliverable: `sketches/006-signal/` (mockup HTML tanpa build step).
Mode: During (dibangun dengan aturan, lalu digate).
Design Read: panel kontrol server untuk pemakaian malam di HP. Dial ENERGY 2 / RHYTHM 2 / MOTION 1. Palet Night watch, blue-slate, Lexend, Material Symbols Outlined, mono hanya untuk konsol/log/manifest, motif signal rule aksen 2px, sudut membulat 16px panel / 10px kontrol / 6px tag / 8px tombol ikon. Aksen biru untuk aksi dan informasi, kuning hanya warning, merah berongga untuk berhenti dan merah penuh untuk gagal. Ikon app opsional. Isian wajib memakai bintang merah. Hover hanya di perangkat berkursor presisi. Home dan halaman Statistik memakai data gabungan, halaman Statistik app memakai satu app. Chart punya sumbu waktu, sortir Jam/Hari/Mingguan, dan tooltip sampel.

## Block 1: Hard Gate

| Aturan | Status | Bukti |
|---|---|---|
| R-02 em dash | PASS | 0 em dash di `index.html`, `app.js`, `styles.css`, `DESIGN.md`, `sketches/README.md`, `AGENT.md`. |
| R-03 overflow mobile | PASS | Audit 390x844 dan 1440x1000: `scrollWidth - innerWidth = 0` di 11 route (termasuk stats dan app-stats). |
| R-17 statistik tanpa sumber | PASS | Semua angka contoh diberi chip `data contoh` yang terlihat di topbar/login/pagehead. Tidak ada klaim produksi. |
| R-18 testimoni fiktif | PASS | Tidak ada testimoni, avatar AI, atau nama pelanggan. Avatar hanya inisial. |
| R-23 aset tanpa izin | PASS | Tidak ada logo atau foto buatan. Wordmark teks, ikon dari satu keluarga Material Symbols yang dibundel lokal. |
| R-24 link mati | PASS | Logs, Alerts, Deploy, Statistik, dan Statistik app adalah `<a href>` nyata dan membuka view masing-masing. Tidak ada navitem `aria-disabled` atau tag `belum`. Semua `href` menuju layar yang ada. |
| R-25 kontras | PASS | Audit computed color di 11 route, 1440 dan 390: tidak ada teks di bawah 4.5:1 (3:1 untuk teks besar). Palet terukur ada di `DESIGN.md`. |
| R-26 kontrol mati | PASS | 151 cek klik otomatis, 0 gagal. Tidak ada tombol atau form tanpa perilaku. |
| R-27 state kosong/memuat/gagal | PASS | Login punya error dan loading. Users punya empty state. State gallery memuat kosong, memuat, gagal, offline, 403, 404, sesi habis. |
| R-28 FAQ generik | PASS | Tidak ada FAQ. |
| R-32 keyboard dan fokus | PASS | Tab, Enter, Space, Escape diuji. Focus-visible aksen. Drawer dan modal memakai inert, focus trap, dan mengembalikan fokus. |
| R-33 patch lewat script eksternal | PASS | Tidak ada script atau CSS eksternal. Lexend di-bundle lokal. |
| R-34 toggle tema rusak | PASS | Tidak ada toggle tema. Satu mode gelap dengan alasan tertulis. |
| R-35 belum dijalankan | PASS | 39 cek desktop, 18 cek mobile, 40 cek kontrol tambahan, 6 cek navigasi, 48 cek fitur baru. Semua dijalankan di Edge headless. Tidak ada exception runtime. |
| R-39 isian wajib | PASS | 10 bintang merah `*` (`--crit`), 10 input `required` dan `aria-required`, 0 label memakai kata "wajib". |
| R-40 hover sentuh | PASS | Semua selector `:hover` berada di `@media (hover: hover) and (pointer: fine)`. Emulasi sentuh melaporkan `matchMedia('(hover: hover) and (pointer: fine)')` false. Umpan balik tetap lewat `:active` dan `:focus-visible`. |
| R-41 ikon status app | PASS | Pemilih ikon 11 opsi termasuk "tanpa ikon". Default tidak menulis field `icon`. Hijau untuk jalan, merah berongga untuk berhenti, merah penuh untuk gagal. Diuji di rail, kartu, dan layar selesai. |
| R-42 cakupan statistik | PASS | Overview dan `#stats` memakai angka gabungan seluruh app dan sistem. `#app-stats` memakai satu app yang dipilih dari kartu atau dropdown. App berhenti menampilkan sampel nol. Rentang 1 jam sampai 1 tahun mengubah jumlah sampel. Grafik SVG lokal tanpa library eksternal. |
| R-43 sumbu dan tooltip chart | PASS | Sumbu waktu menampilkan jam, hari, atau minggu sesuai sortir Jam, Hari, Mingguan. Tooltip menampilkan waktu dan nilai tiap seri saat hover di perangkat berkursor dan saat tap di layar sentuh. |
| R-44 palet blue-slate | PASS | Token aksen lama dan hex lama sudah tidak ada. `--accent` untuk aksi dan informasi, `--warn` untuk peringatan, `--crit` untuk berhenti/gagal. Grafik memakai `--chart-*`, terminal memakai `--term`. Grep ulang: 0 sisa token dan hex lama. |
| R-36 klaim keamanan fiktif | PASS | Tidak ada sertifikasi atau klaim kepatuhan. Teks izin menjelaskan perilaku yang diminta spec. |
| R-37 tanpa arah | PASS | Arah tertulis di `DESIGN.md` 1-3 dan 9. Dial eksplisit. |
| R-38 konten fiktif bergaya nyata | PASS | Data contoh dilabeli. Tidak ada tim, testimoni, atau pelanggan fiktif. |

## Block 2: Purpose-Gate

| Teknik | Status | Alasan tertulis |
|---|---|---|
| R-01 gradient/glow | PASS | Tidak dipakai. |
| R-04 ikon generik | PASS | Satu keluarga Material Symbols Outlined, dibundel lokal. Hanya ikon fungsional dan relevansinya ditulis di `DESIGN.md` 5.1, termasuk ikon app yang dipilih pengguna, ikon status, monitoring untuk statistik gabungan, dan query_stats untuk statistik app. Tidak ada sparkle, bintang, atau orb. |
| R-06 mono/uppercase | PASS | Mono hanya konsol, log mentah, manifest. Tidak ada label uppercase ber-tracking lebar. |
| R-07 grid latar | PASS | Tidak dipakai. |
| R-08 panah dekoratif | PASS | Tidak ada panah dekoratif. |
| R-09 badge kapsul | PASS | `data contoh` adalah tag kecil bersudut 6px yang membawa label sumber data, bukan badge marketing. Tag `belum` sudah dihapus karena semua tujuan nav dibangun. |
| R-10 glassmorphism | PASS | Tidak dipakai. |
| R-12 bayangan | PASS | Hanya drawer konsol yang mengambang, karena memang lapisan di atas konten. |
| R-13 glow | PASS | Tidak dipakai. |
| R-14 kartu identik | PASS | Kartu app identik karena tugasnya membandingkan status. App gagal dipindah ke band perhatian agar hierarki jelas. |
| R-19 animasi template | PASS | Hanya transisi state 120-180 ms. `prefers-reduced-motion` mematikan transisi. |
| R-22 ilustrasi generik | PASS | Tidak ada ilustrasi. |

## Block 3: Liveliness

| Pertanyaan | Status | Bukti |
|---|---|---|
| Dial eksplisit | PASS | ENERGY 2 / RHYTHM 2 / MOTION 1 di `DESIGN.md` 3. |
| Konsisten dengan dial | PASS | Overview memakai band perhatian lebar sebagai penyimpangan RHYTHM 2, sisanya ritme rapat. |
| Focal point per layar | PASS | Overview: band `Perlu perhatian` dan ringkasan statistik. Login: kartu masuk. Users: tabel dan ringkasan. Buat app: form dan manifest. Statistik: grafik jaringan dan beban app. Statistik app: identitas app dan empat kartu metrik. Logs: daftar padat dengan filter. Alerts: kartu masalah. Deploy: langkah dan panel Tailscale. Konsol: drawer. |
| Whitespace struktural | PASS | Spasi 4/8/16/24 memisahkan kelompok, bukan sisa layout. |
| Satu aksen | PASS | Aksen biru hanya untuk aksi utama, item aktif, informasi, dan signal rule. Warning memakai warn `--warn`. |
| Motif identitas | PASS | Signal rule aksen 2px pada item aktif dan wordmark. |
| Design Read | PASS | `DESIGN.md` 1-3 menjelaskan konteks, kepribadian, dan dial sebelum implementasi. |

## Block 4: Craftsmanship dan Quality Locks

| Aturan | Status | Bukti |
|---|---|---|
| C-1 default AI | PASS | Setiap keputusan visual punya alasan di `DESIGN.md` 9. |
| C-2 elemen tanpa fungsi | PASS | 151 cek klik, 0 gagal. |
| C-3 section pengisi | PASS | Tidak ada section marketing. Semua panel membawa status, aksi, atau konteks. |
| C-4 rusak di state/breakpoint | PASS | 390 dan 1440, keyboard, reduced motion, drawer, modal, toast diuji. |
| C-5 klaim fiktif | PASS | Data contoh dilabeli. |
| R-05 template AI | PASS | Struktur control room: rail, band perhatian, readout, grid app, log, alerts. Bukan hero, pricing, atau bento. |
| R-11 pill | PASS | Radius 16px panel, 10px kontrol dan baris tabel, 6px tag, 8px tombol ikon. Bentuk pill hanya pada sakelar dan titik status, keduanya butuh bentuk bulat. |
| R-15 CTA generik | PASS | CTA spesifik: `Buka konsol`, `Mulai ulang`, `Tambah pengguna`, `Buat app`, `Simpan pengguna`. |
| R-16 buzzword | PASS | Tidak ada buzzword marketing. |
| R-20 terasa generik | PASS | Identitas berasal dari konteks server, signal rule, dan konsol mono. |
| R-21 gelap dipaksa | PASS | Alasan: dipakai malam di HP untuk memantau server. Tidak ada toggle yang dijanjikan. |
| R-29 palet berlebih | PASS | Netral biru-slate + teks hangat, satu aksen biru, warna status ok, warn, dan crit, serta empat warna grafik yang terpisah dari status. |
| R-30 klon produk | PASS | Tidak meniru Linear, Vercel, Stripe, atau Notion. |
| R-31 alasan keputusan | PASS | Tabel alasan di `DESIGN.md` 9. |

## Bukti click-through

- `flow.js`: 39 PASS. Login salah dan benar, logout, konsol buka/stop/start/perintah/tutup, restart app gagal, modal nonaktifkan, buat pengguna, validasi dan buat app, konsol app baru.
- `mobile.js`: 18 PASS. Overflow 390, menu off-canvas, scrim, Escape, navigasi rail, konsol dari rail dan kartu, start, fokus kembali.
- `extras.js`: 40 PASS. Login kosong, skip link, wordmark, filter role, pencarian, empty state, aktifkan pengguna, scrim modal, generator password, switch mouse dan keyboard, izin role, validasi pengguna, buat pengguna, env tambah/hapus, runtime, dependency, salin manifest, validasi app, buat app, salin manifest selesai, toast auto-hide, reset form, konsol app gagal, SIGINT, start, bersihkan, fokus input, Escape, scrim, state gallery.
- `misc.js`: 6 PASS. Batal di buat app dan buat pengguna, toggle manifest, konsol dari rail, scrim rail mobile, batal mobile.
- `newfeat.js`: 48 PASS. Bintang wajib dan atribut, nav nyata, statistik gabungan dan per app, sumbu dan sortir chart, tooltip hover dan tap, filter dan pencarian logs, empty state, muat lagi, filter app, ack alerts, filter severity, deploy sukses/gagal/rollback, uji dan salin Tailscale, ikon default dan terpilih, gating hover, emulasi sentuh, overflow mobile.
- Audit visual: 11 route x 2 viewport, 0 overflow, 0 kontras gagal, 0 tap target di bawah 44px.
- Audit ikon: 74 PASS (`material.js`). Font Material Symbols dan Lexend termuat, semua ligature menjadi satu glyph, semua `.ms` memakai font ikon, dan tidak ada tombol ikon tanpa label. 18 layar termasuk statistik, statistik app, logs, alerts, deploy, konsol, dan mobile.
- Runtime: tidak ada `Runtime.exceptionThrown` selama semua skrip.

## Batas yang jujur

Ini mockup, bukan aplikasi produksi. Logs, Alerts, Deploy, dan statistik sudah punya alur klik penuh, tetapi datanya contoh dan tidak memanggil backend. Grafik statistik memakai 20 sampel contoh yang di-downsample untuk rentang lebih panjang. Tailscale menampilkan keadaan tersambung dan aksi salin/uji disimulasikan. Konsol meniru perilaku PTY, bukan PTY asli. Bundling font dan perilaku konsol nyata tetap menjadi pekerjaan build sesuai `docs/BUILD-PLAN.md`.
