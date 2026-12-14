/**
 * ============================================================================
 * SMART CASH FLOW - setup.gs
 * Inisialisasi Database Google Sheets & Folder Google Drive (Safe Migration)
 * ============================================================================
 * Cara menjalankan:
 * 1. Pilih fungsi "setupDatabase" pada dropdown toolbar Apps Script.
 * 2. Klik tombol "Run" (Jalankan).
 * 3. Aman dijalankan berulang kali (Idempoten & Non-Destruktif):
 *    - Tidak menghapus atau mengosongkan tab yang sudah ada.
 *    - Jika ada kolom baru pada versi terbaru, otomatis ditambahkan di kanan.
 *    - Data contoh hanya diisi saat tab Transaksi baru dibuat & masih kosong.
 * ============================================================================
 */

var SETUP_CONFIG = {
  TIMEZONE: 'Asia/Jakarta',
  ROOT_FOLDER_NAME: 'SMART CASH FLOW',
  SUB_FOLDERS: ['Kantor', 'Pribadi', 'Kegiatan'],
  SHEETS: [
    {
      name: 'Transaksi',
      headers: [
        'IDTransaksi',
        'Tanggal',
        'WaktuCatat',
        'JenisKas',
        'NamaKegiatan',
        'Tipe',
        'Kategori',
        'Nominal',
        'Keterangan',
        'LinkBukti',
        'IdFileDrive',
        'SumberInput',
        'PesanAsliWA',
        'IdPesanWA',
        'Status'
      ]
    },
    {
      name: 'MasterKas',
      headers: [
        'IDKas',
        'NamaKas',
        'LabelTampil',
        'SaldoAwal',
        'WarnaAksen',
        'PakaiSubAcara',
        'Status'
      ]
    },
    {
      name: 'MasterKategori',
      headers: [
        'IDKategori',
        'JenisKas',
        'Tipe',
        'NamaKategori',
        'Status'
      ]
    },
    {
      name: 'Pengaturan',
      headers: [
        'Kunci',
        'Nilai',
        'Keterangan'
      ]
    },
    {
      name: 'LogWebhook',
      headers: [
        'Waktu',
        'IdPesanWA',
        'Pengirim',
        'StatusProses',
        'Catatan'
      ]
    }
  ]
};

/**
 * Fungsi utama inisialisasi & Safe Migration.
 * Jalankan fungsi ini pertama kali setelah menyalin kode ke Apps Script.
 */
function setupDatabase() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('Spreadsheet aktif tidak ditemukan. Pastikan Apps Script dibuat dari dalam Google Sheets (Extensions > Apps Script).');
  }

  // 1. Pastikan seluruh tab sheet dan header kolom tersedia (Safe Migrate)
  var newlyCreatedMap = {};
  for (var i = 0; i < SETUP_CONFIG.SHEETS.length; i++) {
    var def = SETUP_CONFIG.SHEETS[i];
    var result = ensureSheetSafe_(ss, def.name, def.headers);
    newlyCreatedMap[def.name] = result.isNew;
  }

  // 2. Pastikan folder Google Drive untuk penyimpanan bukti tersedia
  var driveFolderId = ensureDriveFolders_();

  // 3. Isi pengaturan default (hanya kunci yang belum ada)
  seedDefaultPengaturan_(ss.getSheetByName('Pengaturan'), driveFolderId);

  // 3b. Isi master buku kas default (hanya jika tab MasterKas masih kosong)
  seedDefaultMasterKas_(ss.getSheetByName('MasterKas'));

  // 4. Isi master kategori default (hanya jika sheet MasterKategori masih kosong)
  seedDefaultKategori_(ss.getSheetByName('MasterKategori'));

  // 5. Isi data contoh transaksi (HANYA jika sheet Transaksi baru & masih kosong)
  seedSampleTransaksiIfEmpty_(ss.getSheetByName('Transaksi'));

  // 6. Hapus tab bawaan "Sheet1" jika kosong dan tidak dipakai
  cleanupEmptyDefaultSheet_(ss);

  SpreadsheetApp.flush();

  Logger.log('=======================================================');
  Logger.log('SETUP SMART CASH FLOW BERHASIL!');
  Logger.log('Spreadsheet: ' + ss.getName());
  Logger.log('Drive Folder ID: ' + driveFolderId);
  Logger.log('Langkah berikutnya: Isi Script Properties (Project Settings).');
  Logger.log('=======================================================');

  return {
    success: true,
    spreadsheetName: ss.getName(),
    driveFolderId: driveFolderId
  };
}

