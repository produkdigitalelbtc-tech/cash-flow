/**
 * ============================================================================
 * SMART CASH FLOW - code.gs
 * Backend Google Apps Script:
 * - Web App Controller (doGet) & WhatsApp Cloud API Webhook (doGet + doPost)
 * - Integrasi Google Gemini API (AI/OCR Teks, Foto Nota, PDF)
 * - Manajemen Bukti Google Drive & Database Google Sheets (Index-Based COL)
 * - Isolasi 3 Pembukuan (Kantor, Pribadi, Kegiatan) + Rekap Gabungan
 * - Search, Filter & Pagination Murni di Backend + Koreksi Data + Laporan
 * ============================================================================
 */

var APP_TZ = 'Asia/Jakarta';
var WA_GRAPH_VERSION = 'v21.0';
var DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
var SESSION_TTL_SEC = 21600; // 6 jam

var SHEET_NAMES = {
  TRANSAKSI: 'Transaksi',
  KAS: 'MasterKas',
  KATEGORI: 'MasterKategori',
  PENGATURAN: 'Pengaturan',
  LOG_WEBHOOK: 'LogWebhook'
};

var COL_KAS = {
  ID: 0,         // A: IDKas
  NAMA: 1,       // B: NamaKas
  LABEL: 2,      // C: LabelTampil
  SALDO_AWAL: 3, // D: SaldoAwal
  WARNA: 4,      // E: WarnaAksen
  SUB_ACARA: 5,  // F: PakaiSubAcara (Ya / Tidak)
  STATUS: 6      // G: Status (Aktif / Dihapus)
};

// Pemetaan Kolom Baku (0-based Index) - Kebal terhadap perubahan teks header di Sheets
var COL_TRX = {
  ID: 0,             // A: IDTransaksi
  TANGGAL: 1,        // B: Tanggal (yyyy-MM-dd)
  WAKTU: 2,          // C: WaktuCatat (yyyy-MM-dd HH:mm:ss)
  JENIS_KAS: 3,      // D: JenisKas (Kantor / Pribadi / Kegiatan)
  NAMA_KEGIATAN: 4,  // E: NamaKegiatan
  TIPE: 5,           // F: Tipe (Pemasukan / Pengeluaran)
  KATEGORI: 6,       // G: Kategori
  NOMINAL: 7,        // H: Nominal
  KETERANGAN: 8,     // I: Keterangan
  LINK_BUKTI: 9,     // J: LinkBukti
  ID_FILE_DRIVE: 10, // K: IdFileDrive
  SUMBER: 11,        // L: SumberInput
  PESAN_ASLI: 12,    // M: PesanAsliWA
  ID_PESAN_WA: 13,   // N: IdPesanWA
  STATUS: 14         // O: Status (Aktif / Dihapus)
};

var COL_KAT = {
  ID: 0,        // A: IDKategori
  JENIS_KAS: 1, // B: JenisKas
  TIPE: 2,      // C: Tipe
  NAMA: 3,      // D: NamaKategori
  STATUS: 4     // E: Status
};

var COL_CFG = {
  KUNCI: 0,      // A: Kunci
  NILAI: 1,      // B: Nilai
  KETERANGAN: 2  // C: Keterangan
};

var COL_LOG = {
  WAKTU: 0,       // A: Waktu
  ID_PESAN_WA: 1, // B: IdPesanWA
  PENGIRIM: 2,    // C: Pengirim
  STATUS: 3,      // D: StatusProses
  CATATAN: 4      // E: Catatan
};

var DEFAULT_ACCENT_COLORS = ['navy', 'emerald', 'amber', 'purple', 'teal', 'rose'];

// ============================================================================
// 1. ENTRY POINTS: doGet (Webhook Verify + Web App) & doPost (WhatsApp Webhook)
// ============================================================================

function doGet(e) {
  // Mode 1: Verifikasi Webhook WhatsApp Business Cloud API (Meta Developer)
  if (e && e.parameter && e.parameter['hub.mode'] === 'subscribe') {
    var verifyToken = getProp_('WA_VERIFY_TOKEN', '');
    var incomingToken = e.parameter['hub.verify_token'] || '';
    var challenge = e.parameter['hub.challenge'] || '';

    if (verifyToken && incomingToken === verifyToken) {
      return ContentService.createTextOutput(challenge).setMimeType(ContentService.MimeType.TEXT);
    }
    return ContentService.createTextOutput('Forbidden: Invalid Verify Token').setMimeType(ContentService.MimeType.TEXT);
  }

  // Mode 2: Render Dashboard Web App SMART CASH FLOW
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('SMART CASH FLOW - Sistem Keuangan Otomatis')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ status: 'empty_body' });
    }

    var body = JSON.parse(e.postData.contents);
    if (!body) {
      return jsonResponse_({ status: 'invalid_json' });
    }

    // JALUR 0: Web App External JSON API (Vercel / Hybrid Frontend — bebas CORS via text/plain)
    if (body.webAction) {
      return jsonResponse_(handleWebApiRequest_(body));
    }

    // JALUR 1: Webhook Fonnte (WhatsApp tanpa Meta/Facebook — scan QR)
    if (body.sender && (body.message !== undefined || body.url !== undefined)) {
      return jsonResponse_(handleIncomingFonnteWebhook_(body));
    }

    // JALUR 2: Webhook Resmi Meta WhatsApp Business Cloud API
    if (!body.entry || !body.entry.length) {
      return jsonResponse_({ status: 'no_entry' });
    }

    var entry = body.entry[0];
    var changes = entry.changes || [];
    if (!changes.length || !changes[0].value) {
      return jsonResponse_({ status: 'no_changes' });
    }

    var value = changes[0].value;
    var messages = value.messages || [];
    if (!messages.length) {
      // Event delivery/read status dari Meta, abaikan dengan tenang
      return jsonResponse_({ status: 'ignored_status_event' });
    }

    var msg = messages[0];
    var senderRaw = String(msg.from || '');
    var senderNorm = normalizePhone_(senderRaw);
    var adminWa = normalizePhone_(getProp_('ADMIN_WA_NUMBER', ''));
    var waMsgId = String(msg.id || '');

    // Keamanan 1 Admin: Hanya proses pesan dari nomor Admin yang terdaftar
    if (!adminWa || senderNorm !== adminWa) {
      appendWebhookLog_(waMsgId, senderNorm, 'Ditolak', 'Nomor bukan Admin terdaftar (Meta)');
      return jsonResponse_({ status: 'unauthorized_sender' });
    }

    // Pencegahan Duplikasi Retry Meta (Cache + Lock + Sheet Check)
    if (waMsgId && isDuplicateWaMessage_(waMsgId)) {
      return jsonResponse_({ status: 'duplicate_ignored' });
    }

    var result = handleIncomingAdminMessage_(msg, senderRaw);
    return jsonResponse_(result);
  } catch (err) {
    appendWebhookLog_('', '', 'Error', 'doPost exception: ' + err.message);
    return jsonResponse_({ status: 'error', message: err.message });
  }
}

/**
 * Handler Webhook Fonnte (WhatsApp Gateway Indonesia tanpa akun Facebook/Meta).
 * Payload umum Fonnte: { device, sender, message, text, member, name, location, url, filename, extension, inboxid }
 */
function handleIncomingFonnteWebhook_(body) {
  // Abaikan pesan dari grup (jika ada field member atau sender mengandung @g.us)
  var rawSender = String(body.sender || '');
  if (rawSender.indexOf('@g.us') >= 0 || (body.member && String(body.member).trim() !== '')) {
    return { status: 'ignored_group_message' };
  }

  var senderNorm = normalizePhone_(rawSender.split('@')[0]);
  var adminWa = normalizePhone_(getProp_('ADMIN_WA_NUMBER', ''));
  var textBody = String(body.message || body.text || '').trim();
  var mediaUrl = String(body.url || '').trim();
  var mediaFilename = String(body.filename || '').trim();
  var waMsgId = body.inboxid
    ? ('FONNTE-' + String(body.inboxid))
    : ('FONNTE-' + senderNorm + '-' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, textBody + '|' + mediaUrl)).substring(0, 14));

  // Keamanan 1 Admin: Hanya terima pesan dari ADMIN_WA_NUMBER
  if (!adminWa || senderNorm !== adminWa) {
    appendWebhookLog_(waMsgId, senderNorm, 'Ditolak', 'Nomor bukan Admin terdaftar (Fonnte)');
    return { status: 'unauthorized_sender' };
  }

  if (!textBody && !mediaUrl) {
    return { status: 'empty_fonnte_message' };
  }

  // Pencegahan Duplikasi
  if (isDuplicateWaMessage_(waMsgId)) {
    return { status: 'duplicate_ignored' };
  }

  // Perintah Cepat WhatsApp via Fonnte
  if (!mediaUrl && textBody) {
    var upperCmd = textBody.toUpperCase().replace(/\s+/g, ' ').trim();
    if (upperCmd === 'SALDO' || upperCmd === 'CEK SALDO') {
      sendFonnteText_(senderNorm, buildWaSaldoReply_());
      appendWebhookLog_(waMsgId, senderNorm, 'Perintah', 'Fonnte: SALDO');
      return { status: 'command_saldo' };
    }
    if (upperCmd === 'REKAP' || upperCmd === 'REKAP HARI INI' || upperCmd === 'REKAP HARIAN') {
      sendFonnteText_(senderNorm, buildWaRekapReply_('harian'));
      appendWebhookLog_(waMsgId, senderNorm, 'Perintah', 'Fonnte: REKAP HARIAN');
      return { status: 'command_rekap_harian' };
    }
    if (upperCmd === 'REKAP BULAN' || upperCmd === 'REKAP BULAN INI' || upperCmd === 'REKAP BULANAN') {
      sendFonnteText_(senderNorm, buildWaRekapReply_('bulanan'));
      appendWebhookLog_(waMsgId, senderNorm, 'Perintah', 'Fonnte: REKAP BULANAN');
      return { status: 'command_rekap_bulanan' };
    }
    if (upperCmd === 'BANTUAN' || upperCmd === 'HELP' || upperCmd === 'MENU') {
      sendFonnteText_(senderNorm, buildWaHelpReply_());
      appendWebhookLog_(waMsgId, senderNorm, 'Perintah', 'Fonnte: BANTUAN');
      return { status: 'command_help' };
    }
  }

  var mediaBlob = null;
  var mediaMime = '';
  if (mediaUrl) {
    mediaBlob = downloadFonnteMedia_(mediaUrl, mediaFilename);
    if (mediaBlob) {
      mediaMime = mediaBlob.getContentType() || 'image/jpeg';
    }
  }

  var recordRes = processAndSaveWaTransaction_({
    textBody: textBody,
    mediaBlob: mediaBlob,
    mediaMime: mediaMime,
    sumberInput: mediaBlob ? 'WhatsApp Fonnte Media' : 'WhatsApp Fonnte',
    waMsgId: waMsgId,
    sender: senderNorm
  });

  sendFonnteText_(senderNorm, recordRes.replyText);
  if (!recordRes.success) {
    appendWebhookLog_(waMsgId, senderNorm, 'Gagal', 'Fonnte: ' + (recordRes.error || 'Nominal tidak terbaca'));
    return { status: 'parse_failed' };
  }

  appendWebhookLog_(waMsgId, senderNorm, 'Sukses', 'Fonnte: Tercatat ' + recordRes.trx.id);
  return { status: 'recorded', id: recordRes.trx.id };
}

/**
 * Mengunduh lampiran foto/PDF dari URL webhook Fonnte.
 */
