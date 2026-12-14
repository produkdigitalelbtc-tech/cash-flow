# Panduan Pemasangan & Penggunaan: SMART CASH FLOW (v2.1)

Panduan singkat memasang aplikasi **SMART CASH FLOW** (**Catat Cepat AI + Google Gemini + Google Sheets + Google Drive + Vercel**) dari nol hingga siap dipakai di HP dan komputer — **100% gratis, tanpa integrasi WhatsApp/Meta/Fonnte**.

---

## Ringkasan 3 Berkas Inti
1. `setup.gs` — Inisialisasi database Google Sheets (`Transaksi`, `MasterKas`, `MasterKategori`, `Pengaturan`) dan folder Google Drive `SMART CASH FLOW` (*Safe Migration*).
2. `code.gs` — Backend Google Apps Script: JSON API Router (untuk Vercel & Web App), Google Gemini AI/OCR (teks, foto nota, PDF), arsip Google Drive, manajemen buku kas dinamis (tambah/edit/hapus), isolasi saldo, dan laporan.
3. `index.html` — Antarmuka Web App responsif HP/tablet/desktop (juga dideploy ke Vercel).

---

## Langkah 1: Siapkan Google Sheets & Google Apps Script
1. Buka [Google Sheets](https://sheets.google.com) → buat spreadsheet baru bernama **`SMART CASH FLOW`**.
2. Klik **Ekstensi (Extensions) → Apps Script**.
3. Tempel 3 file dari folder projek Anda:
   - `Code.gs` ← isi `code.gs`
   - `setup.gs` (tambah Script) ← isi `setup.gs`
   - `index.html` (tambah HTML) ← isi `index.html`
4. Tekan **Ctrl + S** untuk menyimpan.

---

## Langkah 2: Jalankan Inisialisasi Database (`setupDatabase`)
1. Buka `setup.gs` → pilih fungsi **`setupDatabase`** → klik **Jalankan (Run)**.
2. Berikan izin akses Google Sheets & Drive (*Review permissions → Advanced → Go to ... → Allow*).
3. Tunggu hingga muncul log **`SETUP SMART CASH FLOW BERHASIL!`**.

> **Catatan Safe Migration:** Jika suatu saat ada update `code.gs`, Anda **tidak perlu** menjalankan `setupDatabase()` ulang — data transaksi & buku kas Anda 100% aman.

---

## Langkah 3: Pasang 2 Kunci Rahasia di `Properti Skrip`
Cukup **2 kunci** saja di **Setelan Project (ikon roda gigi kiri) → Properti Skrip**:

| Properti | Contoh Nilai | Keterangan |
| :--- | :--- | :--- |
| `ADMIN_PIN` | `12345` | PIN rahasia 1 Admin untuk login ke Dashboard Web App. |
| `GEMINI_API_KEY` | `AIzaSy...` | API Key gratis dari [aistudio.google.com/apikey](https://aistudio.google.com/apikey) untuk membaca teks, foto struk, & PDF nota. |
| `GEMINI_MODEL` *(opsional)* | `gemini-2.5-flash` | Kosongkan saja untuk memakai model default `gemini-2.5-flash`. |

Klik **Simpan properti skrip**.

---

## Langkah 4: Deploy Web App Google Apps Script
1. Klik **Terapkan (Deploy) → Deployment baru → Aplikasi web**.
2. Atur:
   - **Jalankan sebagai:** `Saya (Me)`
   - **Yang memiliki akses:** `Siapa saja (Anyone)` *(wajib agar frontend Vercel dapat berkomunikasi dengan backend; seluruh data tetap terkunci oleh `ADMIN_PIN`)*.
3. Klik **Terapkan**. *(Setiap kali memperbarui `code.gs`, cukup klik **Terapkan → Kelola deployment → ikon Pensil → Versi: Versi baru → Terapkan**).*

---

## Cara Pemakaian Sehari-hari
1. Buka aplikasi di **https://cash-flow-three-gold.vercel.app** (bisa klik *Tambahkan ke Layar Utama / Add to Home Screen* di HP agar terasa seperti aplikasi native!).
2. Login dengan **`ADMIN_PIN`** Anda.
3. **Catat Transaksi Super Cepat (Tombol Hijau `+ Catat Cepat AI`):**
   - Ketik santai: `"Kantor beli tinta printer 185rb"`, `"Pribadi makan siang 45rb"`, atau `"Kegiatan HUT RI terima sponsor 2jt"`.
   - Atau langsung klik **Jepret Kamera HP** / **Pilih Foto / PDF** untuk membaca struk/nota otomatis dengan AI Gemini dan menyimpannya ke Google Drive (`SMART CASH FLOW / [NamaKas] / YYYY-MM`).
4. **Kelola Buku Kas Dinamis:** Klik **`+ Kelola`** di Sidebar (atau menu **Pengaturan**) untuk menambah jenis buku kas baru, mengubah nama/saldo awal/warna, atau menghapus buku kas kosong.
5. **Riwayat, Koreksi & Laporan:** Saring transaksi, lihat preview bukti Drive, koreksi nominal/kategori, lalu unduh laporan resmi **PDF** atau **Excel (`.xlsx`)** di menu **Laporan & Ekspor**.
