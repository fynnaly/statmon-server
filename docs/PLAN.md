# Rencana Pembangunan
> By Fynnaly

## Pendahuluan

Website ini dibangun untuk memudahkan untuk mengatur server HP menggunakan termux dengan proot-distro layaknya kontrol panel server. Dengan ini, pengembangan kontrol panel server dapat berupa:

### 1. Melihat statistik suatu app:
Apa itu app? App adalah suatu kata lain dimana ada folder baru misalkan berada di root atau main yang otomatis akan terdeteksi sebagai app. Rencananya akan berbasis Manifest.json atau file custom yang berisi judul app, deksipsi app, author siapa, dan sebagainya. Nama app bisa berganti dan menyesuaikan pembaharuan.

Lalu, mengenai statistik. Fitur fitur yang mungkin ada pada aplikasi website ini adalah melihat statistik yang sudah berlalu (minimal 1 tahun) dengan logs yang minimal untuk antisipati ukuran setiap lognya kecil dan dapat untuk 'reuse'. Dengan ini, bisa melihat dan pantau bahwa ada lonjakan atau tidak.

### 2. Fitur console:
Dimana bisa menjalankan console dan memberikan input/output secara real-time didalam website. Dengan ini tidak perlu membuka SSH dengan terminal. Namun console ini saya terdapat bug atau memikirkan bug/masalah yang akan terjadi yaitu:
1. Pertama, output/input yang tidak akan *Synchronize*, misalkan ketika sudah masuk-kan input diweb, maka otomatis masuk ke terminal didalam server sana, nah apakah output akan muncul di web juga atau tidak.
2. Fitur stop, secara umum mematikan suatu program adalah dengan CTRL + C, namun tidak akan bekerja dalam web. 
> Semua disini bisa ditambahkan saat pembuatan atau saat deploying.

## Fitur:

1. Console
2. Membuat App dan manifest.json secara otomatis dan form pembuatan dan menyimpan ke manifest.json
3. Sidebar memiliki sub-kategori yang dipisahkan.

Contoh:
Kategori 'Deployment'
    - ada Overview
    - History 
    - Preview
    - Dan sebagainiya

Kategori 'Logs'
    - Logs semua, Bisa sortir dari logs server, app, error, dan sebagainya.

Kategori 'Alerts'
    - Peringatan misalkan ada error secara internal, internet, tidak ada koneksi, penyimpanan penuh.

Dan masih banyak kategori lain.