function downloadFonnteMedia_(mediaUrl, filename) {
  if (!mediaUrl) return null;
  try {
    var resp = UrlFetchApp.fetch(mediaUrl, {
      method: 'get',
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() !== 200) {
      Logger.log('Gagal unduh media Fonnte: HTTP ' + resp.getResponseCode());
      return null;
    }
    var blob = resp.getBlob();
    var ext = getExtensionFromMime_(blob.getContentType());
    blob.setName(filename || ('bukti_fonnte_' + new Date().getTime() + '.' + ext));
    return blob;
  } catch (err) {
    Logger.log('Error unduh media Fonnte: ' + err.message);
    return null;
  }
}

/**
 * Mengirim balasan teks ke WhatsApp melalui API Fonnte.
 */
function sendFonnteText_(targetNumber, messageText) {
  var token = getProp_('FONNTE_TOKEN', '');
  if (!token || !targetNumber) {
    Logger.log('Fonnte reply skipped (FONNTE_TOKEN belum disetel). Pesan:\n' + messageText);
    return false;
  }

  try {
    var resp = UrlFetchApp.fetch('https://api.fonnte.com/send', {
      method: 'post',
      headers: {
        Authorization: token
      },
      payload: {
        target: normalizePhone_(targetNumber),
        message: String(messageText || '')
      },
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) {
      Logger.log('Gagal kirim Fonnte: HTTP ' + resp.getResponseCode() + ' ' + resp.getContentText());
      return false;
    }
    return true;
  } catch (err) {
    Logger.log('Exception kirim Fonnte: ' + err.message);
    return false;
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Router aman berbasis allowlist untuk panggilan JSON API dari Frontend eksternal (Vercel).
 * Menggunakan POST text/plain agar bebas CORS preflight di Google Apps Script.
 */
function handleWebApiRequest_(body) {
  try {
    var action = String(body.webAction || '');
    var args = Array.isArray(body.args) ? body.args : [];
    var data = null;

    if (action === 'apiLogin') data = apiLogin(args[0]);
    else if (action === 'apiLogout') data = apiLogout(args[0]);
    else if (action === 'apiGetDashboard') data = apiGetDashboard(args[0], args[1], args[2], args[3]);
    else if (action === 'apiGetTransactions') data = apiGetTransactions(args[0], args[1]);
    else if (action === 'apiUpdateTransaction') data = apiUpdateTransaction(args[0], args[1]);
    else if (action === 'apiDeleteTransaction') data = apiDeleteTransaction(args[0], args[1]);
    else if (action === 'apiGetReport') data = apiGetReport(args[0], args[1]);
    else if (action === 'apiGetSettings') data = apiGetSettings(args[0]);
    else if (action === 'apiSaveSettings') data = apiSaveSettings(args[0], args[1]);
    else if (action === 'apiAddCategory') data = apiAddCategory(args[0], args[1]);
    else if (action === 'apiToggleCategory') data = apiToggleCategory(args[0], args[1]);
    else if (action === 'apiSimulateWhatsApp') data = apiSimulateWhatsApp(args[0], args[1]);
    else if (action === 'apiQuickRecordAI') data = apiQuickRecordAI(args[0], args[1]);
    else if (action === 'apiGetBooks') data = apiGetBooks(args[0]);
    else if (action === 'apiAddBook') data = apiAddBook(args[0], args[1]);
    else if (action === 'apiUpdateBook') data = apiUpdateBook(args[0], args[1]);
    else if (action === 'apiDeleteBook') data = apiDeleteBook(args[0], args[1]);
    else return { ok: false, error: 'Aksi API tidak dikenal: ' + action };

    return { ok: true, data: data };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Terjadi kesalahan server.' };
  }
}

// ============================================================================
// 2. PEMROSESAN PESAN WHATSAPP, PERINTAH CEPAT, MEDIA DRIVE & AI GEMINI
// ============================================================================

function handleIncomingAdminMessage_(msg, replyTo) {
  var waMsgId = String(msg.id || '');
  var msgType = String(msg.type || '');
  var textBody = '';
  var mediaId = '';
  var mediaMime = '';
  var mediaFilename = '';
  var sumberInput = 'WhatsApp Teks';

  if (msgType === 'text' && msg.text) {
    textBody = String(msg.text.body || '').trim();
  } else if (msgType === 'image' && msg.image) {
    mediaId = String(msg.image.id || '');
    mediaMime = String(msg.image.mime_type || 'image/jpeg');
    textBody = String(msg.image.caption || '').trim();
    sumberInput = 'WhatsApp Media';
  } else if (msgType === 'document' && msg.document) {
    mediaId = String(msg.document.id || '');
    mediaMime = String(msg.document.mime_type || 'application/pdf');
    mediaFilename = String(msg.document.filename || 'nota.pdf');
    textBody = String(msg.document.caption || '').trim();
    sumberInput = 'WhatsApp Media';
  } else {
    sendWhatsAppText_(replyTo, 'Maaf, format pesan "' + msgType + '" belum didukung. Silakan kirim teks transaksi, foto nota, atau dokumen PDF.');
    appendWebhookLog_(waMsgId, replyTo, 'Diabaikan', 'Tipe pesan tidak didukung: ' + msgType);
    return { status: 'unsupported_type' };
  }

  // Cek Perintah Cepat WhatsApp (jika tidak ada media lampiran)
  if (!mediaId && textBody) {
    var upperCmd = textBody.toUpperCase().replace(/\s+/g, ' ').trim();
    if (upperCmd === 'SALDO' || upperCmd === 'CEK SALDO') {
      var saldoReply = buildWaSaldoReply_();
      sendWhatsAppText_(replyTo, saldoReply);
      appendWebhookLog_(waMsgId, replyTo, 'Perintah', 'Perintah SALDO');
      return { status: 'command_saldo' };
    }
    if (upperCmd === 'REKAP' || upperCmd === 'REKAP HARI INI' || upperCmd === 'REKAP HARIAN') {
      var dailyReply = buildWaRekapReply_('harian');
      sendWhatsAppText_(replyTo, dailyReply);
      appendWebhookLog_(waMsgId, replyTo, 'Perintah', 'Perintah REKAP HARIAN');
      return { status: 'command_rekap_harian' };
    }
    if (upperCmd === 'REKAP BULAN' || upperCmd === 'REKAP BULAN INI' || upperCmd === 'REKAP BULANAN') {
      var monthlyReply = buildWaRekapReply_('bulanan');
      sendWhatsAppText_(replyTo, monthlyReply);
      appendWebhookLog_(waMsgId, replyTo, 'Perintah', 'Perintah REKAP BULANAN');
      return { status: 'command_rekap_bulanan' };
    }
    if (upperCmd === 'BANTUAN' || upperCmd === 'HELP' || upperCmd === 'MENU') {
      sendWhatsAppText_(replyTo, buildWaHelpReply_());
      appendWebhookLog_(waMsgId, replyTo, 'Perintah', 'Perintah BANTUAN');
      return { status: 'command_help' };
    }
  }

  // Unduh media dari Meta Graph API jika ada foto/PDF bukti
  var mediaBlob = null;
  if (mediaId) {
    mediaBlob = downloadWhatsAppMedia_(mediaId, mediaMime, mediaFilename);
  }

  // Proses ekstraksi AI/OCR + penyimpanan ke Sheets & Drive
  var recordRes = processAndSaveWaTransaction_({
    textBody: textBody,
    mediaBlob: mediaBlob,
    mediaMime: mediaMime,
    sumberInput: sumberInput,
    waMsgId: waMsgId,
    sender: replyTo
  });

  if (!recordRes.success) {
    sendWhatsAppText_(replyTo, recordRes.replyText);
    appendWebhookLog_(waMsgId, replyTo, 'Gagal', recordRes.error || 'Nominal tidak terbaca');
    return { status: 'parse_failed' };
  }

  sendWhatsAppText_(replyTo, recordRes.replyText);
  appendWebhookLog_(waMsgId, replyTo, 'Sukses', 'Tercatat ' + recordRes.trx.id);
  return { status: 'recorded', id: recordRes.trx.id };
}

/**
 * Core processor untuk mencatat transaksi dari teks/media WA (juga dipakai fitur Uji Simulasi di Pengaturan).
 */
function processAndSaveWaTransaction_(input) {
  var settings = readSettingsMap_();
  var activeBooks = getActiveBooks_();
  var defaultKas = sanitizeJenisKas_(settings.DefaultJenisKas || '', activeBooks);
  var activeCategories = getActiveCategoriesList_();

  var parsed = parseTransactionWithGemini_(
    input.textBody || '',
    input.mediaBlob || null,
    input.mediaMime || '',
    activeCategories,
    defaultKas,
    activeBooks
  );

  // Fallback parser lokal jika Gemini gagal / belum dikonfigurasi
  if (!parsed || !parsed.nominal || parsed.nominal <= 0) {
    if (input.textBody) {
      parsed = fallbackParseText_(input.textBody, defaultKas, activeBooks);
    }
  }

  if (!parsed || !parsed.nominal || parsed.nominal <= 0) {
    var exKas = activeBooks.length ? activeBooks[0].nama : 'Kantor';
    return {
      success: false,
      error: 'Nominal transaksi tidak ditemukan',
      replyText: 'Transaksi belum dapat dicatat karena nominal tidak terbaca dengan jelas.\n\nContoh format:\n- ' + exKas + ' beli kertas A4 110rb\n- Makan siang 45000\n\nAtau kirim foto nota dengan keterangan nominal.'
    };
  }

  var jenisKas = sanitizeJenisKas_(parsed.jenisKas || defaultKas, activeBooks);
  var bookObj = findBookByName_(activeBooks, jenisKas);
  var usesSub = bookObj ? bookObj.pakaiSubAcara : false;
  var namaKegiatan = usesSub ? cleanText_(parsed.namaKegiatan || 'Kegiatan Umum', 80) : '-';
  var tipe = parsed.tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran';
  var kategori = cleanText_(parsed.kategori || (tipe === 'Pemasukan' ? 'Pemasukan Lainnya' : 'Pengeluaran Lainnya'), 60);
  var nominal = Math.abs(Math.round(Number(parsed.nominal) || 0));
  var tanggal = isValidDateStr_(parsed.tanggal) ? parsed.tanggal : formatWibDate_(new Date());
  var keterangan = cleanText_(parsed.keterangan || input.textBody || 'Transaksi via WhatsApp', 220);

  // LockService untuk penomoran sekuensial aman (MAX + 1) & anti-tabrakan
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    if (!sheet) {
      throw new Error('Sheet Transaksi belum dibuat. Jalankan setupDatabase() terlebih dahulu.');
    }

    var trxId = generateNextTrxId_(sheet, tanggal);
    var waktuCatat = formatWibDateTime_(new Date());

    // Simpan bukti foto/PDF ke Google Drive jika ada
    var linkBukti = '';
    var idFileDrive = '';
    if (input.mediaBlob) {
      var savedFile = saveProofToDrive_(input.mediaBlob, jenisKas, tanggal, trxId, settings.DriveFolderId);
      linkBukti = savedFile.url;
      idFileDrive = savedFile.id;
    }

    var rowData = [
      trxId,
      tanggal,
      waktuCatat,
      jenisKas,
      namaKegiatan,
      tipe,
      kategori,
      nominal,
      keterangan,
      linkBukti,
      idFileDrive,
      input.sumberInput || 'WhatsApp Teks',
      cleanText_(input.textBody || (input.mediaBlob ? '[Lampiran Media]' : ''), 300),
      input.waMsgId || '',
      'Aktif'
    ];

    var targetRow = sheet.getLastRow() + 1;
    // Pastikan kolom Tanggal & WaktuCatat berformat teks murni agar tidak digeser timezone Sheets
    sheet.getRange(targetRow, COL_TRX.TANGGAL + 1, 1, 2).setNumberFormat('@');
    sheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
    sheet.getRange(targetRow, COL_TRX.NOMINAL + 1).setNumberFormat('#,##0');
    SpreadsheetApp.flush();

    var balances = computeAllBalances_();
    var bookSaldo = balances.byKas[jenisKas] ? balances.byKas[jenisKas].saldo : 0;
    var bookLabel = bookObj ? bookObj.label : ('Keuangan ' + jenisKas);

    var lines = [
      '*SMART CASH FLOW - TERCATAT*',
      '---------------------------',
      'Kode: ' + trxId,
      'Tanggal: ' + formatIndoDate_(tanggal),
      'Buku Kas: ' + bookLabel
    ];
    if (usesSub && namaKegiatan && namaKegiatan !== '-') {
      lines.push('Acara/Sub: ' + namaKegiatan);
    }
    lines.push('Tipe: ' + tipe);
    lines.push('Kategori: ' + kategori);
    lines.push('Nominal: ' + formatRupiah_(nominal));
    lines.push('Ket: ' + keterangan);
    if (linkBukti) {
      lines.push('Bukti Drive: ' + linkBukti);
    }
    lines.push('---------------------------');
    lines.push('*Saldo ' + jenisKas + ' Saat Ini: ' + formatRupiah_(bookSaldo) + '*');
    lines.push('Total Gabungan: ' + formatRupiah_(balances.totalGabungan));

    return {
      success: true,
      trx: {
        id: trxId,
        tanggal: tanggal,
        waktuCatat: waktuCatat,
        jenisKas: jenisKas,
        namaKegiatan: namaKegiatan,
        tipe: tipe,
        kategori: kategori,
        nominal: nominal,
        keterangan: keterangan,
        linkBukti: linkBukti
      },
      balances: balances,
      replyText: lines.join('\n')
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Ekstraksi transaksi menggunakan Google Gemini API (Multimodal: Teks + Foto Nota + PDF).
 */
function parseTransactionWithGemini_(textBody, mediaBlob, mediaMime, categories, defaultKas, activeBooks) {
  var apiKey = getProp_('GEMINI_API_KEY', '');
  if (!apiKey) {
    return null;
  }

  var books = activeBooks || getActiveBooks_();
  var bookNames = [];
  var subBooks = [];
  for (var b = 0; b < books.length; b++) {
    bookNames.push(books[b].nama);
    if (books[b].pakaiSubAcara) subBooks.push(books[b].nama);
  }

  var model = getProp_('GEMINI_MODEL', DEFAULT_GEMINI_MODEL) || DEFAULT_GEMINI_MODEL;
  var todayStr = formatWibDate_(new Date());
  var catNames = [];
  for (var i = 0; i < categories.length; i++) {
    catNames.push(categories[i].jenisKas + '/' + categories[i].tipe + ': ' + categories[i].nama);
  }

  var systemPrompt = [
    'Anda adalah asisten pencatatan akuntansi SMART CASH FLOW untuk 1 Admin di Indonesia.',
    'Tugas Anda: baca pesan teks dan/atau gambar struk/nota/PDF yang dilampirkan, lalu keluarkan HANYA objek JSON valid tanpa markdown.',
    'Hari ini (WIB): ' + todayStr + '.',
    'Jenis kas yang tersedia HANYA nilai persis berikut: ' + bookNames.map(function (x) { return '"' + x + '"'; }).join(', ') + '.',
    'Aturan penentuan jenisKas:',
    '- Cocokkan pesan dengan nama/konteks salah satu jenis kas aktif di atas (termasuk jika disebut nama kasnya secara langsung).',
    (subBooks.length > 0 ? '- Khusus untuk kas [' + subBooks.join(', ') + '], isi kolom namaKegiatan dengan nama acara/proyeknya (jika tidak disebut isi "Kegiatan Umum"). Untuk kas lain isi "-".' : '- Isi namaKegiatan dengan "-".'),
    '- Jika sama sekali tidak ada petunjuk jenis kas, gunakan default: "' + defaultKas + '".',
    'Aturan tipe: "Pemasukan" (terima, masuk, gaji, pendapatan, jual, sponsor, donasi masuk, iuran, bayar klien, transfer masuk) atau "Pengeluaran" (beli, bayar, keluar, belanja, DP, ongkir, biaya, konsumsi, struk belanja).',
    'Daftar kategori acuan:\n' + catNames.join('\n'),
    'Pilih kategori yang paling sesuai dari daftar di atas, atau buat nama kategori singkat yang jelas jika tidak ada yang cocok.',
    'Nominal wajib angka integer murni dalam Rupiah (contoh: 50rb -> 50000, 1.5jt -> 1500000, Rp 125.000 -> 125000). Jika struk memiliki beberapa item, ambil TOTAL AKHIR yang dibayarkan.',
    'Format JSON wajib persis:',
    '{"jenisKas":"' + bookNames.join('|') + '","namaKegiatan":"-","tipe":"Pemasukan|Pengeluaran","kategori":"...","nominal":0,"tanggal":"yyyy-MM-dd","keterangan":"ringkasan singkat max 150 karakter"}'
  ].join('\n');

  var parts = [{ text: systemPrompt + '\n\nPesan Admin: ' + (textBody || '(Tidak ada teks, baca dari gambar/PDF terlampir)') }];

  if (mediaBlob) {
    var base64Data = Utilities.base64Encode(mediaBlob.getBytes());
    var safeMime = mediaMime || mediaBlob.getContentType() || 'image/jpeg';
    parts.push({
      inline_data: {
        mime_type: safeMime,
        data: base64Data
      }
    });
  }

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(apiKey);
  var payload = {
    contents: [{ parts: parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json'
    }
  };

  try {
    var resp = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) {
      Logger.log('Gemini API HTTP ' + resp.getResponseCode() + ': ' + resp.getContentText());
      return null;
    }

    var json = JSON.parse(resp.getContentText());
    var rawText = json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts && json.candidates[0].content.parts[0]
      ? json.candidates[0].content.parts[0].text
      : '';

    if (!rawText) {
      return null;
    }

    // Bersihkan kemungkinan blok markdown ```json ... ```
    var cleaned = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
    var startIdx = cleaned.indexOf('{');
    var endIdx = cleaned.lastIndexOf('}');
    if (startIdx >= 0 && endIdx > startIdx) {
      cleaned = cleaned.substring(startIdx, endIdx + 1);
    }

    var data = JSON.parse(cleaned);
    data.nominal = parseNominal_(data.nominal);
    return data;
  } catch (err) {
    Logger.log('Gemini parse error: ' + err.message);
    return null;
  }
}

/**
 * Fallback parser lokal berbasis pola bahasa Indonesia jika Gemini sementara tidak tersedia.
 */
function fallbackParseText_(text, defaultKas, activeBooks) {
  var books = activeBooks || getActiveBooks_();
  var lower = String(text || '').toLowerCase();
  var jenisKas = sanitizeJenisKas_(defaultKas, books);
  var matched = false;

  // 1. Cocokkan langsung nama buku kas aktif (mendukung kas kustom yang ditambahkan Admin!)
  for (var i = 0; i < books.length; i++) {
    var bn = books[i].nama.toLowerCase();
    var bnTag = '#' + bn.replace(/\s+/g, '');
    if (lower.indexOf(bn) >= 0 || lower.indexOf(bnTag) >= 0) {
      jenisKas = books[i].nama;
      matched = true;
      break;
    }
  }

  // 2. Cocokkan kata kunci umum jika belum cocok nama persis
  if (!matched) {
    if (/\b(kantor|proyek|klien|atk|operasional|rapat|invoice)\b/.test(lower) && findBookByName_(books, 'Kantor')) {
      jenisKas = findBookByName_(books, 'Kantor').nama;
    } else if (/\b(kegiatan|acara|panitia|kepanitiaan|event|baksos|gathering|hut|turnamen|seminar)\b/.test(lower) && findBookByName_(books, 'Kegiatan')) {
      jenisKas = findBookByName_(books, 'Kegiatan').nama;
    } else if (/\b(pribadi|sendiri|keluarga|rumah|jajan)\b/.test(lower) && findBookByName_(books, 'Pribadi')) {
      jenisKas = findBookByName_(books, 'Pribadi').nama;
    }
  }

  var tipe = 'Pengeluaran';
  if (/\b(masuk|terima|dapat|gaji|pendapatan|jual|penjualan|sponsor|donasi|iuran|pemasukan|bonus|profit|omzet|bayar klien)\b/.test(lower)) {
    tipe = 'Pemasukan';
  }

  var nominal = extractNominalFromIndoText_(text);
  var bookObj = findBookByName_(books, jenisKas);
  var namaKegiatan = (bookObj && bookObj.pakaiSubAcara) ? 'Kegiatan Umum' : '-';

  return {
    jenisKas: jenisKas,
    namaKegiatan: namaKegiatan,
    tipe: tipe,
    kategori: tipe === 'Pemasukan' ? 'Pemasukan Lainnya' : 'Pengeluaran Lainnya',
    nominal: nominal,
    tanggal: formatWibDate_(new Date()),
    keterangan: cleanText_(text, 180)
  };
}

function extractNominalFromIndoText_(text) {
  var str = String(text || '').toLowerCase();

  // Tangkap pola seperti 1.5jt, 2,5 juta, 150rb, 50k
  var suffixMatch = str.match(/(\d+(?:[.,]\d+)?)\s*(juta|jt|ribu|rb|k)\b/);
  if (suffixMatch) {
    var baseNum = parseFloat(suffixMatch[1].replace(',', '.'));
    var unit = suffixMatch[2];
    if (!isNaN(baseNum)) {
      if (unit === 'juta' || unit === 'jt') return Math.round(baseNum * 1000000);
      if (unit === 'ribu' || unit === 'rb' || unit === 'k') return Math.round(baseNum * 1000);
    }
  }

  // Tangkap angka biasa berformat ribuan atau polos (minimal 3 digit agar tidak tertukar jumlah barang "2 rim")
  var numMatches = str.match(/(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,})/g);
  if (numMatches && numMatches.length > 0) {
    var best = 0;
    for (var i = 0; i < numMatches.length; i++) {
      var val = parseNominal_(numMatches[i]);
      if (val > best) best = val;
    }
    return best;
  }

  return 0;
}

/**
 * Mengunduh file media (foto/PDF) dari WhatsApp Business Cloud API.
 */
function downloadWhatsAppMedia_(mediaId, mimeType, filename) {
  var token = getProp_('WA_ACCESS_TOKEN', '');
  if (!token || !mediaId) return null;

  var metaUrl = 'https://graph.facebook.com/' + WA_GRAPH_VERSION + '/' + encodeURIComponent(mediaId);
  var metaResp = UrlFetchApp.fetch(metaUrl, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });

  if (metaResp.getResponseCode() !== 200) {
    Logger.log('Gagal mengambil URL media WA: ' + metaResp.getContentText());
    return null;
  }

  var metaJson = JSON.parse(metaResp.getContentText());
  if (!metaJson || !metaJson.url) return null;

  var fileResp = UrlFetchApp.fetch(metaJson.url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });

  if (fileResp.getResponseCode() !== 200) {
    Logger.log('Gagal mengunduh file media WA: HTTP ' + fileResp.getResponseCode());
    return null;
  }

  var blob = fileResp.getBlob();
  var ext = getExtensionFromMime_(mimeType || blob.getContentType());
  blob.setName(filename || ('bukti_' + new Date().getTime() + '.' + ext));
  return blob;
}

/**
 * Menyimpan bukti transaksi ke Google Drive: SMART CASH FLOW / [JenisKas] / [YYYY-MM]
 */
function saveProofToDrive_(blob, jenisKas, tanggal, trxId, rootFolderId) {
  var rootFolder = null;
  if (rootFolderId) {
    try {
      rootFolder = DriveApp.getFolderById(rootFolderId);
    } catch (e) {
      rootFolder = null;
    }
  }
  if (!rootFolder) {
    var roots = DriveApp.getFoldersByName('SMART CASH FLOW');
    rootFolder = roots.hasNext() ? roots.next() : DriveApp.createFolder('SMART CASH FLOW');
  }

  var kasFolders = rootFolder.getFoldersByName(jenisKas);
  var kasFolder = kasFolders.hasNext() ? kasFolders.next() : rootFolder.createFolder(jenisKas);

  var ym = String(tanggal || formatWibDate_(new Date())).substring(0, 7);
  var monthFolders = kasFolder.getFoldersByName(ym);
  var monthFolder = monthFolders.hasNext() ? monthFolders.next() : kasFolder.createFolder(ym);

  var ext = getExtensionFromMime_(blob.getContentType());
  blob.setName(trxId + '_' + jenisKas + '.' + ext);

  var file = monthFolder.createFile(blob);
  return {
    id: file.getId(),
    url: file.getUrl()
  };
}

/**
 * Mengirim pesan balasan teks melalui WhatsApp Business Cloud API.
 */
function sendWhatsAppText_(toNumber, messageText) {
  var token = getProp_('WA_ACCESS_TOKEN', '');
  var phoneId = getProp_('WA_PHONE_NUMBER_ID', '');
  if (!token || !phoneId || !toNumber) {
    Logger.log('WA reply skipped (token/phoneId belum disetel). Pesan:\n' + messageText);
    return false;
  }

  var url = 'https://graph.facebook.com/' + WA_GRAPH_VERSION + '/' + encodeURIComponent(phoneId) + '/messages';
  var payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalizePhone_(toNumber),
    type: 'text',
    text: {
      preview_url: false,
      body: String(messageText || '')
    }
  };

  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) {
    Logger.log('Gagal kirim WA: HTTP ' + resp.getResponseCode() + ' ' + resp.getContentText());
    return false;
  }
  return true;
}

function buildWaSaldoReply_() {
  var bal = computeAllBalances_();
  var books = bal.books || getActiveBooks_();
  var lines = [
    '*SMART CASH FLOW - CEK SALDO*',
    'Per ' + formatWibDateTime_(new Date()) + ' WIB',
    '---------------------------'
  ];

  for (var i = 0; i < books.length; i++) {
    var bk = books[i];
    var bStat = bal.byKas[bk.nama] || { saldo: bk.saldoAwal };
    lines.push((i + 1) + '. ' + bk.label + ': ' + formatRupiah_(bStat.saldo));
  }

  lines.push('---------------------------');
  lines.push('*TOTAL REKAP GABUNGAN:*');
  lines.push('*' + formatRupiah_(bal.totalGabungan) + '*');

  if (bal.eventRecap && bal.eventRecap.length > 0) {
    lines.push('');
    lines.push('Rincian Saldo per Acara/Sub:');
    var maxEv = Math.min(bal.eventRecap.length, 5);
    for (var e = 0; e < maxEv; e++) {
      var ev = bal.eventRecap[e];
      lines.push('- ' + ev.namaKegiatan + ': ' + formatRupiah_(ev.saldo));
    }
  }
  return lines.join('\n');
}

function buildWaRekapReply_(mode) {
  var today = formatWibDate_(new Date());
  var ym = today.substring(0, 7);
  var books = getActiveBooks_();
  var rows = readAllActiveTransactions_();

  var totals = {};
  for (var b = 0; b < books.length; b++) {
    totals[books[b].nama] = { label: books[b].label, in: 0, out: 0, count: 0 };
  }

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var match = mode === 'harian' ? (r.tanggal === today) : (r.tanggal.substring(0, 7) === ym);
    if (!match || !totals[r.jenisKas]) continue;
    totals[r.jenisKas].count++;
    if (r.tipe === 'Pemasukan') totals[r.jenisKas].in += r.nominal;
    else totals[r.jenisKas].out += r.nominal;
  }

  var title = mode === 'harian'
    ? '*REKAP HARI INI (' + formatIndoDate_(today) + ')*'
    : '*REKAP BULAN INI (' + ym + ')*';

  var lines = [title, '---------------------------'];
  var grandIn = 0;
  var grandOut = 0;

  for (var k = 0; k < books.length; k++) {
    var kas = books[k].nama;
    var t = totals[kas];
    grandIn += t.in;
    grandOut += t.out;
    lines.push('*' + t.label + '* (' + t.count + ' trx)');
    lines.push('  Masuk : ' + formatRupiah_(t.in));
    lines.push('  Keluar: ' + formatRupiah_(t.out));
  }

  lines.push('---------------------------');
  lines.push('*Total Gabungan Periode:*');
  lines.push('Masuk : ' + formatRupiah_(grandIn));
  lines.push('Keluar: ' + formatRupiah_(grandOut));
  lines.push('Selisih: ' + formatRupiah_(grandIn - grandOut));

  return lines.join('\n');
}

