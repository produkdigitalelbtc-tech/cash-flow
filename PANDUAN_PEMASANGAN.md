# Panduan Pemasangan & Penggunaan: SMART CASH FLOW

Panduan langkah demi langkah memasang aplikasi **SMART CASH FLOW** (Google Sheets + Google Apps Script + Google Drive + Google Gemini AI + WhatsApp Business Cloud API) dari nol hingga siap dipakai di HP dan komputer.

---

## Ringkasan 3 Berkas Inti
Anda hanya perlu menyalin 3 file berikut ke Google Apps Script:
1. `setup.gs` — Membuat 4 tab database (`Transaksi`, `MasterKategori`, `Pengaturan`, `LogWebhook`) dan folder Google Drive `SMART CASH FLOW`.
2. `code.gs` — Otak backend: Web App, Webhook WhatsApp Business Cloud API, AI/OCR Google Gemini, Google Drive, perhitungan 3 saldo terpisah, dan laporan.
3. `index.html` — Tampilan Dashboard Web App responsif (HP, Tablet, Desktop) lengkap dengan grafik, koreksi data, dan ekspor PDF/Excel.

---

## Langkah 1: Siapkan Google Sheets & Google Apps Script
1. Buka [Google Sheets](https://sheets.google.com) dan buat spreadsheet baru, beri nama: **`SMART CASH FLOW`**.
2. Di menu atas, klik **Extensions (Ekstensi) → Apps Script**.
3. Di editor Apps Script:
   - Klik file `Code.gs` bawaan, hapus seluruh isinya, lalu tempel seluruh isi file **`code.gs`** dari folder projek ini. (Boleh tetap bernama `Code.gs` atau ubah ke `code.gs`).
   - Klik ikon **`+` (Add a file) → Script**, beri nama **`setup`**, lalu tempel seluruh isi file **`setup.gs`**.
   - Klik ikon **`+` (Add a file) → HTML**, beri nama **`index`** (persis huruf kecil `index`), lalu tempel seluruh isi file **`index.html`**.
4. Klik ikon **Simpan (Ctrl + S)**.

---

## Langkah 2: Jalankan Inisialisasi Database (`setupDatabase`)
1. Buka tab **`setup.gs`** di editor Apps Script.
2. Pada dropdown fungsi di bilah atas, pilih **`setupDatabase`**.
3. Klik **Run (Jalankan)**.
4. Saat muncul jendela izin akses Google (*Authorization required*):
   - Klik **Review permissions** → pilih akun Google Anda → klik **Advanced (Lanjutan)** → klik **Go to ... (unsafe)** → klik **Allow (Izinkan)**.
5. Tunggu hingga muncul log **`SETUP SMART CASH FLOW BERHASIL!`**.
6. Periksa Google Sheets Anda: sekarang sudah ada 4 tab rapi (`Transaksi`, `MasterKategori`, `Pengaturan`, `LogWebhook`) dan di Google Drive Anda sudah terbuat folder **`SMART CASH FLOW`** berisi subfolder `Kantor`, `Pribadi`, dan `Kegiatan`.

> **Catatan Safe Migration:** Fungsi `setupDatabase()` aman dijalankan ulang kapan saja jika suatu saat ada pembaruan versi—data riil Anda tidak akan dihapus atau tertimpa.

---

## Langkah 3: Dapatkan Google Gemini API Key (AI & OCR Gratis)
1. Buka [Google AI Studio](https://aistudio.google.com/apikey) dan login dengan akun Google Anda.
2. Klik **Create API key**, lalu salin kunci API yang dihasilkan (`AIzaSy...`).
3. Simpan kunci ini untuk dimasukkan pada Langkah 5 (*Script Properties*).

---

## Langkah 4: Deploy Web App (Mendapatkan URL Dashboard & Webhook)
1. Di pojok kanan atas editor Apps Script, klik **Deploy → New deployment**.
2. Klik ikon roda gigi di samping *Select type*, pilih **Web app**.
3. Atur konfigurasi berikut:
   - **Description:** `SMART CASH FLOW v1.0`
   - **Execute as:** `Me` (Akun Google Admin Anda)
   - **Who has access:** `Anyone` *(Wajib dipilih `Anyone` agar server Meta WhatsApp Cloud API dapat mengirimkan webhook pesan masuk ke `doPost`. Jangan khawatir—Dashboard Web tetap terkunci oleh **PIN Admin**, dan Webhook tetap terkunci hanya memproses **1 Nomor WhatsApp Admin** Anda!)*
4. Klik **Deploy**, lalu salin **Web app URL** yang berakhiran `/exec`.
   - URL ini adalah alamat **Dashboard Web App** (bisa dibuka di HP & laptop) sekaligus **Callback URL Webhook WhatsApp**.

> **Penting setiap kali ada perubahan kode di masa depan:** Klik **Deploy → Manage deployments → ikon Pensil (Edit) → Version: New version → Deploy** agar URL Web App tidak berubah dan perubahan langsung aktif.

---

## Langkah 5: Isi Pengaturan Rahasia (`Script Properties`)
Semua kunci rahasia disimpan aman di luar kode program:
1. Di menu sebelah kiri editor Apps Script, klik ikon roda gigi **Project Settings (Setelan Proyek)**.
2. Gulir ke bawah ke bagian **Script Properties**, klik **Add script property** dan masukkan satu per satu:

| Property (Nama Kunci) | Contoh Nilai | Keterangan |
| :--- | :--- | :--- |
| `ADMIN_PIN` | `849201` | PIN rahasia untuk login Dashboard Web App (ganti dari default `123456`). |
| `ADMIN_WA_NUMBER` | `6281234567890` | Nomor WhatsApp pribadi Anda sebagai 1 Admin (awali `62`, tanpa `+` atau spasi). |
| `GEMINI_API_KEY` | `AIzaSy...` | API Key gratis dari Google AI Studio (Langkah 3). |
| `FONNTE_TOKEN` | `abc123XYZ...` | **JALUR MUDAH (Tanpa Facebook/Meta):** Token Device dari dashboard Fonnte (Langkah 6A). |
| `WA_VERIFY_TOKEN` *(opsional)* | `scf_rahasia_2026` | Hanya diperlukan jika memilih jalur resmi Meta Developer (Langkah 6B). |
| `WA_PHONE_NUMBER_ID` *(opsional)* | `123456789012345` | Hanya diperlukan jika memilih jalur resmi Meta Developer (Langkah 6B). |
| `WA_ACCESS_TOKEN` *(opsional)* | `EAAG...` | Hanya diperlukan jika memilih jalur resmi Meta Developer (Langkah 6B). |
| `GEMINI_MODEL` *(opsional)* | `gemini-2.5-flash` | Kosongkan saja untuk memakai default `gemini-2.5-flash`. |

3. Klik **Save script properties**.

---

## Langkah 6A (REKOMENDASI MUDAH): Hubungkan WhatsApp via Fonnte (Tanpa Facebook / Meta — 5 Menit Jadi!)
Jika Anda **tidak ingin repot dengan akun Facebook / Meta Developer**, ikuti 5 langkah cepat ini:

1. Buka **[fonnte.com](https://fonnte.com)** → daftar akun menggunakan email & nomor HP Anda, lalu login.
2. Masuk ke menu **Device → Add Device** → masukkan 1 nomor WA yang akan dijadikan nomor bot → klik **Connect** lalu **scan QR Code** dari aplikasi WhatsApp di HP (sama persis seperti login WhatsApp Web).
3. Di daftar Device yang sudah berstatus *Connected*:
   - Klik tombol **Token** → salin tokennya, lalu masukkan ke Script Property **`FONNTE_TOKEN`** di Google Apps Script (Langkah 5).
   - Pastikan Script Property **`ADMIN_WA_NUMBER`** berisi nomor WA pribadi Anda (contoh `6281234567890`).
4. Klik tombol **Edit** pada Device Anda di Fonnte:
   - Pada kolom **Webhook URL**, tempel **Web app URL** (`/exec`) dari Langkah 4.
   - Klik **Save / Update**.
5. **Langsung Tes:** Dari WA pribadi Anda, kirim chat **`SALDO`** atau **`Kantor beli kopi rapat 50rb`** ke nomor WA bot yang Anda scan di Fonnte → dalam beberapa detik bot otomatis membalas konfirmasi & transaksi langsung masuk ke Dashboard!

> **Tips Hemat & Gratis untuk Foto/PDF Nota:** Jika Anda memakai paket gratis Fonnte yang belum mendukung pengiriman gambar masuk lewat webhook, pesan **teks WA** tetap 100% lancar via Fonnte—sedangkan untuk **foto struk / file PDF**, cukup tekan tombol hijau **"+ Catat Cepat AI"** di Dashboard Web App HP Anda (100% gratis, langsung jepret kamera HP, dibaca AI Gemini, dan tersimpan rapi ke Google Drive!).

---

## Langkah 6B (OPSIONAL / RESMI): Hubungkan WhatsApp Business Cloud API (Meta Developer)
1. Buka [Meta for Developers](https://developers.facebook.com/) → klik **My Apps → Create App → Other → Business**.
2. Tambahkan produk **WhatsApp** ke aplikasi Anda.
3. Masuk ke menu **WhatsApp → API Setup**:
   - Salin **Phone number ID** → masukkan ke Script Property `WA_PHONE_NUMBER_ID`.
   - Untuk uji coba awal, Anda bisa memakai *Temporary Access Token* & menambahkan nomor HP Anda di daftar *To (Manage phone number list)*.
   - **Untuk pemakaian harian permanen (agar token tidak kedaluwarsa tiap 24 jam):** Buka **Meta Business Settings → Users → System Users**, buat System User (peran Admin), assign aplikasi WhatsApp Anda, lalu klik **Generate New Token** dengan izin `whatsapp_business_messaging` & `whatsapp_business_management`. Masukkan token permanen tersebut ke Script Property `WA_ACCESS_TOKEN`.
4. Masuk ke menu **WhatsApp → Configuration** di Meta Developer:
   - Klik **Edit** pada bagian **Webhook**.
   - **Callback URL:** Tempel **Web app URL** (`/exec`) dari Langkah 4.
   - **Verify token:** Masukkan teks yang persis sama dengan Script Property `WA_VERIFY_TOKEN` Anda.
   - Klik **Verify and save**.
   - Setelah terverifikasi, klik **Manage** pada *Webhook fields*, lalu centang/Subscribe bagian **`messages`**.

---

## Langkah 7: Cara Pemakaian Sehari-hari

### A. Mencatat & Cek Saldo via WhatsApp
Cukup kirim pesan dari nomor WA Admin Anda ke nomor WhatsApp Business Cloud API Anda:
- **Keuangan Kantor:**
  - `"Kantor terima pembayaran klien proyek web 12jt"`
  - `"Kantor beli tinta printer dan kertas A4 275rb"`
- **Keuangan Pribadi:**
  - `"Pribadi makan siang 45rb"`
  - `"Pribadi dapat bonus 1.5jt"`
- **Keuangan Kegiatan / Kepanitiaan:**
  - `"Kegiatan HUT RI terima sponsor 3jt"`
  - `"Kegiatan Gathering Akhir Tahun bayar DP villa 2.5jt"`
- **Kirim Foto Nota / Struk / File PDF:**
  - Langsung kirim foto struk atau dokumen PDF (boleh disertai caption seperti `"Kantor beli kopi rapat"` atau tanpa caption sama sekali—AI Gemini otomatis membaca isi nota, menyimpan file ke folder Google Drive `SMART CASH FLOW / [Kas] / YYYY-MM`, mencatat transaksi, dan membalas konfirmasi + saldo terbaru).
- **Perintah Cepat WhatsApp:**
  - Ketik **`SALDO`** → Bot membalas saldo terpisah Kantor, Pribadi, Kegiatan, Rekap Gabungan, serta saldo per acara.
  - Ketik **`REKAP`** → Bot membalas rekap pemasukan & pengeluaran hari ini.
  - Ketik **`REKAP BULAN`** → Bot membalas rekap bulan berjalan.
  - Ketik **`BANTUAN`** → Menampilkan panduan singkat di WhatsApp.

### B. Memantau Dashboard, Koreksi & Cetak Laporan
1. Buka **Web app URL** di HP (bisa klik *Add to Home Screen* di Chrome/Safari agar tampil seperti aplikasi native!) atau di Laptop.
2. Masukkan **`ADMIN_PIN`** Anda.
3. Buka menu **Pengaturan & WA** untuk:
   - Mengisi **Saldo Awal** masing-masing kas (Kantor, Pribadi, Kegiatan).
   - Menambah kategori khusus sesuai kebutuhan Anda.
   - Menggunakan fitur **Uji Simulasi Pesan WhatsApp** untuk langsung mengetes kecerdasan AI Gemini sebelum/sesudah menyambungkan Meta Webhook.
4. Buka menu **Riwayat & Koreksi** jika ingin melihat bukti foto/PDF Google Drive atau merevisi salah ketik nominal/kategori.
5. Buka menu **Laporan & Ekspor** untuk melihat laporan Harian, Bulanan, Tahunan, Rentang Tanggal, per Kategori, per Jenis Keuangan, lalu unduh langsung sebagai **PDF** atau **Excel (.xlsx)**.

---

## Troubleshooting Cepat
- **Webhook gagal verifikasi di Meta:** Pastikan Web App sudah di-deploy dengan akses **`Anyone`** dan nilai `WA_VERIFY_TOKEN` di Meta persis sama dengan di Script Properties.
- **Pesan WA tidak dibalas bot:** Cek tab **`LogWebhook`** di Google Sheets untuk melihat alasan persisnya (misal format `ADMIN_WA_NUMBER` belum diawali `62`, atau token WA kedaluwarsa).
- **Preview bukti Drive meminta akses:** Pastikan browser yang Anda pakai membuka Dashboard sedang login dengan akun Google yang sama dengan pemilik Google Sheets/Drive (demi keamanan, file bukti nota disimpan privat di Google Drive Anda).

