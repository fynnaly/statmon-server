---
name: branch-release-workflow
description: Aturan pemisahan branch master (produksi), dev (uji coba/staging), dan branch kerja lainnya, lengkap dengan alur PR otomatis (<branch> -> dev -> master) dan gerbang kebersihan UI produksi. Gunakan setiap kali agent mulai membuat fitur, memperbaiki bug, membuat branch, atau menyiapkan rilis.
---

# Branch & Release Workflow (`*` -> `dev` -> `master`)

## 1. Peran Masing-Masing Branch

| Branch | Peran | Aturan Ketat |
|---|---|---|
| **`master`** | **Produksi** | Dilarang commit/push langsung. Hanya menerima merge dari Pull Request `dev -> master`. Wajib bebas dari tampilan uji coba, mockup, preview/referensi UI (`Referensi`, `State UI`, `data contoh`, debug harness). |
| **`dev`** | **Staging & Uji Coba** | Lingkungan integrasi untuk mencoba fitur baru tanpa mengganggu `master`. Boleh menguji fitur eksperimental sementara, tetapi wajib dibersihkan sebelum PR `dev -> master`. |
| **Branch lain (`feat/*`, `fix/*`, dll.)** | **Branch Kerja Harian** | Dibuat dari `dev`. Apa pun nama branch selain `master` dan `dev`, saat di-push akan otomatis membuka PR siap-merge ke **`dev`**. |

---

## 2. Alur Otomatis GitHub Actions

Workflow berada di `.github/workflows/branch-pr-flow.yml`:

1. **Push ke branch selain `master` / `dev`:**
   - Menjalankan CI test suite (`pytest`).
   - Otomatis membuka Pull Request **`<branch> -> dev`** (ready for review, bukan draft) jika belum ada PR terbuka untuk branch tersebut.
2. **Push / Merge ke `dev`:**
   - Menjalankan CI test suite (`pytest`).
   - Jika `dev` memiliki commit baru di depan `master`, otomatis membuka Pull Request **`dev -> master`** (jika belum ada PR `dev -> master` yang terbuka).
3. **Pull Request ke `master` (Production Purity Gate):**
   - Menjalankan seluruh `pytest`.
   - Memblokir merge jika ditemukan artefak uji coba di `frontend/` (misalnya `Referensi`, `State UI`, `#/states`, `states.js`, `data contoh`, `harness`) atau file sensitif (`.env`, `*.db`).

---

## 3. Aturan Wajib untuk Coding Agent

1. **Cek branch aktif sebelum menulis kode:**
   ```bash
   git branch --show-current
   ```
   - Jika sedang di `master`, **JANGAN** commit langsung. Pindah ke `dev` lalu buat branch baru:
     ```bash
     git checkout dev && git pull origin dev
     git checkout -b feat/<nama-fitur>
     ```
2. **Penamaan branch bebas selain `master`/`dev`:**
   - Disarankan `feat/<topik>`, `fix/<topik>`, atau `chore/<topik>`, tetapi nama apa pun selain `master` dan `dev` tetap otomatis diarahkan ke PR `-> dev`.
3. **Pisahkan kode uji coba dari kode produksi:**
   - Jangan pernah menambahkan halaman referensi/preview komponen (seperti `Referensi -> State UI`) ke menu navigasi produksi (`frontend/static/js/router.js`).
   - Mockup/referensi desain hanya boleh berada di `sketches/`, bukan di `frontend/`.
   - Jika butuh menguji perilaku sementara di `dev`, pastikan dihapus atau dinonaktifkan sebelum PR `dev -> master`.
4. **Verifikasi lokal sebelum push:**
   - Jalankan `pytest -v` dan pastikan seluruh test (termasuk `test_frontend_hardening.py`) lulus `0 failed`.