function buildWaHelpReply_() {
  var books = getActiveBooks_();
  var kasListStr = books.map(function (b) { return b.nama; }).join(', ');
  return [
    '*PANDUAN SMART CASH FLOW*',
    '---------------------------',
    'Buku Kas Aktif: ' + kasListStr,
    '',
    'Kirim pesan biasa atau foto/PDF nota untuk mencatat otomatis:',
    '1. "' + (books[0] ? books[0].nama : 'Kantor') + ' beli kertas A4 110rb"',
    '2. "Makan siang 45000"',
    '3. Kirim foto struk / PDF + keterangan singkat',
    '',
    '*Perintah Cepat:*',
    '- Ketik *SALDO* : Cek saldo seluruh buku kas & gabungan',
    '- Ketik *REKAP* : Rekap transaksi hari ini',
    '- Ketik *REKAP BULAN* : Rekap transaksi bulan ini',
    '- Ketik *BANTUAN* : Tampilkan panduan ini'
  ].join('\n');
}

// ============================================================================
// 3. AUTENTIKASI ADMIN (PIN) & SESSION TOKEN
// ============================================================================

function apiLogin(pinInput) {
  var configuredPin = getProp_('ADMIN_PIN', '');
  var isDefaultPin = !configuredPin;
  var expectedPin = configuredPin || '123456';
  var cleanPin = String(pinInput || '').trim();

  if (!cleanPin || cleanPin !== expectedPin) {
    return {
      success: false,
      message: 'PIN Admin salah. Silakan periksa kembali.'
    };
  }

  var token = Utilities.getUuid();
  CacheService.getScriptCache().put('SCF_SESSION_' + token, 'OK', SESSION_TTL_SEC);

  var settings = readSettingsMap_();
  var activeBooks = getActiveBooks_();
  return {
    success: true,
    token: token,
    isDefaultPin: isDefaultPin,
    appName: settings.NamaAplikasi || 'SMART CASH FLOW',
    ownerName: settings.NamaPemilik || 'Admin Keuangan',
    books: activeBooks,
    configHealth: getConfigHealth_()
  };
}

