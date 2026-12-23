# PRD: SMART CASH FLOW
**Sistem Pencatatan Keuangan Otomatis Berbasis WhatsApp & Dashboard Web App (1 Admin)**

> Dokumen ini disusun oleh **ZettBOT v4.1 (by Zettbos)** sebagai *Single Source of Truth* sebelum penulisan kode dimulai.

---

# ZONA ATAS: SPESIFIKASI KEBUTUHAN PRODUK (BLUEPRINT AWAL)

## 1. Nama Projek & Problem Statement
- **Nama Aplikasi:** SMART CASH FLOW
- **Masalah yang Diselesaikan:** Pencatatan arus kas harian untuk kebutuhan **Kantor**, **Pribadi**, dan **Kegiatan/Kepanitiaan** sering tercecer, lupa dicatat, nota fisik hilang, dan saldo antar-pembukuan tercampur. Membuka spreadsheet setiap kali ada pengeluaran juga tidak praktis saat sedang di lapangan.
- **Solusi & Tujuan Akhir:** Admin cukup mengirim pesan teks santai dan/atau foto/PDF nota melalui **WhatsApp**. Sistem secara otomatis membaca detail transaksi menggunakan AI/OCR (Google Gemini API), menyimpan bukti ke Google Drive, mencatat ke Google Sheets pada buku kas yang tepat, menghitung saldo secara terpisah, membalas konfirmasi ke WhatsApp, serta memperbarui grafik dan laporan di Dashboard Web App secara otomatis.

## 2. Peran Pengguna
- **Admin Tunggal (1 Orang Saja):**
  - Memiliki akses penuh atas seluruh fitur: kirim transaksi via WhatsApp, cek saldo/rekap via WhatsApp, melihat seluruh dashboard & laporan, melakukan koreksi/edit/hapus transaksi, mengelola saldo awal & kategori, serta mencetak/mengunduh laporan PDF & Excel.
  - **Tanpa proses verifikasi atau persetujuan (approval):** Setiap transaksi yang masuk langsung dicatat berstatus `Aktif` dan memperbarui saldo saat itu juga.
  - **Keamanan Akses:**
    - Sisi WhatsApp: Hanya memproses pesan dari **1 Nomor WhatsApp Admin** yang terdaftar di `Script Properties` (`ADMIN_WA_NUMBER`). Pesan dari nomor lain diabaikan otomatis.
    - Sisi Web App: Dilindungi **Layar Login PIN / Password Admin** yang diverifikasi di backend terhadap `Script Properties` (`ADMIN_PIN`).

## 3. Arsitektur & Lingkungan Kerja
- **Model Arsitektur:** **Monolith Ringkas (3 File Inti Google Apps Script + 1 Panduan)** sesuai pilihan pengguna agar proses pemasangan (*copy-paste*) cepat dan mudah dipahami:
  1. `code.gs` — Backend utama: Routing `doGet` (Webhook Verification Meta + Render Web App), `doPost` (Webhook WhatsApp Cloud API), Integrasi Google Gemini API (AI/OCR teks, foto, PDF), Upload Bukti Google Drive, API CRUD Transaksi (Search/Filter/Pagination murni backend), Perhitungan Saldo Terpisah & Rekap Gabungan, Generator Laporan, dan Autentikasi PIN.
  2. `setup.gs` — Inisialisasi & *Safe Migration* (idempoten, non-destruktif) untuk membuat tab Google Sheets, header kolom baku, folder utama Google Drive, data master kategori bawaan, serta data sampel awal (hanya jika sheet baru kosong).
  3. `index.html` — Antarmuka Web App lengkap (HTML + CSS + JavaScript) responsif untuk HP (Android/iOS), tablet, dan laptop/desktop, bergaya modern *fintech* sesuai referensi gambar pengguna.
  4. `PANDUAN_PEMASANGAN.md` — Panduan langkah demi langkah setup Google Sheets, Apps Script, Script Properties, Google Gemini API Key, Meta Developer (WhatsApp Business Cloud API Webhook), dan Deploy Web App.
