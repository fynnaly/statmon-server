# Delivery Gate 007-console

Deliverable: `sketches/007-console/` (mockup HTML mandiri, tanpa build step dan tanpa jaringan).
Mode: During (dibangun dengan aturan, lalu digate).
Design Read: konsol operasi server mandiri untuk operator Android/Termux, 1 sampai 3 pengguna. Dial ENERGY 2 / RHYTHM 2 / MOTION 1. Palet Infra Ops Carbon & Paper dengan satu aksen Infra Copper, mode Gelap dan Terang, Lexend 14px berbasis `rem`, Material Symbols Outlined, mono hanya untuk konsol, log, dan manifest. Motif Infra Scope Bar dan 2px Copper Rule. Sudut 8px / 6px / 4px. Menggantikan `006-signal` atas permintaan pemilik produk.

## Block 1: Hard Gate

| Aturan | Status | Bukti |
|---|---|---|
| R-02 em dash | PASS | 0 em dash di `DESIGN.md`, `AGENT.md`, `sketches/README.md`, `index.html`, `styles.css`, `app.js`, dan berkas gate ini. |
| R-03 overflow mobile | PASS | 11 route x 2 tema x 3 viewport (1440x900, 820x900, 390x844) = 66 audit. `scrollWidth - innerWidth = 0` di semua kombinasi. |
| R-17 statistik tanpa sumber | PASS | 9 tag `data contoh` yang terlihat di login, topbar pagehead, dan tiap layar data. Tidak ada angka yang diklaim sebagai data produksi. |
| R-18 testimoni fiktif | PASS | Tidak ada testimoni, avatar AI, atau nama pelanggan. Avatar hanya inisial `GH`. |
| R-23 aset tanpa izin | PASS | Tidak ada logo atau foto buatan. Wordmark berupa teks, ikon dari satu keluarga Material Symbols yang dibundel lokal di `fonts/`. |
| R-24 link mati | PASS | 11 hash route nyata (`#login` sampai `#states`). Semua navitem, bar bawah, breadcrumb, dan harness mengarah ke layar yang ada. Tidak ada `aria-disabled`. |
| R-25 kontras | PASS | Audit warna computed di 66 kombinasi: 0 pasangan teks di bawah 4.5:1 (3:1 untuk teks besar). Tabel rasio terukur untuk kedua tema ada di `DESIGN.md` 4.2. Pemisah breadcrumb memakai `--dim`, bukan `--line-2`. |
| R-26 kontrol mati | PASS | 28 alur klik otomatis di Edge headless, 28 PASS. Form, filter, konsol, deploy, toggle tema, dan modal semuanya punya perilaku. |
| R-27 state kosong/memuat/gagal | PASS | Gallery `#states` berisi 8 state: kosong apps, kosong logs, memuat, gagal 500, offline WS, terlarang 403, tidak ditemukan 404, sesi habis. Login punya validasi kosong, sandi salah, dan status memuat. |
| R-28 FAQ generik | PASS | Tidak ada FAQ. |
| R-32 keyboard dan fokus | PASS | Tab, Enter, Space, dan Escape diuji. `:focus-visible` memakai aksen. Drawer konsol dan modal memakai `inert`, focus trap, focus awal, dan pengembalian fokus. |
| R-33 patch lewat script eksternal | PASS | Satu `<link rel="stylesheet">` dan satu `<script src>` lokal. Lexend dan Material Symbols dibundel di `fonts/`. Nol permintaan jaringan eksternal. |
| R-34 toggle tema rusak | PASS | Sakelar di Login dan Shell bekerja langsung, menulis `localStorage['portal-theme']`, dan dibaca sebelum CSS saat muat. Diuji bolak-balik dark, light, dark di desktop dan mobile. |
| R-35 belum dijalankan | PASS | Seluruh audit dan 28 alur dijalankan di Microsoft Edge headless lewat CDP. 0 `Runtime.exceptionThrown`, 0 `console.error`. |
| R-39 isian wajib | PASS | 10 bintang merah `<span class="req">`, 10 atribut `required` berpasangan dengan `aria-required="true"`, 0 label memakai kata "wajib". |
| R-40 hover sentuh | PASS | 0 selector `:hover` di luar `@media (hover: hover) and (pointer: fine)`. Layar sentuh memakai `:active` dan `:focus-visible`. |
| R-41 ikon status app | PASS | 11 opsi pemilih ikon termasuk tanpa ikon. Kosong berarti titik status. Hijau untuk jalan, merah berongga untuk berhenti, merah penuh untuk gagal. Tampil di rail, kartu, dan layar selesai. |
| R-42 cakupan statistik | PASS | Overview dan `#stats` memakai data gabungan host dan semua app. `#app-stats` memakai satu app yang dipilih eksplisit. App berhenti menampilkan nol. Rentang 1 jam sampai 1 tahun mengubah jumlah sampel. |
| R-43 sumbu dan tooltip chart | PASS | Sumbu mengikuti sortir Jam, Hari, Mingguan. Tooltip menampilkan waktu dan nilai tiap seri lewat pointer maupun ketukan sentuh. |
| R-44 palet blue-slate | PASS | 0 hex lama dari `006-signal` di `styles.css`. Token lama `--line2`, `--chart-cpu`, dan sejenisnya tidak dipakai. |
| R-45 target sentuh | PASS | Semua kontrol produk berukuran minimal 44x44px di 390px, termasuk Menu dan Keluar yang menjadi ikon saja. Satu-satunya yang lebih kecil adalah 484 tombol `.harness` (32px), yaitu navigasi pengembang mockup, tersembunyi di ponsel, dan bukan bagian antarmuka produk. |