function apiLogout(token) {
  if (token) {
    CacheService.getScriptCache().remove('SCF_SESSION_' + String(token));
  }
  return { success: true };
}

function assertAuth_(token) {
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }
  var val = CacheService.getScriptCache().get('SCF_SESSION_' + String(token));
  if (val !== 'OK') {
    throw new Error('AUTH_EXPIRED');
  }
}

function getConfigHealth_() {
  return {
    adminPinSet: Boolean(getProp_('ADMIN_PIN', '')),
    adminWaSet: Boolean(getProp_('ADMIN_WA_NUMBER', '')),
    fonnteTokenSet: Boolean(getProp_('FONNTE_TOKEN', '')),
    waTokenSet: Boolean(getProp_('WA_ACCESS_TOKEN', '')),
    waPhoneIdSet: Boolean(getProp_('WA_PHONE_NUMBER_ID', '')),
    waVerifySet: Boolean(getProp_('WA_VERIFY_TOKEN', '')),
    geminiKeySet: Boolean(getProp_('GEMINI_API_KEY', '')),
    geminiModel: getProp_('GEMINI_MODEL', DEFAULT_GEMINI_MODEL) || DEFAULT_GEMINI_MODEL
  };
}

// ============================================================================
// 4. API DASHBOARD, BUKU KAS, RIWAYAT & KOREKSI (PURE BACKEND FILTER/PAGINATION)
// ============================================================================

function apiGetDashboard(token, filterKas, periodeMode, periodeVal) {
  assertAuth_(token);

  var activeBooks = getActiveBooks_();
  var matchedBook = (filterKas && filterKas !== 'Semua') ? findBookByName_(activeBooks, filterKas) : null;
  var kasScope = matchedBook ? matchedBook.nama : 'Semua';
  var mode = periodeMode || 'bulanan'; // harian | bulanan | tahunan | semua
  var today = formatWibDate_(new Date());
  var targetPeriode = periodeVal || (mode === 'harian' ? today : (mode === 'tahunan' ? today.substring(0, 4) : today.substring(0, 7)));

  var settings = readSettingsMap_();
  var allTrx = readAllActiveTransactions_();
  var balances = computeAllBalancesFromList_(allTrx, activeBooks);

  var periodIncome = 0;
  var periodExpense = 0;
  var periodCount = 0;
  var scopedTrx = [];
  var categoryMap = {};
  var trendMap = {};

  for (var i = 0; i < allTrx.length; i++) {
    var t = allTrx[i];
    if (kasScope !== 'Semua' && t.jenisKas !== kasScope) continue;

    var inPeriod = true;
    if (mode === 'harian') {
      inPeriod = (t.tanggal === targetPeriode);
    } else if (mode === 'bulanan') {
      inPeriod = (t.tanggal.substring(0, 7) === targetPeriode);
    } else if (mode === 'tahunan') {
      inPeriod = (t.tanggal.substring(0, 4) === targetPeriode);
    }

    if (!inPeriod) continue;

    scopedTrx.push(t);
    periodCount++;
    if (t.tipe === 'Pemasukan') {
      periodIncome += t.nominal;
    } else {
      periodExpense += t.nominal;
      categoryMap[t.kategori] = (categoryMap[t.kategori] || 0) + t.nominal;
    }

    // Bucket grafik tren
    var bucketKey = mode === 'tahunan' ? t.tanggal.substring(0, 7) : t.tanggal;
    if (!trendMap[bucketKey]) {
      trendMap[bucketKey] = { label: bucketKey, income: 0, expense: 0 };
    }
    if (t.tipe === 'Pemasukan') trendMap[bucketKey].income += t.nominal;
    else trendMap[bucketKey].expense += t.nominal;
  }

  // Sortir transaksi terbaru untuk feed dashboard
  scopedTrx.sort(compareTrxDesc_);

  // Susun array grafik tren terurut kronologis
  var trendKeys = Object.keys(trendMap).sort();
  var trendLabels = [];
  var trendIncome = [];
  var trendExpense = [];
  for (var j = 0; j < trendKeys.length; j++) {
    var key = trendKeys[j];
    trendLabels.push(mode === 'tahunan' ? formatIndoMonth_(key) : formatShortDate_(key));
    trendIncome.push(trendMap[key].income);
    trendExpense.push(trendMap[key].expense);
  }

  // Susun array donat pengeluaran per kategori (urut terbesar)
  var catArr = [];
  var catKeys = Object.keys(categoryMap);
  for (var c = 0; c < catKeys.length; c++) {
    catArr.push({ nama: catKeys[c], total: categoryMap[catKeys[c]] });
  }
  catArr.sort(function (a, b) { return b.total - a.total; });

  var activeSaldo = kasScope === 'Semua'
    ? balances.totalGabungan
    : (balances.byKas[kasScope] ? balances.byKas[kasScope].saldo : 0);

  var compLabels = [];
  var compSaldo = [];
  var compIncome = [];
  var compExpense = [];
  for (var bi = 0; bi < activeBooks.length; bi++) {
    var bItem = activeBooks[bi];
    var bStat = balances.byKas[bItem.nama] || { saldo: 0, totalMasuk: 0, totalKeluar: 0 };
    compLabels.push(bItem.nama);
    compSaldo.push(bStat.saldo);
    compIncome.push(bStat.totalMasuk);
    compExpense.push(bStat.totalKeluar);
  }

  return {
    success: true,
    kasScope: kasScope,
    periodeMode: mode,
    periodeVal: targetPeriode,
    activeSaldo: activeSaldo,
    books: activeBooks,
    periodSummary: {
      income: periodIncome,
      expense: periodExpense,
      net: periodIncome - periodExpense,
      count: periodCount
    },
    balances: balances,
    charts: {
      trend: {
        labels: trendLabels,
        income: trendIncome,
        expense: trendExpense
      },
      categories: catArr.slice(0, 8),
      kasComparison: {
        labels: compLabels,
        saldo: compSaldo,
        income: compIncome,
        expense: compExpense
      }
    },
    recentTransactions: scopedTrx.slice(0, 8),
    categoriesMaster: getActiveCategoriesList_(),
    settings: {
      namaAplikasi: settings.NamaAplikasi || 'SMART CASH FLOW',
      namaPemilik: settings.NamaPemilik || 'Admin Keuangan',
      defaultJenisKas: sanitizeJenisKas_(settings.DefaultJenisKas || '', activeBooks)
    },
    syncedAt: formatWibDateTime_(new Date())
  };
}

/**
 * Search, Filter & Pagination Murni di Backend.
 */