- **Database Utama:** Google Sheets (terikat / *container-bound* dengan Google Apps Script).
- **Penyimpanan Bukti:** Google Drive (struktur folder otomatis: `SMART CASH FLOW / [Kantor|Pribadi|Kegiatan] / YYYY-MM`).
- **Mesin AI & OCR:** Google Gemini API (`gemini-2.5-flash` via REST `UrlFetchApp`, mendukung multimodal teks, foto nota JPG/PNG/WebP, dan dokumen PDF secara langsung dalam 1 panggilan). Dilengkapi *fallback parser* teks jika API sementara gagal merespons.
- **Integrasi Pesan:** WhatsApp Business Cloud API (Meta Graph API v21.0) via Webhook `doGet` & `doPost`.
- **Manajemen Rahasia (Zero Hardcoded Secrets):** Seluruh kredensial wajib disimpan di **Apps Script → Project Settings → Script Properties**:
  - `ADMIN_PIN`: PIN/Password login dashboard web.
  - `ADMIN_WA_NUMBER`: Nomor WA Admin format internasional tanpa tanda `+` (contoh: `6281234567890`).
  - `WA_ACCESS_TOKEN`: Permanent/System User Token WhatsApp Business Cloud API.
  - `WA_PHONE_NUMBER_ID`: Phone Number ID dari Meta Developer Dashboard.
  - `WA_VERIFY_TOKEN`: Token verifikasi webhook pilihan Admin.
  - `GEMINI_API_KEY`: API Key dari Google AI Studio.
  - `GEMINI_MODEL` *(opsional)*: Default `gemini-2.5-flash`.

## 4. Alur Kerja Aplikasi (User Flow)

### A. Alur Pencatatan Otomatis via WhatsApp
1. Admin mengirim pesan ke nomor bot WhatsApp:
   - **Teks saja:** *"Kantor beli kertas A4 2 rim 110rb"* atau *"Kegiatan HUT RI dapat donasi 2jt"* atau *"Pribadi makan siang 45000"*.
   - **Foto / PDF + Caption:** Kirim foto struk/nota atau file PDF disertai keterangan singkat (atau bahkan tanpa caption—AI membaca isi nota langsung).
2. Meta mengirim webhook `POST` ke URL Web App (`doPost`).
3. Backend memeriksa:
   - Apakah nomor pengirim cocok dengan `ADMIN_WA_NUMBER`? Jika tidak, abaikan.
   - Apakah `IdPesanWA` sudah pernah diproses (cek `CacheService` & sheet `LogWebhook`)? Jika sudah, abaikan (anti-duplikat).
4. Jika pesan berupa perintah cepat (`SALDO`, `REKAP`, `REKAP HARI INI`, `REKAP BULAN`, `BANTUAN`), sistem langsung menghitung data real-time dari Google Sheets dan membalas ke WhatsApp tanpa mencatat transaksi.
5. Jika pesan berupa transaksi:
   - Jika ada lampiran foto/PDF, sistem mengunduh media dari Meta Graph API dan menyimpannya ke folder Google Drive sesuai buku kas & bulan berjalan.
   - Sistem mengirim teks dan/atau file media (base64) ke Google Gemini API untuk mengekstrak JSON: `jenisKas` (`Kantor`/`Pribadi`/`Kegiatan`), `namaKegiatan`, `tipe` (`Pemasukan`/`Pengeluaran`), `kategori`, `nominal`, `tanggal`, dan `keterangan`.
   - Jika `jenisKas` tidak terdeteksi dari teks maupun gambar, otomatis memakai nilai default dari sheet `Pengaturan` (`DefaultJenisKas`, bawaan: `Pribadi`).
   - Menggunakan `LockService`, sistem menghasilkan kode sekuensial otomatis `SCF-YYYYMM-XXX` (`MAX + 1`), menyimpan baris baru ke sheet `Transaksi`, memanggil `SpreadsheetApp.flush()`, lalu mencatat `IdPesanWA` ke `LogWebhook`.
   - Sistem langsung mengirim pesan balasan WhatsApp berisi ringkasan transaksi tercatat, link bukti Drive (jika ada), dan **Sisa Saldo Terbaru** khusus untuk buku kas terkait.

### B. Alur Dashboard Web App (HP, Tablet, Desktop)
1. Admin membuka URL Web App → muncul layar Login PIN yang bersih.
2. Setelah PIN terverifikasi, masuk ke halaman **Dashboard Utama**:
   - Melihat **Kartu Saldo Utama** (Rekap Gabungan atau pilih cepat per kas) dan 3 kartu saldo terpisah (**Keuangan Kantor**, **Keuangan Pribadi**, **Keuangan Kegiatan**).
   - Melihat grafik tren pemasukan vs pengeluaran, komposisi kategori, dan daftar transaksi terbaru.
