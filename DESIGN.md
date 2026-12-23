# DESIGN.md

Arah desain Portal App (`sketches/007-console`). Menggantikan arah blue-slate membulat di `006-signal` atas permintaan pemilik produk: gaya konsol developer infrastruktur (disiplin teknis setara Cloudflare Dashboard, Altare Console, dan Vercel Console) dengan mode ganda Gelap dan Terang.

> Design Read: konsol operasi server mandiri untuk operator Android/Termux (1 sampai 3 pengguna), bahasa visual teknis Infra-Ops bertepi tajam dan padat informasi, dial ENERGY 2 / RHYTHM 2 / MOTION 2.

## 1. Produk dan audiens

Portal App adalah panel kontrol server yang berjalan di Android lewat Termux + proot-distro. Dipakai 1 sampai 3 orang: pemilik server sebagai `admin`, sisanya `operator` atau `viewer`.

Konteks pakai: HP atau laptop, baik malam hari di kamar maupun siang hari di kelas/kantor, untuk memeriksa proses, membaca log, deploy ulang, dan membuka konsol PTY. Karena dipakai lintas kondisi cahaya, panel menyediakan mode **Gelap** (default) dan **Terang** yang keduanya terverifikasi penuh.

## 2. Kepribadian

Presisi teknis seperti konsol infrastruktur developer. Bersih di mata, tenang, padat informasi, tanpa kosmetik AI.

- Permukaan netral murni (karbon-zinc di mode gelap, kertas-slate di mode terang), bukan biru-hijau keruh dan bukan ungu dashboard AI.
- Hirarki dibangun lewat garis rambut 1px (`--line`), kontras tipografi tabular, dan pengelompokan matriks menyatu, bukan tumpukan kartu gemuk bersudut besar.
- Aksi berisiko dan proses gagal langsung menonjol lewat kontras semantik dan penempatan di atas lipatan layar.

## 3. Dial

**ENERGY 2 / RHYTHM 2 / MOTION 2**

- **ENERGY 2**: kontras tajam dengan satu aksen fungsional tembaga-oranye infrastruktur (`--accent`), tanpa pelangi atau cahaya berpendar.
- **RHYTHM 2**: struktur matriks teknis yang rapi, dipatahkan secara sengaja oleh pita insiden penuh (*Perlu tindakan*) saat ada proses gagal start, strip telemetri menyatu 4 sel, dan tata letak dua kolom asimetris pada umpan operasional.
- **MOTION 2**: perpindahan state yang terasa hidup tanpa pamer: masuk halaman 180 ms, tekan tombol menyusut tipis, kartu proses terangkat 1px saat hover berkursor, toast dan palet perintah meluncur pendek, grafik beranimasi 550 ms saat data pertama tampil. Semua berhenti di `prefers-reduced-motion`. Nol denyut tanpa henti selain denyut skeleton saat memuat.

## 4. Palet (Dual-Theme: Gelap dan Terang)

Arah palet: **Infra Ops Carbon & Paper** dengan satu aksen **Infra Copper**. Terminal konsol tetap memakai permukaan gelap (`--term`) di kedua mode agar warna ANSI keluaran proses selalu terbaca konsisten. Permukaan gelap tidak hitam pekat dan permukaan terang tidak putih murni, dan teks utama dijaga di kisaran 14 sampai 16:1, agar pemantauan malam lama tidak silau sementara seluruh teks tetap lulus AA.

### 4.1 Token Warna