function apiGetTransactions(token, params) {
  assertAuth_(token);
  params = params || {};

  var page = Math.max(1, parseInt(params.page, 10) || 1);
  var limit = Math.min(100, Math.max(5, parseInt(params.limit, 10) || 15));
  var search = String(params.search || '').trim().toLowerCase();
  var jenisKas = String(params.jenisKas || 'Semua');
  var namaKegiatan = String(params.namaKegiatan || 'Semua');
  var tipe = String(params.tipe || 'Semua');
  var kategori = String(params.kategori || 'Semua');
  var dateFrom = String(params.dateFrom || '').trim();
  var dateTo = String(params.dateTo || '').trim();

  var allTrx = readAllActiveTransactions_();
  var filtered = [];
  var filteredIncome = 0;
  var filteredExpense = 0;
  var eventsSet = {};

  for (var i = 0; i < allTrx.length; i++) {
    var t = allTrx[i];
    if (t.namaKegiatan && t.namaKegiatan !== '-') {
      eventsSet[t.namaKegiatan] = true;
    }

    if (jenisKas !== 'Semua' && t.jenisKas !== jenisKas) continue;
    if (namaKegiatan !== 'Semua' && t.namaKegiatan !== namaKegiatan) continue;
    if (tipe !== 'Semua' && t.tipe !== tipe) continue;
    if (kategori !== 'Semua' && t.kategori !== kategori) continue;
    if (dateFrom && t.tanggal < dateFrom) continue;
    if (dateTo && t.tanggal > dateTo) continue;

    if (search) {
      var hay = [
        t.id,
        t.tanggal,
        t.jenisKas,
        t.namaKegiatan,
        t.tipe,
        t.kategori,
        String(t.nominal),
        t.keterangan,
        t.pesanAsli
      ].join(' ').toLowerCase();
      if (hay.indexOf(search) === -1) continue;
    }

    filtered.push(t);
    if (t.tipe === 'Pemasukan') filteredIncome += t.nominal;
    else filteredExpense += t.nominal;
  }

  filtered.sort(compareTrxDesc_);

  var total = filtered.length;
  var totalPages = Math.max(1, Math.ceil(total / limit));
  if (page > totalPages) page = totalPages;
  var startIdx = (page - 1) * limit;
  var pageItems = filtered.slice(startIdx, startIdx + limit);

  return {
    success: true,
    items: pageItems,
    total: total,
    page: page,
    limit: limit,
    totalPages: totalPages,
    filteredIncome: filteredIncome,
    filteredExpense: filteredExpense,
    filteredNet: filteredIncome - filteredExpense,
    activeEvents: Object.keys(eventsSet).sort(),
    books: getActiveBooks_(),
    categoriesMaster: getActiveCategoriesList_()
  };
}

/**
 * Koreksi / Edit Transaksi yang sudah tercatat.
 */
function apiUpdateTransaction(token, payload) {
  assertAuth_(token);
  if (!payload || !payload.id) {
    throw new Error('ID Transaksi wajib disertakan.');
  }

  var nominal = parseNominal_(payload.nominal);
  if (nominal <= 0) {
    throw new Error('Nominal wajib lebih besar dari 0.');
  }

  var activeBooks = getActiveBooks_();
  var jenisKas = sanitizeJenisKas_(payload.jenisKas, activeBooks);
  var bookObj = findBookByName_(activeBooks, jenisKas);
  var tipe = payload.tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran';
  var tanggal = isValidDateStr_(payload.tanggal) ? payload.tanggal : formatWibDate_(new Date());
  var namaKegiatan = (bookObj && bookObj.pakaiSubAcara) ? cleanText_(payload.namaKegiatan || 'Kegiatan Umum', 80) : '-';
  var kategori = cleanText_(payload.kategori || (tipe === 'Pemasukan' ? 'Pemasukan Lainnya' : 'Pengeluaran Lainnya'), 60);
  var keterangan = cleanText_(payload.keterangan || '', 240);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      throw new Error('Data transaksi tidak ditemukan.');
    }

    var values = sheet.getRange(2, 1, lastRow - 1, 15).getDisplayValues();
    var foundRowNum = -1;
    var existingRow = null;

    for (var i = 0; i < values.length; i++) {
      if (String(values[i][COL_TRX.ID]).trim() === String(payload.id).trim()) {
        foundRowNum = i + 2;
        existingRow = values[i];
        break;
      }
    }

    if (foundRowNum === -1) {
      throw new Error('Transaksi dengan kode ' + payload.id + ' tidak ditemukan.');
    }

    sheet.getRange(foundRowNum, COL_TRX.TANGGAL + 1).setNumberFormat('@').setValue(tanggal);
    sheet.getRange(foundRowNum, COL_TRX.JENIS_KAS + 1).setValue(jenisKas);
    sheet.getRange(foundRowNum, COL_TRX.NAMA_KEGIATAN + 1).setValue(namaKegiatan);
    sheet.getRange(foundRowNum, COL_TRX.TIPE + 1).setValue(tipe);
    sheet.getRange(foundRowNum, COL_TRX.KATEGORI + 1).setValue(kategori);
    sheet.getRange(foundRowNum, COL_TRX.NOMINAL + 1).setNumberFormat('#,##0').setValue(nominal);
    sheet.getRange(foundRowNum, COL_TRX.KETERANGAN + 1).setValue(keterangan);
    SpreadsheetApp.flush();

    var updatedItem = {
      id: String(payload.id).trim(),
      tanggal: tanggal,
      waktuCatat: existingRow[COL_TRX.WAKTU],
      jenisKas: jenisKas,
      namaKegiatan: namaKegiatan,
      tipe: tipe,
      kategori: kategori,
      nominal: nominal,
      keterangan: keterangan,
      linkBukti: existingRow[COL_TRX.LINK_BUKTI],
      idFileDrive: existingRow[COL_TRX.ID_FILE_DRIVE],
      sumber: existingRow[COL_TRX.SUMBER],
      pesanAsli: existingRow[COL_TRX.PESAN_ASLI],
      status: existingRow[COL_TRX.STATUS]
    };

    return {
      success: true,
      item: updatedItem,
      balances: computeAllBalances_()
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hapus Transaksi (Soft-Delete: Status -> Dihapus) untuk keamanan audit.
 */
function apiDeleteTransaction(token, idTransaksi) {
  assertAuth_(token);
  if (!idTransaksi) {
    throw new Error('ID Transaksi tidak valid.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      throw new Error('Data transaksi kosong.');
    }

    var values = sheet.getRange(2, 1, lastRow - 1, 15).getDisplayValues();
    var foundRowNum = -1;
    for (var i = 0; i < values.length; i++) {
      if (String(values[i][COL_TRX.ID]).trim() === String(idTransaksi).trim()) {
        foundRowNum = i + 2;
        break;
      }
    }

    if (foundRowNum === -1) {
      throw new Error('Transaksi tidak ditemukan.');
    }

    sheet.getRange(foundRowNum, COL_TRX.STATUS + 1).setValue('Dihapus');
    SpreadsheetApp.flush();

    return {
      success: true,
      deletedId: idTransaksi,
      balances: computeAllBalances_()
    };
  } finally {
    lock.releaseLock();
  }
}

// ============================================================================
// 5. API LAPORAN (HARIAN, BULANAN, TAHUNAN, KATEGORI, JENIS KAS, EKSPOR)
// ============================================================================

function apiGetReport(token, params) {
  assertAuth_(token);
  params = params || {};

  var mode = params.mode || 'bulanan'; // harian | bulanan | tahunan | kustom
  var today = formatWibDate_(new Date());
  var dateVal = params.dateVal || today;
  var monthVal = params.monthVal || today.substring(0, 7);
  var yearVal = params.yearVal || today.substring(0, 4);
  var dateFrom = params.dateFrom || today.substring(0, 7) + '-01';
  var dateTo = params.dateTo || today;
  var filterKas = params.jenisKas || 'Semua';
  var filterKegiatan = params.namaKegiatan || 'Semua';

  var settings = readSettingsMap_();
  var activeBooks = getActiveBooks_();
  var allTrx = readAllActiveTransactions_();
  var balances = computeAllBalancesFromList_(allTrx, activeBooks);

  var periodeLabel = '';
  if (mode === 'harian') periodeLabel = 'Harian - ' + formatIndoDate_(dateVal);
  else if (mode === 'bulanan') periodeLabel = 'Bulanan - ' + formatIndoMonth_(monthVal);
  else if (mode === 'tahunan') periodeLabel = 'Tahunan - Tahun ' + yearVal;
  else periodeLabel = 'Rentang ' + formatIndoDate_(dateFrom) + ' s/d ' + formatIndoDate_(dateTo);

  var bookRecap = {};
  var subBookNames = {};
  for (var bi = 0; bi < activeBooks.length; bi++) {
    var bkObj = activeBooks[bi];
    var bBal = balances.byKas[bkObj.nama] || { saldo: bkObj.saldoAwal };
    bookRecap[bkObj.nama] = {
      jenisKas: bkObj.nama,
      label: bkObj.label,
      warna: bkObj.warna,
      saldoAwal: bkObj.saldoAwal,
      masuk: 0,
      keluar: 0,
      selisih: 0,
      saldoAkhir: bBal.saldo,
      jumlah: 0
    };
    if (bkObj.pakaiSubAcara) subBookNames[bkObj.nama] = true;
  }

  var catRecapMap = {};
  var eventRecapMap = {};
  var reportItems = [];

  for (var i = 0; i < allTrx.length; i++) {
    var t = allTrx[i];
    var matchPeriod = false;
    if (mode === 'harian') matchPeriod = (t.tanggal === dateVal);
    else if (mode === 'bulanan') matchPeriod = (t.tanggal.substring(0, 7) === monthVal);
    else if (mode === 'tahunan') matchPeriod = (t.tanggal.substring(0, 4) === yearVal);
    else matchPeriod = (t.tanggal >= dateFrom && t.tanggal <= dateTo);

    if (!matchPeriod) continue;

    // Rekap seluruh buku kas dalam periode ini (sebelum filter single kas agar tabel rekap gabungan selalu utuh)
    if (bookRecap[t.jenisKas]) {
      bookRecap[t.jenisKas].jumlah++;
      if (t.tipe === 'Pemasukan') bookRecap[t.jenisKas].masuk += t.nominal;
      else bookRecap[t.jenisKas].keluar += t.nominal;
    }

    if (filterKas !== 'Semua' && t.jenisKas !== filterKas) continue;
    if (filterKegiatan !== 'Semua' && t.namaKegiatan !== filterKegiatan) continue;

    reportItems.push(t);

    // Rekap per kategori + jenisKas + tipe
    var catKey = t.jenisKas + '|' + t.tipe + '|' + t.kategori;
    if (!catRecapMap[catKey]) {
      catRecapMap[catKey] = {
        jenisKas: t.jenisKas,
        tipe: t.tipe,
        kategori: t.kategori,
        jumlah: 0,
        total: 0
      };
    }
    catRecapMap[catKey].jumlah++;
    catRecapMap[catKey].total += t.nominal;

    // Rekap per nama acara/proyek (untuk buku kas yang mengaktifkan PakaiSubAcara)
    if (subBookNames[t.jenisKas] || (t.namaKegiatan && t.namaKegiatan !== '-')) {
      var evName = t.namaKegiatan && t.namaKegiatan !== '-' ? t.namaKegiatan : 'Kegiatan Umum';
      if (!eventRecapMap[evName]) {
        eventRecapMap[evName] = { jenisKas: t.jenisKas, namaKegiatan: evName, masuk: 0, keluar: 0, selisih: 0, jumlah: 0 };
      }
      eventRecapMap[evName].jumlah++;
      if (t.tipe === 'Pemasukan') eventRecapMap[evName].masuk += t.nominal;
      else eventRecapMap[evName].keluar += t.nominal;
    }
  }

  reportItems.sort(compareTrxDesc_);

  var bookRecapArr = [];
  var grandMasuk = 0;
  var grandKeluar = 0;
  var grandJumlah = 0;
  for (var k = 0; k < activeBooks.length; k++) {
    var b = bookRecap[activeBooks[k].nama];
    b.selisih = b.masuk - b.keluar;
    grandMasuk += b.masuk;
    grandKeluar += b.keluar;
    grandJumlah += b.jumlah;
    bookRecapArr.push(b);
  }

  var catRecapArr = [];
  var ck = Object.keys(catRecapMap);
  for (var c = 0; c < ck.length; c++) {
    catRecapArr.push(catRecapMap[ck[c]]);
  }
  catRecapArr.sort(function (a, b) { return b.total - a.total; });

  var eventRecapArr = [];
  var ek = Object.keys(eventRecapMap);
  for (var e = 0; e < ek.length; e++) {
    var evObj = eventRecapMap[ek[e]];
    evObj.selisih = evObj.masuk - evObj.keluar;
    eventRecapArr.push(evObj);
  }
  eventRecapArr.sort(function (a, b) { return b.masuk - a.masuk; });

  var filteredMasuk = 0;
  var filteredKeluar = 0;
  for (var m = 0; m < reportItems.length; m++) {
    if (reportItems[m].tipe === 'Pemasukan') filteredMasuk += reportItems[m].nominal;
    else filteredKeluar += reportItems[m].nominal;
  }

  return {
    success: true,
    meta: {
      appName: settings.NamaAplikasi || 'SMART CASH FLOW',
      ownerName: settings.NamaPemilik || 'Admin Keuangan',
      periodeLabel: periodeLabel,
      filterKas: filterKas,
      filterKegiatan: filterKegiatan,
      generatedAt: formatWibDateTime_(new Date()) + ' WIB'
    },
    summary: {
      filteredMasuk: filteredMasuk,
      filteredKeluar: filteredKeluar,
      filteredSelisih: filteredMasuk - filteredKeluar,
      filteredJumlah: reportItems.length,
      grandMasuk: grandMasuk,
      grandKeluar: grandKeluar,
      grandSelisih: grandMasuk - grandKeluar,
      grandJumlah: grandJumlah,
      totalSaldoGabungan: balances.totalGabungan
    },
    bookRecap: bookRecapArr,
    books: activeBooks,
    categoryRecap: catRecapArr,
    eventRecap: eventRecapArr,
    allEventsList: balances.eventRecap.map(function (x) { return x.namaKegiatan; }),
    items: reportItems
  };
}

// ============================================================================
// 6. API PENGATURAN, MASTER KATEGORI & UJI SIMULASI PESAN WHATSAPP
// ============================================================================

function apiGetSettings(token) {
  assertAuth_(token);
  var settings = readSettingsMap_();
  var activeBooks = getActiveBooks_();
  var allCats = readAllCategories_();

  return {
    success: true,
    settings: {
      namaAplikasi: settings.NamaAplikasi || 'SMART CASH FLOW',
      namaPemilik: settings.NamaPemilik || 'Admin Keuangan',
      defaultJenisKas: sanitizeJenisKas_(settings.DefaultJenisKas || '', activeBooks),
      driveFolderId: settings.DriveFolderId || ''
    },
    books: activeBooks,
    categories: allCats,
    configHealth: getConfigHealth_(),
    recentWebhookLogs: readRecentWebhookLogs_(12)
  };
}

function apiSaveSettings(token, payload) {
  assertAuth_(token);
  if (!payload) throw new Error('Payload pengaturan kosong.');

  var activeBooks = getActiveBooks_();
  var updates = {
    NamaPemilik: cleanText_(payload.namaPemilik || 'Admin Keuangan', 80),
    DefaultJenisKas: sanitizeJenisKas_(payload.defaultJenisKas || '', activeBooks)
  };

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.PENGATURAN);
    var lastRow = sheet.getLastRow();
    var keyRowMap = {};

    if (lastRow > 1) {
      var rows = sheet.getRange(2, 1, lastRow - 1, 3).getDisplayValues();
      for (var i = 0; i < rows.length; i++) {
        var k = String(rows[i][COL_CFG.KUNCI] || '').trim();
        if (k) keyRowMap[k] = i + 2;
      }
    }

    var keys = Object.keys(updates);
    for (var j = 0; j < keys.length; j++) {
      var key = keys[j];
      if (keyRowMap[key]) {
        sheet.getRange(keyRowMap[key], COL_CFG.NILAI + 1).setValue(updates[key]);
      } else {
        sheet.appendRow([key, updates[key], 'Diperbarui dari Dashboard']);
      }
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      books: getActiveBooks_(),
      balances: computeAllBalances_()
    };
  } finally {
    lock.releaseLock();
  }
}