3. Admin berpindah menu (**Dashboard**, **Kas Kantor**, **Kas Pribadi**, **Kas Kegiatan**, **Riwayat & Koreksi**, **Laporan & Ekspor**, **Pengaturan**) secara instan (0 detik loading ulang berkat *Client-Side In-Memory Caching*, ditambah tombol **Refresh Data** untuk sinkronisasi paksa dari pesan WA terbaru).
4. Di menu **Riwayat & Koreksi**, Admin dapat mencari transaksi, menyaring berdasarkan Buku Kas, Tipe, Kategori, Rentang Tanggal, membuka preview foto/PDF bukti di Google Drive, serta mengedit/mengoreksi data atau menghapus transaksi (soft-delete) dengan pembaruan saldo otomatis.
5. Di menu **Laporan & Ekspor**, Admin memilih periode (**Harian / Bulanan / Tahunan / Rentang Kustom**), melihat rekap per kategori & per jenis keuangan (termasuk rincian per **Nama Acara/Kepanitiaan** untuk Kas Kegiatan), lalu menekan **Cetak / Download PDF** atau **Download Excel (.xlsx)**.

## 5. Desain Basis Data (Google Sheets)
Seluruh nama tab sheet mematuhi aturan **tanpa karakter underscore (`_`)** dan dibaca secara ketat berbasis **Indeks Kolom (`COL`)** serta `getDisplayValues()`.

### Sheet 1: `Transaksi`
Menyimpan seluruh catatan pemasukan dan pengeluaran dari ketiga pembukuan secara terisolasi lewat kolom `JenisKas`.

| Indeks | Kolom | Nama Header | Tipe Data | Contoh Isi Data |
| :---: | :---: | :--- | :--- | :--- |
| `0` | A | `IDTransaksi` | String (PK) | `SCF-202612-001` |
| `1` | B | `Tanggal` | String (`yyyy-MM-dd`) | `2026-12-14` |
| `2` | C | `WaktuCatat` | String (`yyyy-MM-dd HH:mm:ss`) | `2026-12-14 14:30:15` |
| `3` | D | `JenisKas` | Enum (`Kantor`/`Pribadi`/`Kegiatan`) | `Kantor` |
| `4` | E | `NamaKegiatan` | String | `Gathering Akhir Tahun` (atau `-`) |
| `5` | F | `Tipe` | Enum (`Pemasukan`/`Pengeluaran`) | `Pengeluaran` |
| `6` | G | `Kategori` | String | `ATK & Operasional` |
| `7` | H | `Nominal` | Number (Integer) | `150000` |
| `8` | I | `Keterangan` | String | `Beli tinta printer Epson hitam` |
| `9` | J | `LinkBukti` | URL String | `https://drive.google.com/file/d/.../view` |
| `10` | K | `IdFileDrive` | String | `1AbCdEfGhIjKlMnOpQrStUv` |
| `11` | L | `SumberInput` | String | `WhatsApp Media` / `WhatsApp Teks` / `Koreksi Web` |
| `12` | M | `PesanAsliWA` | String | `Kantor beli tinta printer 150rb` |
| `13` | N | `IdPesanWA` | String | `wamid.HBgNNjI4MTIz...` |
| `14` | O | `Status` | Enum (`Aktif`/`Dihapus`) | `Aktif` |

### Sheet 2: `MasterKategori`
Menyimpan daftar kategori untuk konsistensi klasifikasi AI Gemini dan pilihan dropdown saat koreksi data.

| Indeks | Kolom | Nama Header | Tipe Data | Contoh Isi Data |
| :---: | :---: | :--- | :--- | :--- |
| `0` | A | `IDKategori` | String (PK) | `KAT-001` |
| `1` | B | `JenisKas` | Enum (`Kantor`/`Pribadi`/`Kegiatan`/`Umum`) | `Kantor` |
| `2` | C | `Tipe` | Enum (`Pemasukan`/`Pengeluaran`) | `Pengeluaran` |
| `3` | D | `NamaKategori` | String | `ATK & Operasional` |
| `4` | E | `Status` | Enum (`Aktif`/`Nonaktif`) | `Aktif` |