| Token | Gelap (Default) | Terang | Peran |
|---|---|---|---|
| `bg` | `#111318` | `#f1f3f6` | kanvas dasar aplikasi |
| `surf` | `#171a20` | `#fbfcfd` | panel utama, baris tabel, matriks |
| `surf-2` | `#1d2129` | `#edf0f4` | kontrol, kepala tabel, latar aktif |
| `surf-3` | `#262b35` | `#e2e7ee` | umpan balik hover/tekan kedua |
| `term` | `#101216` | `#14171d` | kanvas konsol PTY dan blok manifest |
| `line` | `#2b313c` | `#d3dae3` | garis pembagi struktural 1px |
| `line-2` | `#6b7686` | `#5f6b7c` | tepi kontrol interaktif (>= 3:1) |
| `text` | `#e6e9ee` | `#1a2029` | teks utama dan angka metrik |
| `muted` | `#b4bcc8` | `#414b5a` | teks sekunder dan label kolom |
| `dim` | `#9aa5b4` | `#556273` | metadata, cap waktu, bantuan isian |
| `accent` | `#e07f3a` | `#ad4a08` | aksi utama, penanda aktif 2px, fokus |
| `accent-ink` | `#180c02` | `#ffffff` | teks di atas tombol utama beraksen |
| `accent-bg` | `#2a1c10` | `#fbeadd` | latar lembut informasi/item terpilih |
| `ok` | `#45b183` | `#176f4a` | proses jalan, healthcheck sehat |
| `ok-bg` | `#12271d` | `#e2f1e8` | latar status sehat |
| `warn` | `#dfb83e` | `#8a5800` | peringatan ambang disk/koneksi |
| `warn-bg` | `#29220e` | `#faf0da` | latar peringatan |
| `crit` | `#e8736f` | `#b02a2a` | proses gagal/berhenti, aksi merusak |
| `crit-bg` | `#2d1719` | `#fae7e7` | latar insiden dan kesalahan |
| `chart-cpu` | `#e07f3a` | `#b9540a` | seri CPU pada grafik |
| `chart-ram` | `#6fa3dc` | `#2c66c4` | seri RAM pada grafik |
| `chart-rx` | `#45b183` | `#147a50` | seri trafik jaringan masuk |
| `chart-tx` | `#b18fd6` | `#7447c4` | seri trafik jaringan keluar |

### 4.2 Kontras Terukur (WCAG 2.x, teks normal >= 4.5:1, batas kontrol >= 3.0:1)

| Pasangan | Rasio Gelap | Rasio Terang | Status |
|---|---|---|---|
| `text / bg` | 15.27 | 14.73 | Lulus AAA |
| `text / surf` | 14.32 | 15.94 | Lulus AAA |
| `muted / surf` | 9.10 | 8.59 | Lulus AAA |
| `dim / surf-2` | 6.46 | 5.43 | Lulus AA |
| `dim / surf-3` | 5.69 | 5.00 | Lulus AA |
| `accent / surf` | 6.03 | 5.44 | Lulus AA |
| `accent-ink / accent` | 6.65 | 5.59 | Lulus AA |
| `ok / surf` | 6.53 | 6.00 | Lulus AA |
| `warn / surf` | 9.18 | 5.88 | Lulus AA |
| `crit / surf` | 5.90 | 6.37 | Lulus AA |
| `line-2 / surf` | 3.78 | 5.27 | Lulus non-teks |
| `line-2 / surf-2` | 3.50 | 4.73 | Lulus non-teks |

Seluruh pasangan teks termasuk `dim` di atas `surf-3` melampaui ambang 4.5:1 di kedua tema. Warna hijau, kuning, dan merah dikhususkan untuk status nyata, bukan dekorasi.

## 5. Tipografi

- **Lexend** (400, 500, 600), dibundel lokal di `fonts/lexend-latin.woff2`. Ukuran dasar `14px` (`0.875rem`, skalabel lewat `rem` hingga zoom 200% tanpa terpotong) dengan `line-height: 1.5` agar kepadatan tabel dan kartu setara konsol developer modern tanpa terasa sesak.
- Monospace sistem (`ui-monospace`, `Cascadia Mono`, `Consolas`) dipakai terarah untuk keluaran konsol PTY, baris log mentah, hash commit, endpoint/port teknis (`:3001`, `/root/apps/...`), dan JSON manifest. Judul, navigasi, dan teks penjelasan tetap memakai Lexend.
- Semua angka metrik memakai `font-variant-numeric: tabular-nums`.
- Teks metadata terkecil `12px` (`0.75rem`), termasuk label navigasi bawah dan lencana hitungan. Isian formulir di ponsel memakai `1rem` agar browser tidak memperbesar layar sendiri saat fokus.
- Tidak ada teks huruf kapital dengan spasi huruf renggang berlebihan.

### 5.1 Ikon