/**
 * Membuat sheet jika belum ada, atau menambahkan kolom baru di paling kanan
 * tanpa menghapus/menggeser data riil pengguna yang sudah ada.
 */
function ensureSheetSafe_(ss, sheetName, expectedHeaders) {
  var sheet = ss.getSheetByName(sheetName);
  var isNew = false;

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    isNew = true;
  }

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();

  if (lastRow === 0 || lastCol === 0) {
    sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
    styleHeaderRow_(sheet, expectedHeaders.length);
    sheet.setFrozenRows(1);
  } else if (lastCol < expectedHeaders.length) {
    // Safe Migration: tambahkan hanya header kolom baru di sisi paling kanan
    var extraHeaders = expectedHeaders.slice(lastCol);
    sheet.getRange(1, lastCol + 1, 1, extraHeaders.length).setValues([extraHeaders]);
    styleHeaderRow_(sheet, expectedHeaders.length);
  }

  return { sheet: sheet, isNew: isNew };
}

/**
 * Memformat baris header agar rapi & mudah dibaca di Google Sheets.
 */
function styleHeaderRow_(sheet, colCount) {
  var headerRange = sheet.getRange(1, 1, 1, colCount);
  headerRange
    .setBackground('#133F5D')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setHorizontalAlignment('left')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 32);
}

/**
 * Membuat folder utama Google Drive "SMART CASH FLOW" beserta subfolder
 * Kantor, Pribadi, dan Kegiatan (idempoten, tidak menduplikasi folder).
 */
function ensureDriveFolders_() {
  var rootFolder = null;
  var folders = DriveApp.getFoldersByName(SETUP_CONFIG.ROOT_FOLDER_NAME);
  if (folders.hasNext()) {
    rootFolder = folders.next();
  } else {
    rootFolder = DriveApp.createFolder(SETUP_CONFIG.ROOT_FOLDER_NAME);
  }

  for (var i = 0; i < SETUP_CONFIG.SUB_FOLDERS.length; i++) {
    var subName = SETUP_CONFIG.SUB_FOLDERS[i];
    var subs = rootFolder.getFoldersByName(subName);
    if (!subs.hasNext()) {
      rootFolder.createFolder(subName);
    }
  }

  return rootFolder.getId();
}

/**
 * Menambahkan baris pengaturan default jika kunci belum terdaftar.
 * Tidak menimpa nilai yang sudah diubah pengguna.
 */
function seedDefaultPengaturan_(sheet, driveFolderId) {
  var defaults = [
    ['NamaAplikasi', 'SMART CASH FLOW', 'Nama resmi aplikasi web dashboard'],
    ['NamaPemilik', 'Admin Keuangan', 'Nama instansi / pemilik pembukuan'],
    ['SaldoAwalKantor', '0', 'Saldo awal buku kas Keuangan Kantor (Rp)'],
    ['SaldoAwalPribadi', '0', 'Saldo awal buku kas Keuangan Pribadi (Rp)'],
    ['SaldoAwalKegiatan', '0', 'Saldo awal buku kas Keuangan Kegiatan (Rp)'],
    ['DefaultJenisKas', 'Pribadi', 'Jenis kas otomatis jika lupa disebutkan di WhatsApp (Kantor/Pribadi/Kegiatan)'],
    ['DriveFolderId', driveFolderId || '', 'ID Folder utama Google Drive penyimpan bukti transaksi']
  ];

  var existingKeys = {};
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    var rows = sheet.getRange(2, 1, lastRow - 1, 3).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      var k = String(rows[i][0] || '').trim();
      if (k) {
        existingKeys[k] = i + 2;
      }
    }
  }

  var rowsToAppend = [];
  for (var j = 0; j < defaults.length; j++) {
    var key = defaults[j][0];
    if (!existingKeys[key]) {
      rowsToAppend.push(defaults[j]);
    } else if (key === 'DriveFolderId' && driveFolderId) {
      var currentVal = String(sheet.getRange(existingKeys[key], 2).getDisplayValue() || '').trim();
      if (!currentVal) {
        sheet.getRange(existingKeys[key], 2).setValue(driveFolderId);
      }
    }
  }

  if (rowsToAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, 3).setValues(rowsToAppend);
  }
}

/**
 * Mengisi 3 buku kas bawaan HANYA jika tab MasterKas masih kosong.
 */