### Sheet 3: `Pengaturan`
Menyimpan konfigurasi operasional aplikasi (bukan credential rahasia—credential tetap di `Script Properties`).

| Indeks | Kolom | Nama Header | Tipe Data | Contoh Isi Data |
| :---: | :---: | :--- | :--- | :--- |
| `0` | A | `Kunci` | String (PK) | `SaldoAwalKantor` |
| `1` | B | `Nilai` | String / Number | `10000000` |
| `2` | C | `Keterangan` | String | `Saldo awal pembukuan Keuangan Kantor (Rp)` |

*Daftar Kunci Bawaan:* `NamaAplikasi`, `NamaPemilik`, `SaldoAwalKantor`, `SaldoAwalPribadi`, `SaldoAwalKegiatan`, `DefaultJenisKas`, `DriveFolderId`.

### Sheet 4: `LogWebhook`
Mencatat `IdPesanWA` yang masuk untuk pencegahan transaksi duplikat akibat *retry* webhook Meta dan audit error AI/WA.

| Indeks | Kolom | Nama Header | Tipe Data | Contoh Isi Data |
| :---: | :---: | :--- | :--- | :--- |
| `0` | A | `Waktu` | String (`yyyy-MM-dd HH:mm:ss`) | `2026-12-14 14:30:12` |
| `1` | B | `IdPesanWA` | String | `wamid.HBgNNjI4MTIz...` |
| `2` | C | `Pengirim` | String | `6281234567890` |
| `3` | D | `StatusProses` | String | `Sukses` / `Perintah` / `Gagal` |
| `4` | E | `Catatan` | String | `Tercatat SCF-202612-001` |

## 6. Aturan Validasi & Logika Khusus
1. **Isolasi Saldo Mutlak (Anti-Tercampur):**
   - `Saldo Kantor = SaldoAwalKantor + Total Pemasukan(Kantor, Aktif) - Total Pengeluaran(Kantor, Aktif)`
   - `Saldo Pribadi = SaldoAwalPribadi + Total Pemasukan(Pribadi, Aktif) - Total Pengeluaran(Pribadi, Aktif)`
   - `Saldo Kegiatan = SaldoAwalKegiatan + Total Pemasukan(Kegiatan, Aktif) - Total Pengeluaran(Kegiatan, Aktif)`
   - `Rekap Gabungan = Saldo Kantor + Saldo Pribadi + Saldo Kegiatan`
   - Setiap transaksi hanya boleh memiliki tepat 1 `JenisKas` (`Kantor`, `Pribadi`, atau `Kegiatan`).
2. **Penomoran Kode Unik Otomatis & Anti-Tabrakan:**
   - Format: `SCF-YYYYMM-XXX` (contoh: `SCF-202612-001`, `SCF-202612-002`).
   - Dihitung di backend dengan memindai nomor urut tertinggi (`MAX + 1`) pada bulan berjalan, dilindungi `LockService.getScriptLock()`.
3. **Integritas Data & Bebas Distorsi Waktu:**
   - Seluruh operasi tulis (`appendRow`, `setValue`, `setValues`) wajib diakhiri `SpreadsheetApp.flush()`.
   - Seluruh pembacaan data wajib menggunakan `getDisplayValues()` dan pemetaan indeks array (`COL`).
   - Pencatatan timestamp resmi menggunakan `Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss')`.
4. **Search, Filter & Pagination Murni di Backend:**
   - Menu **Riwayat & Koreksi** serta tab buku kas mengambil daftar transaksi menggunakan parameter `page`, `limit`, `search`, `jenisKas`, `namaKegiatan`, `tipe`, `kategori`, `dateFrom`, `dateTo` yang diproses di backend (`code.gs`).
5. **Koreksi Data & Soft Delete:**
   - Koreksi transaksi hanya mengubah kolom yang diizinkan (Tanggal, JenisKas, NamaKegiatan, Tipe, Kategori, Nominal, Keterangan) tanpa merusak `IDTransaksi` dan `LinkBukti`.
   - Hapus transaksi mengubah `Status` menjadi `Dihapus` agar aman dan audit tetap terjaga.