function apiAddCategory(token, payload) {
  assertAuth_(token);
  if (!payload || !payload.nama) {
    throw new Error('Nama kategori wajib diisi.');
  }

  var activeBooks = getActiveBooks_();
  var reqKas = String(payload.jenisKas || 'Umum').trim();
  var foundBook = findBookByName_(activeBooks, reqKas);
  var jenisKas = foundBook ? foundBook.nama : 'Umum';
  var tipe = payload.tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran';
  var nama = cleanText_(payload.nama, 50);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.KATEGORI);
    var lastRow = sheet.getLastRow();
    var maxNum = 0;

    if (lastRow > 1) {
      var rows = sheet.getRange(2, 1, lastRow - 1, 5).getDisplayValues();
      for (var i = 0; i < rows.length; i++) {
        var existingName = String(rows[i][COL_KAT.NAMA] || '').trim().toLowerCase();
        var existingKas = String(rows[i][COL_KAT.JENIS_KAS] || '').trim();
        var existingTipe = String(rows[i][COL_KAT.TIPE] || '').trim();
        if (existingName === nama.toLowerCase() && existingKas === jenisKas && existingTipe === tipe) {
          throw new Error('Kategori tersebut sudah ada.');
        }
        var m = String(rows[i][COL_KAT.ID] || '').match(/KAT-(\d+)/);
        if (m) {
          var n = parseInt(m[1], 10);
          if (n > maxNum) maxNum = n;
        }
      }
    }

    var newId = 'KAT-' + padZero_(maxNum + 1, 3);
    sheet.appendRow([newId, jenisKas, tipe, nama, 'Aktif']);
    SpreadsheetApp.flush();

    return {
      success: true,
      category: { id: newId, jenisKas: jenisKas, tipe: tipe, nama: nama, status: 'Aktif' },
      categories: readAllCategories_()
    };
  } finally {
    lock.releaseLock();
  }
}

function apiToggleCategory(token, idKategori) {
  assertAuth_(token);
  if (!idKategori) throw new Error('ID Kategori tidak valid.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.KATEGORI);
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error('Master kategori kosong.');

    var rows = sheet.getRange(2, 1, lastRow - 1, 5).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][COL_KAT.ID]).trim() === String(idKategori).trim()) {
        var nextStatus = rows[i][COL_KAT.STATUS] === 'Aktif' ? 'Nonaktif' : 'Aktif';
        sheet.getRange(i + 2, COL_KAT.STATUS + 1).setValue(nextStatus);
        SpreadsheetApp.flush();
        return { success: true, categories: readAllCategories_() };
      }
    }
    throw new Error('Kategori tidak ditemukan.');
  } finally {
    lock.releaseLock();
  }
}

/**
 * Fitur Uji Simulasi Pesan WhatsApp dari halaman Pengaturan (memudahkan Admin tes AI/OCR tanpa keluar dashboard).
 */
function apiSimulateWhatsApp(token, pesanTeks) {
  assertAuth_(token);
  var text = String(pesanTeks || '').trim();
  if (!text) throw new Error('Ketik contoh pesan transaksi terlebih dahulu.');

  var upper = text.toUpperCase().replace(/\s+/g, ' ').trim();
  if (upper === 'SALDO' || upper === 'CEK SALDO') {
    return { success: true, isCommand: true, replyText: buildWaSaldoReply_() };
  }
  if (upper === 'REKAP' || upper === 'REKAP HARI INI') {
    return { success: true, isCommand: true, replyText: buildWaRekapReply_('harian') };
  }
  if (upper === 'REKAP BULAN' || upper === 'REKAP BULAN INI') {
    return { success: true, isCommand: true, replyText: buildWaRekapReply_('bulanan') };
  }
  if (upper === 'BANTUAN' || upper === 'HELP') {
    return { success: true, isCommand: true, replyText: buildWaHelpReply_() };
  }

  var res = processAndSaveWaTransaction_({
    textBody: text,
    mediaBlob: null,
    mediaMime: '',
    sumberInput: 'WhatsApp Teks',
    waMsgId: 'SIM-' + new Date().getTime(),
    sender: 'SIMULASI-WEB'
  });

  return res;
}

/**
 * Fitur "+ Catat Cepat AI & Foto/PDF Nota" langsung dari Dashboard Web App (HP & Desktop).
 * Menggunakan mesin AI Gemini + arsip Google Drive + isolasi 3 saldo yang sama persis dengan WhatsApp.
 */
function apiQuickRecordAI(token, payload) {
  assertAuth_(token);
  payload = payload || {};

  var textBody = String(payload.textBody || '').trim();
  var fileBase64 = String(payload.fileBase64 || '').trim();
  var fileMime = String(payload.fileMime || 'image/jpeg').trim();
  var fileName = String(payload.fileName || 'bukti_nota.jpg').trim();

  if (!textBody && !fileBase64) {
    throw new Error('Isi keterangan transaksi atau lampirkan foto/PDF nota terlebih dahulu.');
  }

  var mediaBlob = null;
  if (fileBase64) {
    var cleanB64 = fileBase64;
    var commaIdx = cleanB64.indexOf(',');
    if (commaIdx >= 0) {
      cleanB64 = cleanB64.substring(commaIdx + 1);
    }
    var bytes = Utilities.base64Decode(cleanB64);
    if (bytes.length > 6 * 1024 * 1024) {
      throw new Error('Ukuran file bukti terlalu besar (maksimal 5 MB).');
    }
    mediaBlob = Utilities.newBlob(bytes, fileMime, fileName);
  }

  return processAndSaveWaTransaction_({
    textBody: textBody,
    mediaBlob: mediaBlob,
    mediaMime: mediaBlob ? fileMime : '',
    sumberInput: mediaBlob ? 'Web AI Media' : 'Web AI Teks',
    waMsgId: 'WEB-' + new Date().getTime(),
    sender: 'WEB-ADMIN'
  });
}

// ============================================================================
// 6B. API MANAJEMEN JENIS BUKU KAS DINAMIS (TAMBAH, EDIT CASCADE & HAPUS AMAN)
// ============================================================================

function ensureMasterKasSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAMES.KAS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.KAS);
    var headers = ['IDKas', 'NamaKas', 'LabelTampil', 'SaldoAwal', 'WarnaAksen', 'PakaiSubAcara', 'Status'];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length)
      .setBackground('#133F5D')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold');
    sheet.setFrozenRows(1);

    // Migrasi otomatis 3 kas awal beserta saldo awal dari sheet Pengaturan (non-destruktif)
    var settings = readSettingsMap_();
    var initialBooks = [
      ['KAS-001', 'Kantor', 'Keuangan Kantor', parseNominal_(settings.SaldoAwalKantor), 'navy', 'Tidak', 'Aktif'],
      ['KAS-002', 'Pribadi', 'Keuangan Pribadi', parseNominal_(settings.SaldoAwalPribadi), 'emerald', 'Tidak', 'Aktif'],
      ['KAS-003', 'Kegiatan', 'Keuangan Kegiatan', parseNominal_(settings.SaldoAwalKegiatan), 'amber', 'Ya', 'Aktif']
    ];
    sheet.getRange(2, 1, initialBooks.length, 7).setValues(initialBooks);
    sheet.getRange(2, COL_KAS.SALDO_AWAL + 1, initialBooks.length, 1).setNumberFormat('#,##0');
    SpreadsheetApp.flush();
  }
  return sheet;
}

function getActiveBooks_() {
  var sheet = ensureMasterKasSheet_();
  var lastRow = sheet.getLastRow();
  var list = [];

  if (lastRow > 1) {
    var rows = sheet.getRange(2, 1, lastRow - 1, 7).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var status = String(r[COL_KAS.STATUS] || 'Aktif').trim();
      if (status !== 'Aktif') continue;
      var nama = String(r[COL_KAS.NAMA] || '').trim();
      if (!nama) continue;
      list.push({
        id: String(r[COL_KAS.ID] || '').trim(),
        nama: nama,
        label: String(r[COL_KAS.LABEL] || ('Keuangan ' + nama)).trim(),
        saldoAwal: parseNominal_(r[COL_KAS.SALDO_AWAL]),
        warna: sanitizeAccentColor_(r[COL_KAS.WARNA]),
        pakaiSubAcara: String(r[COL_KAS.SUB_ACARA] || 'Tidak').trim().toLowerCase() === 'ya',
        status: status
      });
    }
  }

  if (list.length === 0) {
    list.push({
      id: 'KAS-001',
      nama: 'Utama',
      label: 'Keuangan Utama',
      saldoAwal: 0,
      warna: 'navy',
      pakaiSubAcara: false,
      status: 'Aktif'
    });
  }
  return list;
}

function findBookByName_(books, nameVal) {
  var target = String(nameVal || '').trim().toLowerCase();
  if (!target || !books) return null;
  for (var i = 0; i < books.length; i++) {
    if (books[i].nama.toLowerCase() === target || books[i].label.toLowerCase() === target) {
      return books[i];
    }
  }
  if (target === 'kepanitiaan') {
    for (var j = 0; j < books.length; j++) {
      if (books[j].nama.toLowerCase() === 'kegiatan') return books[j];
    }
  }
  return null;
}