function seedDefaultMasterKas_(sheet) {
  if (!sheet || sheet.getLastRow() > 1) {
    return;
  }
  var defaultBooks = [
    ['KAS-001', 'Kantor', 'Keuangan Kantor', 0, 'navy', 'Tidak', 'Aktif'],
    ['KAS-002', 'Pribadi', 'Keuangan Pribadi', 0, 'emerald', 'Tidak', 'Aktif'],
    ['KAS-003', 'Kegiatan', 'Keuangan Kegiatan', 0, 'amber', 'Ya', 'Aktif']
  ];
  sheet.getRange(2, 1, defaultBooks.length, 7).setValues(defaultBooks);
  sheet.getRange(2, 4, defaultBooks.length, 1).setNumberFormat('#,##0');
}

/**
 * Mengisi master kategori bawaan HANYA jika tab MasterKategori masih kosong.
 */
function seedDefaultKategori_(sheet) {
  if (sheet.getLastRow() > 1) {
    return;
  }

  var categories = [
    // Keuangan Kantor
    ['KAT-001', 'Kantor', 'Pemasukan', 'Pendapatan Jasa / Proyek', 'Aktif'],
    ['KAT-002', 'Kantor', 'Pemasukan', 'Penjualan Produk', 'Aktif'],
    ['KAT-003', 'Kantor', 'Pemasukan', 'Dana Operasional', 'Aktif'],
    ['KAT-004', 'Kantor', 'Pengeluaran', 'ATK & Perlengkapan', 'Aktif'],
    ['KAT-005', 'Kantor', 'Pengeluaran', 'Listrik, Air & Internet', 'Aktif'],
    ['KAT-006', 'Kantor', 'Pengeluaran', 'Gaji & Honor', 'Aktif'],
    ['KAT-007', 'Kantor', 'Pengeluaran', 'Konsumsi Rapat', 'Aktif'],
    ['KAT-008', 'Kantor', 'Pengeluaran', 'Transportasi & Kurir', 'Aktif'],
    ['KAT-009', 'Kantor', 'Pengeluaran', 'Perawatan & Aset', 'Aktif'],

    // Keuangan Pribadi
    ['KAT-010', 'Pribadi', 'Pemasukan', 'Gaji / Penghasilan', 'Aktif'],
    ['KAT-011', 'Pribadi', 'Pemasukan', 'Bonus & Lainnya', 'Aktif'],
    ['KAT-012', 'Pribadi', 'Pengeluaran', 'Makan & Minum', 'Aktif'],
    ['KAT-013', 'Pribadi', 'Pengeluaran', 'Belanja Kebutuhan', 'Aktif'],
    ['KAT-014', 'Pribadi', 'Pengeluaran', 'Transportasi & BBM', 'Aktif'],
    ['KAT-015', 'Pribadi', 'Pengeluaran', 'Tagihan & Cicilan', 'Aktif'],
    ['KAT-016', 'Pribadi', 'Pengeluaran', 'Kesehatan & Pendidikan', 'Aktif'],
    ['KAT-017', 'Pribadi', 'Pengeluaran', 'Hiburan & Sosial', 'Aktif'],

    // Keuangan Kegiatan / Kepanitiaan
    ['KAT-018', 'Kegiatan', 'Pemasukan', 'Iuran Peserta', 'Aktif'],
    ['KAT-019', 'Kegiatan', 'Pemasukan', 'Sponsor & Donasi', 'Aktif'],
    ['KAT-020', 'Kegiatan', 'Pemasukan', 'Subsidi Kas', 'Aktif'],
    ['KAT-021', 'Kegiatan', 'Pengeluaran', 'Konsumsi Acara', 'Aktif'],
    ['KAT-022', 'Kegiatan', 'Pengeluaran', 'Sewa Tempat & Sound', 'Aktif'],
    ['KAT-023', 'Kegiatan', 'Pengeluaran', 'Dekorasi & Dokumentasi', 'Aktif'],
    ['KAT-024', 'Kegiatan', 'Pengeluaran', 'Perlengkapan & Cetak', 'Aktif'],
    ['KAT-025', 'Kegiatan', 'Pengeluaran', 'Honor Pengisi Acara', 'Aktif'],

    // Umum
    ['KAT-026', 'Umum', 'Pemasukan', 'Pemasukan Lainnya', 'Aktif'],
    ['KAT-027', 'Umum', 'Pengeluaran', 'Pengeluaran Lainnya', 'Aktif']
  ];

  sheet.getRange(2, 1, categories.length, 5).setValues(categories);
}