## Block 2: Purpose-Gate

| Teknik | Status | Alasan tertulis |
|---|---|---|
| R-01 gradient/glow | PASS | Tidak dipakai. Permukaan flat, satu garis 1px, satu garis aksen 2px. |
| R-04 ikon generik | PASS | Satu keluarga Material Symbols Outlined. Hanya ikon fungsional. Daftar peran ikon ada di `DESIGN.md` 5.1. Tidak ada sparkle, bintang, atau orb. |
| R-06 mono/uppercase | PASS | Mono hanya konsol, log mentah, hash commit, port, path, dan JSON. Tidak ada label uppercase ber-tracking lebar. |
| R-07 grid latar | PASS | Tidak dipakai. |
| R-08 panah dekoratif | PASS | Tidak ada panah dekoratif. |
| R-09 badge kapsul | PASS | `data contoh` adalah tag kecil bersudut 4px yang membawa sumber data, bukan badge marketing. |
| R-10 glassmorphism | PASS | Tidak dipakai. |
| R-12 bayangan | PASS | Hanya drawer konsol dan modal yang mengambang, karena keduanya memang lapisan di atas konten. |
| R-13 glow | PASS | Tidak dipakai. |
| R-14 kartu identik | PASS | Kartu app identik karena fungsinya membandingkan status. Proses gagal dipindah ke pita insiden agar hierarki jelas. |
| R-19 animasi template | PASS | Hanya transisi state 120 sampai 160 ms. `prefers-reduced-motion` mematikan semua transisi. |
| R-22 ilustrasi generik | PASS | Tidak ada ilustrasi. |
| R-46 dual theme kosmetik | PASS | Kedua tema punya token lengkap, rasio kontras terukur, dan konsol tetap gelap di kedua mode agar warna ANSI konsisten. |

## Block 3: Liveliness

| Pertanyaan | Status | Bukti |
|---|---|---|
| Dial eksplisit | PASS | ENERGY 2 / RHYTHM 2 / MOTION 1 di `DESIGN.md` 3. |
| Konsisten dengan dial | PASS | Pita insiden penuh menyela ritme matriks saat ada proses gagal. Sisanya rapat dan tenang. |
| Focal point per layar | PASS | Overview: pita insiden dan strip telemetri. Login: kartu masuk. Users: tabel dan ringkasan. Buat app: form dan manifest hidup. Statistik: grafik trafik. Statistik app: identitas proses. Logs: aliran padat. Alerts: daftar masalah. Deploy: langkah rilis dan jaringan. Konsol: drawer. |
| Whitespace struktural | PASS | Spasi 4/8/12/16/24/28 memisahkan kelompok, bukan sisa layout. |
| Satu aksen | PASS | Tembaga hanya untuk aksi utama, item aktif, fokus, dan informasi. Warning, ok, dan crit dipakai untuk status nyata. |
| Motif identitas | PASS | Breadcrumb `portal / pixel-7 / layar` dan Copper Rule 2px pada wordmark, nav aktif, dan tab aktif. |
| Design Read | PASS | `DESIGN.md` 1-3 menjelaskan konteks, kepribadian, dan dial sebelum implementasi. |

## Block 4: Craftsmanship dan Quality Locks