- Satu keluarga tunggal: **Material Symbols Outlined**, dibundel lokal di `fonts/material-symbols-outlined.ttf`. Nol ketergantungan jaringan, nol emoji dekoratif.
- Ikon ditulis sebagai ligature `<span class="ms" aria-hidden="true">nama_ikon</span>` berukuran 18px di dalam tombol/navigasi dan 20px pada kontrol ikon tunggal yang wajib memiliki `aria-label`.
- Relevansi ikon fungsional:
  - Navigasi & shell: `dashboard` (Overview), `monitoring` (Statistik gabungan), `query_stats` (Statistik per app), `add_box` (Buat app), `cloud_upload` (Deploy), `receipt_long` (Logs), `notifications` (Alerts), `group` (Pengguna), `person_add` (Buat pengguna), `menu`, `close`, `arrow_back`.
  - Tema & tampilan: `dark_mode` dan `light_mode` (sakelar tema Gelap/Terang), `view_list` dan `grid_view` (sakelar tampilan tabel atau kartu pada daftar Apps).
  - Operasi proses & form: `terminal` (Buka konsol), `play_arrow` (Nyalakan), `stop_circle` (Hentikan SIGTERM), `restart_alt` (Mulai ulang), `keyboard` (Kirim Ctrl+C), `delete_sweep` (Bersihkan layar konsol), `search` (Filter), `power_settings_new` (Aktifkan/nonaktifkan akun), `login`, `logout`, `add`, `save`, `autorenew`, `content_copy`, `done_all`, `expand_more`, `wifi_tethering`, `error`, `check_circle`.
  - Pilihan ikon app (opsional di manifest): `badge`, `point_of_sale`, `database`, `chat`, `public`, `inventory_2`, `school`, `analytics`, `api`, `settings`. Kosong berarti memakai indikator titik status (`ok` penuh saat jalan, `crit` berongga saat berhenti, `crit` penuh saat gagal).

### 5.2 Statistik dan Pertanyaan Grafik

Setiap grafik wajib memiliki judul berupa pertanyaan/konteks operasional yang dijawabnya, bukan label kabur:

- **Overview & halaman Statistik (`#stats`)**: membaca gabungan seluruh sistem dan app (contoh: *Beban jaringan masuk dan keluar host*, rentang 1 jam sampai 1 tahun, sortir sumbu Jam/Hari/Mingguan, legenda menyebut nilai sampel terakhir, tooltip aktif lewat hover kursor maupun ketukan layar sentuh).
- **Halaman Statistik app (`#app-stats`)**: membaca satu app yang dipilih lewat pemilih atau tautan baris/kartu app (*Pemakaian CPU dan RAM proses*, *Trafik jaringan proses*). App yang sedang berhenti menampilkan sampel nol secara jujur.
- **Pustaka grafik**: Chart.js dibundel lokal di `static/vendor/` (versi dan checksum tercatat di `static/vendor/README.md`) dan dimuat malas hanya di halaman bergrafik, jadi nol ketergantungan jaringan tetap berlaku. Tooltip mengikuti kursor dan sentuhan, legenda bisa diklik untuk menyembunyikan seri, seri RAM dan trafik keluar dibedakan pola garis putus-putus selain warna, dan CPU persen dengan RAM MB memakai sumbu ganda agar tidak saling menenggelamkan.
- **Palet perintah**: tombol Cari atau lompat di topbar dan pintasan Ctrl+K (Cmd+K di macOS) membuka daftar halaman dan app yang bisa disaring, dijelajahi dengan tombol panah, dan dibuka dengan Enter. Di ponsel tombolnya menyusut menjadi ikon 44px.
- **Sidebar berkategori dan menetap**: navigasi terpisah dari halaman utama dan tidak ikut diganti saat pindah halaman; yang berubah hanya isi utama, breadcrumb, dan penanda aktif. Kategorinya Ringkasan (Overview), Aplikasi (Proses, Buat app, Deploy, Statistik app), Monitoring (Statistik host, Network, Node, Logs, Alerts), Administrasi (Pengguna, Buat pengguna, Audit Trail), lalu Konsol cepat per app. Halaman Proses adalah manajer proses gaya PM2, Network memuat Tailscale dan peta port, Node memuat meter pemakaian dan identitas perangkat.

## 6. Bentuk, garis, tata ruang, dan responsivitas

- **Sudut lembut ala konsol hosting**: `12px` untuk panel, kartu metrik, dan dialog, `8px` untuk tombol, input, pemilih, dan item navigasi, `6px` untuk tag. Bentuk bulat penuh untuk pill status, chip simpul, avatar, dan trek sakelar. Bahasa visualnya meminjam struktur konsol Altare, penekanan status Cloudflare, dan ketenangan border tipis Vercel, dengan aksen tembaga dan source tetap milik StatMon.
- **Kartu metrik terpisah**: metrik utama di Overview disajikan sebagai kartu-kartu berjarak 12px dengan border tipis dan bayangan sangat lembut, seperti kartu CPU/Memory/Requests di konsol hosting. Angka besar, satuan kecil, keterangan ambang di bawahnya.
- **Tampilan ganda daftar App**: operator bisa memilih mode **Tabel** (padat untuk memindai banyak port/proses sekaligus) atau **Kartu** (dengan sparkline per proses) langsung di Overview.
- **Tiga tahap responsif nyata**:
  1. Desktop (`> 1080px`): rail kiri tetap `240px` di atas latar halaman, topbar lengket tembus cahaya `56px` dengan pencarian lebar di tengah, grid multi-kolom penuh selebar 1280px.
  2. Tablet / laptop ringkas (`681px` sampai `1080px`): rail off-canvas berlabel `Menu`, grid konten beradaptasi menjadi 2 kolom proporsional tanpa ruang melar atau berhimpitan.
  3. Ponsel (`<= 680px`): satu kolom penuh tanpa geser samping, tabel berubah menjadi baris kartu berlabel, ditambah **bar navigasi bawah melayang** (`Overview`, `Logs`, `Alerts`, `Deploy`, `Menu`) berbentuk panel membulat di atas ruang aman bawah sehingga tidak pernah menutupi tombol atau baris terakhir.