function sanitizeAccentColor_(val) {
  var c = String(val || '').trim().toLowerCase();
  if (DEFAULT_ACCENT_COLORS.indexOf(c) >= 0) return c;
  return 'navy';
}

function apiGetBooks(token) {
  assertAuth_(token);
  return {
    success: true,
    books: getActiveBooks_()
  };
}

function apiAddBook(token, payload) {
  assertAuth_(token);
  if (!payload || !payload.nama) {
    throw new Error('Nama jenis kas wajib diisi.');
  }

  var nama = cleanText_(payload.nama, 35);
  var lower = nama.toLowerCase();
  if (!nama || lower === 'semua' || lower === 'umum') {
    throw new Error('Nama buku kas tidak boleh "Semua" atau "Umum".');
  }

  var label = cleanText_(payload.label || ('Keuangan ' + nama), 50);
  var saldoAwal = parseNominal_(payload.saldoAwal);
  var warna = sanitizeAccentColor_(payload.warna);
  var pakaiSub = payload.pakaiSubAcara ? 'Ya' : 'Tidak';

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = ensureMasterKasSheet_();
    var lastRow = sheet.getLastRow();
    var maxSeq = 0;

    if (lastRow > 1) {
      var rows = sheet.getRange(2, 1, lastRow - 1, 7).getDisplayValues();
      for (var i = 0; i < rows.length; i++) {
        var st = String(rows[i][COL_KAS.STATUS] || 'Aktif').trim();
        var exNama = String(rows[i][COL_KAS.NAMA] || '').trim().toLowerCase();
        if (st === 'Aktif' && exNama === lower) {
          throw new Error('Buku kas "' + nama + '" sudah ada.');
        }
        var m = String(rows[i][COL_KAS.ID] || '').match(/KAS-(\d+)/);
        if (m) {
          var n = parseInt(m[1], 10);
          if (n > maxSeq) maxSeq = n;
        }
      }
    }

    var newId = 'KAS-' + padZero_(maxSeq + 1, 3);
    var targetRow = sheet.getLastRow() + 1;
    sheet.getRange(targetRow, 1, 1, 7).setValues([[newId, nama, label, saldoAwal, warna, pakaiSub, 'Aktif']]);
    sheet.getRange(targetRow, COL_KAS.SALDO_AWAL + 1).setNumberFormat('#,##0');
    SpreadsheetApp.flush();

    return {
      success: true,
      book: { id: newId, nama: nama, label: label, saldoAwal: saldoAwal, warna: warna, pakaiSubAcara: pakaiSub === 'Ya', status: 'Aktif' },
      books: getActiveBooks_(),
      balances: computeAllBalances_()
    };
  } finally {
    lock.releaseLock();
  }
}

function apiUpdateBook(token, payload) {
  assertAuth_(token);
  if (!payload || !payload.id || !payload.nama) {
    throw new Error('ID dan Nama buku kas wajib diisi.');
  }

  var idKas = String(payload.id).trim();
  var newNama = cleanText_(payload.nama, 35);
  var lowerNew = newNama.toLowerCase();
  if (!newNama || lowerNew === 'semua' || lowerNew === 'umum') {
    throw new Error('Nama buku kas tidak valid.');
  }

  var newLabel = cleanText_(payload.label || ('Keuangan ' + newNama), 50);
  var newSaldoAwal = parseNominal_(payload.saldoAwal);
  var newWarna = sanitizeAccentColor_(payload.warna);
  var newPakaiSub = payload.pakaiSubAcara ? 'Ya' : 'Tidak';

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ensureMasterKasSheet_();
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error('Data buku kas kosong.');

    var rows = sheet.getRange(2, 1, lastRow - 1, 7).getDisplayValues();
    var targetRowNum = -1;
    var oldNama = '';

    for (var i = 0; i < rows.length; i++) {
      var rid = String(rows[i][COL_KAS.ID] || '').trim();
      var rStatus = String(rows[i][COL_KAS.STATUS] || 'Aktif').trim();
      var rNama = String(rows[i][COL_KAS.NAMA] || '').trim();
      if (rid === idKas) {
        targetRowNum = i + 2;
        oldNama = rNama;
      } else if (rStatus === 'Aktif' && rNama.toLowerCase() === lowerNew) {
        throw new Error('Nama buku kas "' + newNama + '" sudah dipakai buku kas lain.');
      }
    }

    if (targetRowNum === -1) {
      throw new Error('Buku kas tidak ditemukan.');
    }

    sheet.getRange(targetRowNum, COL_KAS.NAMA + 1).setValue(newNama);
    sheet.getRange(targetRowNum, COL_KAS.LABEL + 1).setValue(newLabel);
    sheet.getRange(targetRowNum, COL_KAS.SALDO_AWAL + 1).setNumberFormat('#,##0').setValue(newSaldoAwal);
    sheet.getRange(targetRowNum, COL_KAS.WARNA + 1).setValue(newWarna);
    sheet.getRange(targetRowNum, COL_KAS.SUB_ACARA + 1).setValue(newPakaiSub);

    // Cascade Sync otomatis jika NamaKas diubah agar tidak ada transaksi / kategori yatim
    if (oldNama && oldNama !== newNama) {
      var trxSheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
      if (trxSheet && trxSheet.getLastRow() > 1) {
        var trxKasRange = trxSheet.getRange(2, COL_TRX.JENIS_KAS + 1, trxSheet.getLastRow() - 1, 1);
        var trxKasVals = trxKasRange.getDisplayValues();
        var trxChanged = false;
        for (var t = 0; t < trxKasVals.length; t++) {
          if (String(trxKasVals[t][0] || '').trim().toLowerCase() === oldNama.toLowerCase()) {
            trxKasVals[t][0] = newNama;
            trxChanged = true;
          }
        }
        if (trxChanged) trxKasRange.setValues(trxKasVals);
      }

      var katSheet = ss.getSheetByName(SHEET_NAMES.KATEGORI);
      if (katSheet && katSheet.getLastRow() > 1) {
        var katKasRange = katSheet.getRange(2, COL_KAT.JENIS_KAS + 1, katSheet.getLastRow() - 1, 1);
        var katKasVals = katKasRange.getDisplayValues();
        var katChanged = false;
        for (var k = 0; k < katKasVals.length; k++) {
          if (String(katKasVals[k][0] || '').trim().toLowerCase() === oldNama.toLowerCase()) {
            katKasVals[k][0] = newNama;
            katChanged = true;
          }
        }
        if (katChanged) katKasRange.setValues(katKasVals);
      }

      var cfgSheet = ss.getSheetByName(SHEET_NAMES.PENGATURAN);
      if (cfgSheet && cfgSheet.getLastRow() > 1) {
        var cfgRows = cfgSheet.getRange(2, 1, cfgSheet.getLastRow() - 1, 2).getDisplayValues();
        for (var c = 0; c < cfgRows.length; c++) {
          if (String(cfgRows[c][0]).trim() === 'DefaultJenisKas' && String(cfgRows[c][1]).trim().toLowerCase() === oldNama.toLowerCase()) {
            cfgSheet.getRange(c + 2, 2).setValue(newNama);
          }
        }
      }
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      books: getActiveBooks_(),
      balances: computeAllBalances_()
    };
  } finally {
    lock.releaseLock();
  }
}

function apiDeleteBook(token, idKas) {
  assertAuth_(token);
  if (!idKas) throw new Error('ID Buku Kas tidak valid.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ensureMasterKasSheet_();
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error('Data buku kas kosong.');

    var rows = sheet.getRange(2, 1, lastRow - 1, 7).getDisplayValues();
    var activeCount = 0;
    var targetRowNum = -1;
    var targetNama = '';
    var fallbackNama = '';

    for (var i = 0; i < rows.length; i++) {
      var st = String(rows[i][COL_KAS.STATUS] || 'Aktif').trim();
      var rid = String(rows[i][COL_KAS.ID] || '').trim();
      var rNama = String(rows[i][COL_KAS.NAMA] || '').trim();
      if (st === 'Aktif') {
        activeCount++;
        if (rid === String(idKas).trim()) {
          targetRowNum = i + 2;
          targetNama = rNama;
        } else if (!fallbackNama) {
          fallbackNama = rNama;
        }
      }
    }

    if (targetRowNum === -1) {
      throw new Error('Buku kas tidak ditemukan atau sudah dihapus.');
    }
    if (activeCount <= 1) {
      throw new Error('Minimal harus tersisa 1 buku kas aktif.');
    }

    // Proteksi Integritas Data: Tolak hapus jika masih ada transaksi aktif pada kas ini
    var trxSheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    if (trxSheet && trxSheet.getLastRow() > 1) {
      var trxRows = trxSheet.getRange(2, 1, trxSheet.getLastRow() - 1, 15).getDisplayValues();
      var activeTrxInBook = 0;
      for (var t = 0; t < trxRows.length; t++) {
        var tSt = String(trxRows[t][COL_TRX.STATUS] || 'Aktif').trim();
        var tKas = String(trxRows[t][COL_TRX.JENIS_KAS] || '').trim();
        if (tSt !== 'Dihapus' && tKas.toLowerCase() === targetNama.toLowerCase()) {
          activeTrxInBook++;
        }
      }
      if (activeTrxInBook > 0) {
        throw new Error('Buku kas "' + targetNama + '" masih memiliki ' + activeTrxInBook + ' transaksi aktif. Pindahkan atau hapus transaksinya terlebih dahulu agar saldo tidak bocor.');
      }
    }

    sheet.getRange(targetRowNum, COL_KAS.STATUS + 1).setValue('Dihapus');

    // Alihkan DefaultJenisKas jika sebelumnya menunjuk kas yang dihapus
    if (fallbackNama) {
      var cfgSheet = ss.getSheetByName(SHEET_NAMES.PENGATURAN);
      if (cfgSheet && cfgSheet.getLastRow() > 1) {
        var cfgRows = cfgSheet.getRange(2, 1, cfgSheet.getLastRow() - 1, 2).getDisplayValues();
        for (var c = 0; c < cfgRows.length; c++) {
          if (String(cfgRows[c][0]).trim() === 'DefaultJenisKas' && String(cfgRows[c][1]).trim().toLowerCase() === targetNama.toLowerCase()) {
            cfgSheet.getRange(c + 2, 2).setValue(fallbackNama);
          }
        }
      }
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      books: getActiveBooks_(),
      balances: computeAllBalances_()
    };
  } finally {
    lock.releaseLock();
  }
}

// ============================================================================
// 7. HELPER DATABASE, SALDO TERISOLASI, PENOMORAN MAX+1 & UTILITAS
// ============================================================================

function readAllActiveTransactions_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
  if (!sheet || sheet.getLastRow() < 2) return [];

  var activeBooks = getActiveBooks_();
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 15).getDisplayValues();
  var list = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var status = String(r[COL_TRX.STATUS] || 'Aktif').trim();
    if (status === 'Dihapus') continue;
    var id = String(r[COL_TRX.ID] || '').trim();
    if (!id) continue;

    var rawKas = String(r[COL_TRX.JENIS_KAS] || '').trim();
    var matchedKas = findBookByName_(activeBooks, rawKas);

    list.push({
      id: id,
      tanggal: normalizeDateStr_(r[COL_TRX.TANGGAL]),
      waktuCatat: String(r[COL_TRX.WAKTU] || '').trim(),
      jenisKas: matchedKas ? matchedKas.nama : (rawKas || activeBooks[0].nama),
      namaKegiatan: String(r[COL_TRX.NAMA_KEGIATAN] || '-').trim() || '-',
      tipe: String(r[COL_TRX.TIPE] || '').trim() === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran',
      kategori: String(r[COL_TRX.KATEGORI] || 'Lainnya').trim(),
      nominal: parseNominal_(r[COL_TRX.NOMINAL]),
      keterangan: String(r[COL_TRX.KETERANGAN] || '').trim(),
      linkBukti: String(r[COL_TRX.LINK_BUKTI] || '').trim(),
      idFileDrive: String(r[COL_TRX.ID_FILE_DRIVE] || '').trim(),
      sumber: String(r[COL_TRX.SUMBER] || 'WhatsApp Teks').trim(),
      pesanAsli: String(r[COL_TRX.PESAN_ASLI] || '').trim(),
      idPesanWa: String(r[COL_TRX.ID_PESAN_WA] || '').trim(),
      status: status
    });
  }
  return list;
}