6. **Validasi Nominal & Input:**
   - Nominal wajib angka positif (`> 0`). Jika AI tidak menemukan nominal yang valid dari chat/foto buram, bot WhatsApp akan membalas pesan santun meminta Admin mengetikkan ulang beserta nominalnya (tidak menyimpan nominal `0` yang merusak laporan).

## 7. Rencana Antarmuka (UI/UX Design System)
Mengadopsi identitas visual dari **contoh gambar referensi pengguna** dengan standar *Desain Anti-AI (Human-Crafted)*:
- **Palet Warna Utama:**
  - Sidebar Gradient: Deep Navy `#133F5D` → Ocean Blue `#1C6390` (teks putih bersih, item aktif latar transparan lembut + aksen kiri terang).
  - Kanvas Utama: Soft Cool Gray `#F3F6F9` dengan permukaan kartu Putih murni `#FFFFFF` dan border halus `#E6EEF5`.
  - Kartu Hero Saldo Aktif: Gradasi khas referensi **Emerald-Lime `#92C954` → Teal `#399387` → Deep Navy `#154668`** dengan bar ringkasan gelap transparan di bagian bawah kartu.
  - Aksen Utama & Tombol CTA: Sky Cerulean Blue `#4199D5` (hover `#2F82BC`).
  - Semantik Keuangan: Pemasukan Emerald `#16A34A` / `#ECFDF5`, Pengeluaran Rose `#DC2626` / `#FEF2F2`, Peringatan Amber `#D97706`.
- **Ikon & Tipografi:**
  - Font modern `Plus Jakarta Sans` / `Inter` (Google Fonts) dengan `tabular-nums` untuk seluruh nominal Rupiah agar sejajar rapi.
  - 100% ikon **SVG vektor inline** minimalis & konsisten (bebas emoji berlebihan).
- **Tata Letak Responsif (HP, Tablet, Desktop):**
  - **Desktop:** Sidebar kiri permanen + Topbar bersih (nama instansi, badge status 3 kas, tombol Refresh Data, tombol Logout) + Grid KPI 3 kolom sejajar + Area Grafik 2 kolom + Tabel Riwayat proporsional (*baris gendut rapi*, teks penting tidak terpotong `...`).
  - **Mobile (HP Android/iOS):** Header biru melengkung di atas + kartu saldo melayang persis gaya HP pada referensi gambar, grid KPI 2 kolom anti-tumpuk vertikal, tabel dengan skala font otomatis (*fluid table typography*), serta **Bottom Navigation Bar** 4 menu utama + tombol **"Lainnya"** di kanan yang membuka *bottom sheet drawer* untuk sisa menu.
- **Performa & Interaksi UX:**
  - *Client-Side In-Memory Caching* agar pindah menu instan (0 detik), disertai invalidasi cache otomatis & *Optimistic UI* saat koreksi/hapus data.
  - Modal kustom & Toast notifikasi (bebas `alert()`/`confirm()` bawaan browser).
  - *Safe Preview Mode* (`typeof google !== 'undefined' && google.script && google.script.run`) agar aman dibuka di luar GAS.
  - Semua tombol proses dilindungi `.withFailureHandler()` (anti-tombol macet) & seluruh form memakai `event.preventDefault()`.

## 8. Kriteria Pengujian (Checklist Verifikasi Admin)
- [ ] Menjalankan `setupDatabase()` di `setup.gs` berhasil membuat 4 tab sheet (`Transaksi`, `MasterKategori`, `Pengaturan`, `LogWebhook`) dan folder Google Drive `SMART CASH FLOW` tanpa error, serta aman dijalankan ulang (*Safe Migration*).
- [ ] Login Web App menolak PIN salah dan berhasil masuk dengan PIN yang tersimpan di `Script Properties`.
- [ ] Mengirim teks transaksi via WhatsApp (misal: *"Kantor beli konsumsi rapat 125rb"*) otomatis masuk ke sheet `Transaksi` dengan `JenisKas = Kantor`, kode `SCF-YYYYMM-XXX`, dan bot WA membalas struk konfirmasi + saldo Kantor terbaru.
- [ ] Mengirim foto struk/PDF via WhatsApp otomatis menyimpan file ke Google Drive, menempelkan `LinkBukti`, dan membaca nominal + keterangan via Gemini AI.
- [ ] Mengirim perintah `SALDO` dan `REKAP` di WhatsApp dibalas rincian saldo terpisah (Kantor, Pribadi, Kegiatan) + Rekap Gabungan.
- [ ] Mengoreksi nominal atau memindahkan jenis kas transaksi di menu **Riwayat & Koreksi** otomatis memperbarui saldo kas terkait tanpa mencampur kas lain.
- [ ] Laporan Harian, Bulanan, Tahunan, per Kategori, per Jenis Keuangan, dan per Nama Kegiatan tampil akurat serta tombol **Download PDF** dan **Download Excel (.xlsx)** menghasilkan dokumen lengkap siap pakai.
- [ ] Tampilan di HP (lebar 360px–430px) maupun Laptop (1280px+) rapi, kartu tidak menumpuk berlebihan, tombol responsif, dan tabel terbaca utuh.