- Tap target minimal `44x44px` dengan jarak antar target minimal `6px`. Di layar `<= 680px`, tombol Menu dan Keluar menjadi ikon 44px saja dan wordmark tidak boleh melipat, agar breadcrumb, status simpul, dan sakelar tema tetap muat tanpa kontrol yang menyusut.

## 7. Motif identitas

**Infra Scope Bar & 2px Copper Rule**: topbar menampilkan jejak konteks bergaya infrastruktur (`portal / pixel-7 / <layar-aktif>`) berdampingan dengan status simpul Tailscale, sementara garis vertikal tembaga `2px` (`--accent`) menandai tepat satu rute aktif di navigasi.

## 8. Aturan turunan wajib

- Nol karakter em dash di seluruh teks antarmuka maupun dokumentasi desain ini.
- Nol gradien latar, nol glassmorphism berlapis, nol glow dekoratif, nol emoji.
- Sakelar tema Gelap/Terang bekerja seketika di layar Login maupun Shell utama, menyimpan pilihan di `localStorage`, dan menjaga seluruh kontras lulus WCAG AA di kedua mode.
- Isian wajib memakai bintang merah `*` sesudah label beserta `required` dan `aria-required="true"` (tanpa mengulang kata "wajib" di label).
- Hover hanya aktif di `@media (hover: hover) and (pointer: fine)`; layar sentuh memakai `:active` dan `:focus-visible`.
- Semua angka pada mockup diberi penanda jelas `data contoh`.
- Setiap layar data memiliki state kosong, memuat, dan gagal yang menjelaskan penyebab serta langkah berikutnya.

## 9. Alasan keputusan (R-31)

| Keputusan | Alasan satu kalimat |
|---|---|
| Mode ganda Gelap dan Terang | Operator memantau server malam hari di kamar maupun siang hari di luar ruangan, sehingga kedua mode wajib tersedia dan terbaca penuh. |
| Netral karbon-zinc & kertas-slate | Menghilangkan kesan kusam kehijauan dari palet lama agar angka, kode status, dan grafik terbaca jernih seperti konsol Cloudflare dan Vercel. |
| Satu aksen Infra Copper | Warna tembaga-oranye memberi penanda fokus yang tegas di atas permukaan netral tanpa bertabrakan dengan merah gagal atau hijau jalan. |
| Sudut 8px / 6px / 4px | Sudut kecil yang presisi membedakan alat kerja rekayasa server dari kartu aplikasi konsumen yang membulat lebar. |
| Strip metrik bersekat 1px | Menyatukan empat pembacaan host dalam satu pita bersekat mengurangi kebisingan kotak dan mempercepat pemindaian mata. |
| Sakelar Tabel dan Kartu pada Apps | Tabel memudahkan perbandingan cepat port, CPU, dan RAM sejajar, sedangkan kartu memperlihatkan tren sparkline tiap proses. |
| Breadcrumb konteks di topbar | Menunjukkan host (`pixel-7`), lingkungan (`debian`), dan layar aktif dalam satu baris sehingga operator selalu tahu server mana yang dikendalikan. |
| Kanvas terminal tetap gelap di kedua tema | Keluaran proses ANSI dirancang untuk latar gelap, sehingga menjaga konsol tetap gelap mencegah warna log memudar saat mode terang aktif. |
| Lexend 14px berbasis `rem` | Menjaga bentuk huruf terbuka yang mudah dibaca di HP sekaligus memuat lebih banyak kolom teknis dan mendukung perbesaran teks 200%. |
| Bar bawah 4 item + tombol Menu di HP | Empat layar pemantauan tersering terjangkau satu jempol, sementara layar kelola tetap rapi di dalam menu berlabel tanpa memadati layar sempit. |
| Menu dan Keluar berupa ikon saja di HP | Keduanya tetap berukuran 44px tanpa mengorbankan wordmark, breadcrumb, status simpul, dan sakelar tema pada lebar 390px. |