/**
 * Mengisi 6 data contoh awal HANYA jika tab Transaksi benar-benar kosong.
 * Memudahkan Admin langsung melihat tampilan grafik & 3 saldo terpisah saat pertama deploy.
 */
function seedSampleTransaksiIfEmpty_(sheet) {
  if (sheet.getLastRow() > 1) {
    return;
  }

  var now = new Date();
  var ym = Utilities.formatDate(now, SETUP_CONFIG.TIMEZONE, 'yyyyMM');
  var today = Utilities.formatDate(now, SETUP_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  var yestDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  var yesterday = Utilities.formatDate(yestDate, SETUP_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  var twoDaysAgoDate = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  var twoDaysAgo = Utilities.formatDate(twoDaysAgoDate, SETUP_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  var ts = Utilities.formatDate(now, SETUP_CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');

  var samples = [
    ['SCF-' + ym + '-001', twoDaysAgo, ts, 'Kantor', '-', 'Pemasukan', 'Pendapatan Jasa / Proyek', 15000000, 'Pembayaran termin proyek klien (Data Contoh)', '', '', 'WhatsApp Teks', 'Kantor terima pembayaran proyek 15jt', 'SAMPLE-001', 'Aktif'],
    ['SCF-' + ym + '-002', yesterday, ts, 'Kantor', '-', 'Pengeluaran', 'ATK & Perlengkapan', 425000, 'Pembelian kertas A4 dan tinta printer (Data Contoh)', '', '', 'WhatsApp Media', 'Kantor beli kertas A4 dan tinta 425rb', 'SAMPLE-002', 'Aktif'],
    ['SCF-' + ym + '-003', twoDaysAgo, ts, 'Pribadi', '-', 'Pemasukan', 'Gaji / Penghasilan', 8500000, 'Gaji bulanan (Data Contoh)', '', '', 'WhatsApp Teks', 'Pribadi masuk gaji 8.5jt', 'SAMPLE-003', 'Aktif'],
    ['SCF-' + ym + '-004', today, ts, 'Pribadi', '-', 'Pengeluaran', 'Makan & Minum', 85000, 'Makan siang dan kopi (Data Contoh)', '', '', 'WhatsApp Teks', 'Pribadi makan siang dan kopi 85rb', 'SAMPLE-004', 'Aktif'],
    ['SCF-' + ym + '-005', yesterday, ts, 'Kegiatan', 'Gathering Akhir Tahun', 'Pemasukan', 'Sponsor & Donasi', 5000000, 'Dana sponsor acara gathering (Data Contoh)', '', '', 'WhatsApp Teks', 'Kegiatan Gathering Akhir Tahun terima sponsor 5jt', 'SAMPLE-005', 'Aktif'],
    ['SCF-' + ym + '-006', today, ts, 'Kegiatan', 'Gathering Akhir Tahun', 'Pengeluaran', 'Konsumsi Acara', 1350000, 'DP katering snack dan makan siang (Data Contoh)', '', '', 'WhatsApp Media', 'Kegiatan Gathering Akhir Tahun DP katering 1.35jt', 'SAMPLE-006', 'Aktif']
  ];

  sheet.getRange(2, 1, samples.length, 15).setValues(samples);
  sheet.getRange(2, 8, samples.length, 1).setNumberFormat('#,##0');
}

/**
 * Menghapus Sheet1 bawaan Google Sheets jika masih kosong agar rapi.
 */
function cleanupEmptyDefaultSheet_(ss) {
  var sheet1 = ss.getSheetByName('Sheet1');
  if (sheet1 && ss.getSheets().length > 1 && sheet1.getLastRow() === 0) {
    ss.deleteSheet(sheet1);
  }
}

/**
 * OPSIONAL: Jalankan sekali dari editor jika ingin mengecek status
 * Script Properties yang sudah terisi (tanpa menampilkan nilai rahasia).
 */
function cekStatusKonfigurasi() {
  var props = PropertiesService.getScriptProperties().getProperties();
  var keys = [
    'ADMIN_PIN',
    'ADMIN_WA_NUMBER',
    'WA_ACCESS_TOKEN',
    'WA_PHONE_NUMBER_ID',
    'WA_VERIFY_TOKEN',
    'GEMINI_API_KEY',
    'GEMINI_MODEL'
  ];

  Logger.log('=== STATUS SCRIPT PROPERTIES SMART CASH FLOW ===');
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var ok = props[k] && String(props[k]).trim() !== '';
    Logger.log(k + ': ' + (ok ? 'TERPASANG' : 'BELUM DIISI'));
  }
}