---

# ZONA BAWAH: MASTER CONTEXT & LOGIKA SISTEM TERKINI (LIVING CONTEXT)

## Status Arsitektur & Lingkungan Aktif
- **Fase:** Implementasi v2.11 Selesai — Layar Login Ringkas & Minimalis + Urutan Kronologis Detail Transaksi Laporan + Filter Laporan Konsisten (Web, Cetak, PDF & Excel) + Logo Transparan Menyatu **FM CASH FLOW** + Ubah PIN Admin + Interaktivitas Real-Time Penuh + Sesi Tahan Refresh + Alur 2-Tahap Catat Cepat AI + Buku Kas Dinamis.
- **Pola File:** Monolith Ringkas Google Apps Script ([setup.gs](file:///d:/WEB%20APP/CASH%20FLOW/setup.gs), [code.gs](file:///d:/WEB%20APP/CASH%20FLOW/code.gs), [index.html](file:///d:/WEB%20APP/CASH%20FLOW/index.html)) + [vercel.json](file:///d:/WEB%20APP/CASH%20FLOW/vercel.json) + [.gitignore](file:///d:/WEB%20APP/CASH%20FLOW/.gitignore) + [PANDUAN_PEMASANGAN.md](file:///d:/WEB%20APP/CASH%20FLOW/PANDUAN_PEMASANGAN.md).
- **Integrasi Aktif:** Google Sheets (4 tab aktif: `Transaksi`, `MasterKas`, `MasterKategori`, `Pengaturan`), Google Drive (privat per folder kas/bulan), **Hybrid Web API Router** (CORS-free `POST text/plain` untuk Vercel + native `google.script.run` untuk GAS), **Catat Cepat AI Web App** (teks + kamera HP `capture="environment"` + kompresi gambar otomatis + PDF), Google Gemini API (`gemini-2.5-flash` multimodal dinamis + fallback parser lokal), Chart.js, jsPDF + AutoTable, SheetJS (XLSX).

## Skema Kolom Database Terkini
- **Sheet `Transaksi`:** `COL_TRX = { ID: 0, TANGGAL: 1, WAKTU: 2, JENIS_KAS: 3, NAMA_KEGIATAN: 4, TIPE: 5, KATEGORI: 6, NOMINAL: 7, KETERANGAN: 8, LINK_BUKTI: 9, ID_FILE_DRIVE: 10, SUMBER: 11, PESAN_ASLI: 12, ID_PESAN_WA: 13, STATUS: 14 }` *(15 kolom tetap dipertahankan non-destruktif agar data eksisting aman)*
- **Sheet `MasterKas`:** `COL_KAS = { ID: 0, NAMA: 1, LABEL: 2, SALDO_AWAL: 3, WARNA: 4, SUB_ACARA: 5, STATUS: 6 }`
- **Sheet `MasterKategori`:** `COL_KAT = { ID: 0, JENIS_KAS: 1, TIPE: 2, NAMA: 3, STATUS: 4 }`
- **Sheet `Pengaturan`:** `COL_CFG = { KUNCI: 0, NILAI: 1, KETERANGAN: 2 }`

## Logika Bisnis & Formula Hitung Berlaku
- **Saldo Buku Kas Dinamis ($k \in \text{MasterKas Aktif}$):**
  `Saldo(k) = MasterKas.SaldoAwal(k) + SUM(Nominal | JenisKas=k, Tipe=Pemasukan, Status=Aktif) - SUM(Nominal | JenisKas=k, Tipe=Pengeluaran, Status=Aktif)`
- **Saldo Rekap Gabungan:** $\sum_{k \in \text{MasterKas Aktif}} \text{Saldo}(k)$
- **Edit Nama Kas (Cascade Sync):** Mengubah `NamaKas` di `MasterKas` otomatis menyelaraskan `JenisKas` pada seluruh baris terkait di `Transaksi`, `MasterKategori`, dan `Pengaturan.DefaultJenisKas` dalam satu `LockService`.
- **Proteksi Hapus Kas:** Minimal tersisa 1 kas aktif; kas yang masih memiliki transaksi aktif tidak dapat dihapus sebelum transaksinya dipindahkan/dihapus.
- **Kode Transaksi & Kas Unik:** `SCF-YYYYMM-XXX` & `KAS-XXX` berbasis `MAX + 1` dengan `LockService`.

## Log Pembaruan Resmi
- **v1.0 (Rilis Awal):** Implementasi lengkap **SMART CASH FLOW** (`setup.gs`, `code.gs`, `index.html`, `PANDUAN_PEMASANGAN.md`) mencakup otomatisasi WhatsApp Business Cloud API + Google Gemini AI/OCR, penyimpanan bukti Google Drive per buku kas/bulan, isolasi 3 saldo (Kantor, Pribadi, Kegiatan + rincian per acara), dashboard responsif bergaya referensi visual pengguna, koreksi data backend-filtered, uji simulasi WA, serta ekspor PDF & Excel (`.xlsx`).
- **v1.1 (Fonnte Tanpa Meta & Catat Cepat AI Web):** Menambahkan dukungan webhook **Fonnte** (WhatsApp tanpa akun Facebook/Meta, auto-detect di `doPost`, whitelist `ADMIN_WA_NUMBER`, balasan otomatis `FONNTE_TOKEN`) berdampingan dengan Meta, serta tombol & modal **"+ Catat Cepat AI & Foto/PDF Nota"** di Web App (Desktop Topbar, Mobile Header, dan Mobile FAB) lengkap dengan kamera native HP (`capture="environment"`) dan auto-kompresi gambar di browser.
- **v1.2 (Arsitektur Hybrid Vercel + GitHub):** Menambahkan **JSON API Router bebas-CORS** (`handleWebApiRequest_`) di `code.gs` dan **Dual-Mode Connector** (`getBackendRunner()` memakai `fetch` saat di Vercel dan `google.script.run` saat di GAS) di `index.html`, konfigurasi URL `/exec` di layar Login Vercel, serta `vercel.json` dan `.gitignore`.
- **v1.3 (Perapian Layar Login Vercel):** Menghapus kotak input URL `/exec`, badge status URL, dan teks hint PIN bawaan `123456` dari layar Login agar tampilan polos rapi (hanya PIN Admin) sementara koneksi `DEFAULT_GAS_API_URL` berjalan otomatis di belakang layar.
- **v2.0 (Manajemen Buku Kas Dinamis):** Menambahkan tab **`MasterKas`** (*auto-migration* dari 3 kas awal), API CRUD (`apiGetBooks`, `apiAddBook`, `apiUpdateBook` dengan *cascade sync* rename ke `Transaksi`/`MasterKategori`, `apiDeleteBook` dengan proteksi saldo anti-bocor), Sidebar/Mobile Drawer dinamis + tombol `+ Kelola` & Modal Kelola Jenis Buku Kas, serta dinamisasi penuh untuk AI Gemini, Dashboard, Riwayat, Koreksi, dan Ekspor PDF/Excel.
- **v2.1 (Fokus Penuh Catat Cepat AI — Tanpa WhatsApp):** Menghapus seluruh logika & antarmuka WhatsApp/Meta/Fonnte (webhook, simulator WA, token WA, dan log webhook) sehingga sistem super ringan (cukup 2 Script Properties: `ADMIN_PIN` & `GEMINI_API_KEY`) dengan fokus utama pada **Catat Cepat AI + Kamera/PDF Nota** di HP & Laptop.
- **v2.2 (Alur 2-Tahap Catat Cepat AI: Baca Otomatis → Cek → Simpan):** Menambahkan endpoint `apiParseQuickAI` (ekstraksi Gemini tanpa simpan) dan `apiSaveConfirmedTransaction` (simpan setelah dikonfirmasi), plus pembacaan otomatis *real-time* saat mengetik dan auto-OCR saat foto/PDF dipilih, ditampilkan pada panel pratinjau yang bisa dikoreksi sebelum klik tombol **Simpan Transaksi**.
- **v2.3 (Sesi Login Tahan Refresh & Ingat Menu Terakhir):** Menyimpan sesi Admin (`token`, `ownerName`, `isDefaultPin`, `books`) di `localStorage` (`SCF_SESSION_DATA`) dan menu aktif terakhir di `sessionStorage` (`SCF_LAST_VIEW`) agar refresh halaman (`F5`/`Ctrl+R`) tidak keluar dari aplikasi selama masa sesi 6 jam di backend masih aktif, serta pembersihan sesi otomatis saat Logout atau token kedaluwarsa (`AUTH_EXPIRED`).
- **v2.4 (Interaktivitas Real-Time & Optimasi Responsif HP/Tablet/Desktop):** Menerapkan *live search* berjeda halus (340ms) dan filter otomatis tanpa kedip (*partial update* + anti *race-condition*) di Riwayat, Buku Kas Terpisah, Dashboard, dan Laporan; validasi inline otomatis + simulasi estimasi saldo baru secara langsung di Modal Catat Cepat AI & Koreksi; pratinjau kartu buku kas live + cek duplikat real-time di Modal Kelola Kas; pencarian kategori instan 0-detik + *Optimistic UI* toggle kategori di Pengaturan; shortcut `Esc` / `Ctrl+Enter` / klik luar modal; serta perbaikan grid buku kas genap/ganjil di HP kecil & tata letak khusus Tablet (`901px–1120px`).
- **v2.5 (Ubah PIN Admin Langsung dari Web App):** Menambahkan endpoint aman `apiChangePin` di `code.gs` (verifikasi PIN lama + simpan langsung ke `Script Properties` dalam `LockService`) dan kartu **Ubah PIN Admin** dengan tombol lihat/sembunyi PIN serta validasi real-time di menu Pengaturan `index.html`.
- **v2.6 (Logo Resmi & Branding FM CASH FLOW):** Mengoptimalkan dan memasang logo resmi (`logo-fm.jpg` & `favicon.png`) pada layar Login, Sidebar Desktop (rounded white brand card), Header Mobile, tab browser/ikon HP, serta kop Laporan Web, Cetak, dan PDF (`exportReportPDF`).
- **v2.7 (Logo Transparan Menyatu Tanpa Kotak Putih):** Membuat aset PNG transparan khusus latar gelap (`logo-fm-dark.png`, latar putih luar dihapus bersih & teks tagline bawah dikonversi menjadi putih tajam) serta menghapus bingkai kotak putih di Sidebar Desktop, Header Mobile, dan Kop Banner PDF agar menyatu elegan dengan tema biru navy.
- **v2.8 (Filter Laporan Konsisten Web, Cetak, PDF & Excel):** Menambahkan helper `getReportScopedViewData` di `index.html` sehingga saat filter **Jenis Keuangan** dipilih (bukan Semua), seluruh tabel (Ringkasan Kas, Kategori, Acara, Detail Transaksi) pada layar Laporan, Cetak, unduhan PDF, dan unduhan Excel hanya menampilkan kas terpilih tanpa kas lain atau baris `TOTAL GABUNGAN`, disertai nama file dinamis per kas.
- **v2.9 (Urutan Kronologis Detail Transaksi Laporan & Perapian PDF):** Mengurutkan **Detail Transaksi** pada Laporan Web, Cetak, PDF, dan Excel secara kronologis menaik (transaksi paling awal di baris atas: `Tanggal → WaktuCatat → Kode`) serta merapikan lebar kolom Kode, Tanggal, dan Nominal (`cellWidth: 'wrap'`) di tabel PDF agar angka `Rp` tidak terpecah baris.
- **v2.10 (Perapian Layar Login Minimalis):** Menghapus kotak keterangan `Akses khusus 1 Admin • FM CASH FLOW` di bawah tombol login pada `index.html` agar layar login lebih bersih.
- **v2.11 (Subjudul Login Ringkas):** Meringkas teks subjudul di bawah logo pada layar login `index.html` menjadi `Sistem Manajemen Arus Kas Otomatis Berbasis AI`.