function computeAllBalances_() {
  var activeBooks = getActiveBooks_();
  var allTrx = readAllActiveTransactions_();
  return computeAllBalancesFromList_(allTrx, activeBooks);
}

function computeAllBalancesFromList_(allTrx, activeBooks) {
  var books = Array.isArray(activeBooks) ? activeBooks : getActiveBooks_();
  var byKas = {};
  var subBookNames = {};
  var eventMapByKas = {};

  for (var bi = 0; bi < books.length; bi++) {
    var bk = books[bi];
    byKas[bk.nama] = {
      id: bk.id,
      nama: bk.nama,
      label: bk.label,
      warna: bk.warna,
      pakaiSubAcara: bk.pakaiSubAcara,
      saldoAwal: bk.saldoAwal,
      totalMasuk: 0,
      totalKeluar: 0,
      saldo: 0,
      jumlahTrx: 0
    };
    if (bk.pakaiSubAcara) {
      subBookNames[bk.nama] = true;
      eventMapByKas[bk.nama] = {};
    }
  }

  var globalEventMap = {};

  for (var i = 0; i < allTrx.length; i++) {
    var t = allTrx[i];
    var bucket = byKas[t.jenisKas];
    if (!bucket) continue;

    bucket.jumlahTrx++;
    if (t.tipe === 'Pemasukan') bucket.totalMasuk += t.nominal;
    else bucket.totalKeluar += t.nominal;

    if (subBookNames[t.jenisKas] || (t.namaKegiatan && t.namaKegiatan !== '-')) {
      var evName = t.namaKegiatan && t.namaKegiatan !== '-' ? t.namaKegiatan : 'Kegiatan Umum';
      if (!globalEventMap[evName]) {
        globalEventMap[evName] = { jenisKas: t.jenisKas, namaKegiatan: evName, masuk: 0, keluar: 0, saldo: 0, jumlahTrx: 0 };
      }
      globalEventMap[evName].jumlahTrx++;
      if (t.tipe === 'Pemasukan') globalEventMap[evName].masuk += t.nominal;
      else globalEventMap[evName].keluar += t.nominal;

      if (eventMapByKas[t.jenisKas]) {
        if (!eventMapByKas[t.jenisKas][evName]) {
          eventMapByKas[t.jenisKas][evName] = { namaKegiatan: evName, masuk: 0, keluar: 0, saldo: 0, jumlahTrx: 0 };
        }
        eventMapByKas[t.jenisKas][evName].jumlahTrx++;
        if (t.tipe === 'Pemasukan') eventMapByKas[t.jenisKas][evName].masuk += t.nominal;
        else eventMapByKas[t.jenisKas][evName].keluar += t.nominal;
      }
    }
  }

  var totalGabungan = 0;
  var totalMasukAll = 0;
  var totalKeluarAll = 0;

  for (var k = 0; k < books.length; k++) {
    var name = books[k].nama;
    var b = byKas[name];
    b.saldo = b.saldoAwal + b.totalMasuk - b.totalKeluar;
    totalGabungan += b.saldo;
    totalMasukAll += b.totalMasuk;
    totalKeluarAll += b.totalKeluar;
  }

  var eventRecap = [];
  var evKeys = Object.keys(globalEventMap);
  for (var e = 0; e < evKeys.length; e++) {
    var ev = globalEventMap[evKeys[e]];
    ev.saldo = ev.masuk - ev.keluar;
    eventRecap.push(ev);
  }
  eventRecap.sort(function (a, b) { return b.saldo - a.saldo; });

  var eventRecapByKas = {};
  var kEvKeys = Object.keys(eventMapByKas);
  for (var ke = 0; ke < kEvKeys.length; ke++) {
    var kn = kEvKeys[ke];
    var arr = [];
    var names = Object.keys(eventMapByKas[kn]);
    for (var ni = 0; ni < names.length; ni++) {
      var o = eventMapByKas[kn][names[ni]];
      o.saldo = o.masuk - o.keluar;
      arr.push(o);
    }
    arr.sort(function (a, b) { return b.saldo - a.saldo; });
    eventRecapByKas[kn] = arr;
  }

  return {
    books: books,
    byKas: byKas,
    totalGabungan: totalGabungan,
    totalMasukAll: totalMasukAll,
    totalKeluarAll: totalKeluarAll,
    eventRecap: eventRecap,
    eventRecapByKas: eventRecapByKas
  };
}

/**
 * Penomoran Kode Unik Otomatis & Sekuensial: SCF-YYYYMM-XXX
 * Memindai angka urut tertinggi (MAX + 1) pada bulan terkait, bukan rowCount + 1.
 */
function generateNextTrxId_(sheet, tanggalStr) {
  var ym = String(tanggalStr || formatWibDate_(new Date())).replace(/-/g, '').substring(0, 6);
  var prefix = 'SCF-' + ym + '-';
  var maxSeq = 0;

  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    var ids = sheet.getRange(2, COL_TRX.ID + 1, lastRow - 1, 1).getDisplayValues();
    for (var i = 0; i < ids.length; i++) {
      var id = String(ids[i][0] || '').trim();
      if (id.indexOf(prefix) === 0) {
        var numPart = parseInt(id.substring(prefix.length), 10);
        if (!isNaN(numPart) && numPart > maxSeq) {
          maxSeq = numPart;
        }
      }
    }
  }

  return prefix + padZero_(maxSeq + 1, 3);
}

function readSettingsMap_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAMES.PENGATURAN);
  var map = {};
  if (!sheet || sheet.getLastRow() < 2) return map;

  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getDisplayValues();
  for (var i = 0; i < rows.length; i++) {
    var k = String(rows[i][COL_CFG.KUNCI] || '').trim();
    if (k) map[k] = String(rows[i][COL_CFG.NILAI] || '').trim();
  }
  return map;
}

function readAllCategories_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAMES.KATEGORI);
  if (!sheet || sheet.getLastRow() < 2) return [];

  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getDisplayValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i][COL_KAT.ID] || '').trim();
    if (!id) continue;
    list.push({
      id: id,
      jenisKas: String(rows[i][COL_KAT.JENIS_KAS] || 'Umum').trim(),
      tipe: String(rows[i][COL_KAT.TIPE] || 'Pengeluaran').trim(),
      nama: String(rows[i][COL_KAT.NAMA] || '').trim(),
      status: String(rows[i][COL_KAT.STATUS] || 'Aktif').trim()
    });
  }
  return list;
}

function getActiveCategoriesList_() {
  var all = readAllCategories_();
  var out = [];
  for (var i = 0; i < all.length; i++) {
    if (all[i].status === 'Aktif') out.push(all[i]);
  }
  return out;
}

function isDuplicateWaMessage_(waMsgId) {
  var cacheKey = 'WA_MSG_' + waMsgId;
  var cache = CacheService.getScriptCache();
  if (cache.get(cacheKey)) {
    return true;
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAMES.LOG_WEBHOOK);
  if (sheet && sheet.getLastRow() > 1) {
    var startRow = Math.max(2, sheet.getLastRow() - 150);
    var count = sheet.getLastRow() - startRow + 1;
    var vals = sheet.getRange(startRow, COL_LOG.ID_PESAN_WA + 1, count, 1).getDisplayValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][0] || '').trim() === waMsgId) {
        cache.put(cacheKey, '1', 3600);
        return true;
      }
    }
  }

  cache.put(cacheKey, '1', 3600);
  return false;
}

function appendWebhookLog_(waMsgId, sender, status, note) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.LOG_WEBHOOK);
    if (!sheet) return;
    sheet.appendRow([
      formatWibDateTime_(new Date()),
      String(waMsgId || ''),
      String(sender || ''),
      String(status || ''),
      cleanText_(note || '', 250)
    ]);
    SpreadsheetApp.flush();
  } catch (err) {
    Logger.log('LogWebhook error: ' + err.message);
  }
}

function readRecentWebhookLogs_(maxRows) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAMES.LOG_WEBHOOK);
  if (!sheet || sheet.getLastRow() < 2) return [];

  var lastRow = sheet.getLastRow();
  var startRow = Math.max(2, lastRow - (maxRows || 12) + 1);
  var rows = sheet.getRange(startRow, 1, lastRow - startRow + 1, 5).getDisplayValues();
  var out = [];
  for (var i = rows.length - 1; i >= 0; i--) {
    out.push({
      waktu: rows[i][COL_LOG.WAKTU],
      idPesan: rows[i][COL_LOG.ID_PESAN_WA],
      pengirim: rows[i][COL_LOG.PENGIRIM],
      status: rows[i][COL_LOG.STATUS],
      catatan: rows[i][COL_LOG.CATATAN]
    });
  }
  return out;
}

// ============================================================================
// 8. UTILITAS FORMATTER & SANITASI
// ============================================================================

function getProp_(key, fallbackVal) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  return (v !== null && v !== undefined && String(v).trim() !== '') ? String(v).trim() : (fallbackVal || '');
}

function sanitizeJenisKas_(val, activeBooks) {
  var books = Array.isArray(activeBooks) ? activeBooks : getActiveBooks_();
  var found = findBookByName_(books, val);
  if (found) return found.nama;
  return books.length > 0 ? books[0].nama : 'Utama';
}

function normalizePhone_(phone) {
  var digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.indexOf('0') === 0) {
    return '62' + digits.substring(1);
  }
  return digits;
}

function parseNominal_(val) {
  if (typeof val === 'number') return Math.round(val);
  var s = String(val || '').trim();
  if (!s) return 0;
  s = s.replace(/rp\.?/gi, '').replace(/\s+/g, '');
  s = s.replace(/[.,]00$/, '');
  var neg = s.indexOf('-') === 0;
  var digits = s.replace(/[^0-9]/g, '');
  if (!digits) return 0;
  var num = parseInt(digits, 10);
  return isNaN(num) ? 0 : (neg ? -num : num);
}

function formatRupiah_(num) {
  var n = Math.round(Number(num) || 0);
  var prefix = n < 0 ? '-Rp ' : 'Rp ';
  var absStr = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return prefix + absStr;
}

function formatWibDate_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), APP_TZ, 'yyyy-MM-dd');
}

function formatWibDateTime_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), APP_TZ, 'yyyy-MM-dd HH:mm:ss');
}

function isValidDateStr_(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '').trim());
}

function normalizeDateStr_(val) {
  var s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    return dmy[3] + '-' + padZero_(parseInt(dmy[2], 10), 2) + '-' + padZero_(parseInt(dmy[1], 10), 2);
  }
  return formatWibDate_(new Date());
}

function formatIndoDate_(ymd) {
  var months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  var p = String(ymd || '').split('-');
  if (p.length !== 3) return ymd;
  var mIdx = parseInt(p[1], 10) - 1;
  return parseInt(p[2], 10) + ' ' + (months[mIdx] || p[1]) + ' ' + p[0];
}

function formatShortDate_(ymd) {
  var months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  var p = String(ymd || '').split('-');
  if (p.length !== 3) return ymd;
  var mIdx = parseInt(p[1], 10) - 1;
  return parseInt(p[2], 10) + ' ' + (months[mIdx] || p[1]);
}

function formatIndoMonth_(ym) {
  var months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  var p = String(ym || '').split('-');
  if (p.length < 2) return ym;
  var mIdx = parseInt(p[1], 10) - 1;
  return (months[mIdx] || p[1]) + ' ' + p[0];
}

function padZero_(num, len) {
  var s = String(num);
  while (s.length < len) s = '0' + s;
  return s;
}

function cleanText_(str, maxLen) {
  var s = String(str || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (maxLen && s.length > maxLen) {
    return s.substring(0, maxLen);
  }
  return s;
}

function getExtensionFromMime_(mime) {
  var m = String(mime || '').toLowerCase();
  if (m.indexOf('pdf') >= 0) return 'pdf';
  if (m.indexOf('png') >= 0) return 'png';
  if (m.indexOf('webp') >= 0) return 'webp';
  return 'jpg';
}

function compareTrxDesc_(a, b) {
  if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? 1 : -1;
  if (a.waktuCatat !== b.waktuCatat) return a.waktuCatat < b.waktuCatat ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