| Aturan | Status | Bukti |
|---|---|---|
| C-1 default AI | PASS | Setiap keputusan visual punya alasan di `DESIGN.md` 9. |
| C-2 elemen tanpa fungsi | PASS | 28 alur klik, 0 gagal. |
| C-3 section pengisi | PASS | Tidak ada section marketing. Semua panel membawa status, aksi, atau konteks operasi. |
| C-4 rusak di state/breakpoint | PASS | 1440, 820, dan 390 diuji di kedua tema. Drawer, modal, skeleton, reduced motion, dan bar bawah tidak menutup konten. |
| C-5 klaim fiktif | PASS | Data contoh dilabeli. Tidak ada tim, testimoni, atau pelanggan fiktif. |
| R-05 template AI | PASS | Struktur control room: rail, breadcrumb, pita insiden, readout bersekat, matriks proses, log, alert. Bukan hero, pricing, atau bento. |
| R-11 pill | PASS | Radius 8px panel, 6px kontrol, 4px tag. Bulat penuh hanya untuk titik status dan trek sakelar. |
| R-15 CTA generik | PASS | CTA spesifik: `Buka konsol`, `Mulai ulang`, `Tambah pengguna`, `Buat app`, `Deploy sekarang`, `Tandai semua dibaca`. |
| R-16 buzzword | PASS | Tidak ada buzzword marketing. |
| R-20 terasa generik | PASS | Identitas berasal dari konteks server, breadcrumb host, terminal gelap, dan monospace terarah. |
| R-21 gelap dipaksa | PASS | Dua tema tersedia dan keduanya terverifikasi. Gelap tetap default karena pemakaian malam hari. |
| R-29 palet berlebih | PASS | Netral karbon atau kertas, satu aksen tembaga, status ok/warn/crit, dan empat warna grafik yang lain dari status. |
| R-30 klon produk | PASS | Mengambil disiplin konsol infrastruktur, bukan meniru logo, komponen, atau konten produk tertentu. |
| R-31 alasan keputusan | PASS | Tabel alasan di `DESIGN.md` 9, termasuk alasan kanvas terminal gelap dan bar bawah empat item. |

## Bukti click-through

Audit browser: 11 route x 2 tema x 3 viewport = 66 kombinasi. Hasil: 0 overflow horizontal, 0 kegagalan kontras, 0 ikon ligature melenceng, 0 exception runtime.

Alur yang diuji dan lulus (28):

- Login kosong, sandi salah, sandi benar.
- Toggle tema dark, light, dark di desktop dan mobile, dengan pemeriksaan `localStorage`.
- Tampilan Kartu lalu Tabel pada daftar proses.
- Buka konsol absen-app, Escape menutup, fokus kembali.
- Konsol stop lalu start wa-bot, perintah `ls`, dan fokus input.
- Mulai ulang web-profil dari pita insiden hingga pita hilang.
- Buat app: validasi gagal lalu sukses, manifest memuat slug baru.
- Buat pengguna: validasi gagal lalu sukses, generator password.
- Nonaktifkan pengguna lewat modal dan lencana berubah.
- Filter role viewer, pencarian kosong, lalu reset.
- Logs: filter error, pencarian tak cocok, empty state, reset, muat 10 baris lagi.
- Alerts: tandai satu dibaca, filter kritis, tandai semua dibaca.
- Statistik: rentang 1 tahun, sortir mingguan, tooltip chart saat pointer move.
- Statistik app: proses berhenti menampilkan sampel nol.
- Deploy sukses, deploy gagal, rollback, uji koneksi Tailscale.
- Logout ke login.
- Mobile: menu lewat bar bawah, Escape menutup, bar bawah tidak menutup baris terakhir, tabel menjadi blok, toggle tema di shell.
- Gate `:hover`: 0 selector di luar media `(hover: hover) and (pointer: fine)`.

Perbaikan yang dilakukan selama verifikasi:

- Pemisah breadcrumb dinaikkan dari `--line-2` ke `--dim` agar teks `/` lulus 4.5:1 di kedua tema.
- Wordmark, nodechip, dan tautan `Lihat jaringan` diberi target 44px.
- Topbar 390px: Menu dan Keluar menjadi tombol ikon 44px, wordmark tidak boleh melipat, sehingga tidak ada kontrol yang menyusut.
- Font dipindahkan dari `006-signal/fonts` ke `007-console/fonts` agar mockup benar-benar mandiri.

## Batas yang jujur

Ini mockup, bukan aplikasi produksi. Logs, Alerts, Deploy, dan statistik sudah punya alur klik penuh, tetapi datanya contoh dan tidak memanggil backend. Grafik memakai sampel contoh yang di-downsample untuk rentang panjang. Tailscale menampilkan keadaan tersambung dan aksi salin atau uji disimulasikan. Konsol meniru perilaku PTY, bukan PTY asli. Harness di bawah layar adalah alat navigasi mockup, bukan bagian produk, dan sengaja disembunyikan di ponsel.
