/**
 * BATU KUNCI — Upload Bridge (Apps Script)
 * ============================================================
 * Tugasnya cuma satu: terima file dari web Batu Kunci, taro ke
 * Google Drive akun ini, balikin link-nya. Gak perlu login apa-apa
 * dari sisi user — script ini yang login pake identitas akun Drive
 * tempat dia di-deploy.
 *
 * CARA PASANG: ikuti PANDUAN-SETUP-UPLOAD.md
 * ============================================================ */

// GANTI dengan kata sandi bebas — HARUS SAMA PERSIS dengan
// UPLOAD_SECRET di app.js. Ini cuma penyaring ringan biar gak
// sembarang orang bisa nembak endpoint ini dari luar.
var SHARED_SECRET = 'mdc262'; // HARUS SAMA PERSIS kayak UPLOAD_SECRET di app.js

// Nama folder default buat foto profil (dibikin otomatis kalau
// belum ada, di Drive akun yang deploy script ini).
var PROFILE_FOLDER_NAME = 'Batu Kunci - Foto Profil';

// API key Firebase Web app (memang public di client, dipakai hanya untuk verifikasi ID token).
var FIREBASE_API_KEY = 'AIzaSyBoAiVpGp_QBa_FQYOQefflFwqKv8Pbry0';
var FIREBASE_PROJECT_ID = 'mediacreativeut262b';
var WORKSPACE_OWNER_EMAIL = 'muhammadfadlimustafidin-mdc.26.2@batukunci.app';
var WORKSPACE_DOMAIN = '@batukunci.app';
var CHAT_MEDIA_STORAGE_LIMIT_BYTES = 5 * 1024 * 1024 * 1024;

function doPost(e) {
  var result = { success: false };
  try {
    if (!e || !e.postData || !e.postData.contents) throw new Error('Gak ada data yang dikirim');
    var params = JSON.parse(e.postData.contents);
    if (params.secret !== SHARED_SECRET) throw new Error('Kata sandi salah.');

    if (params.action === 'initResumableUpload') {
      result = initResumableUpload_(params);
    } else if (params.action === 'recoverResumableUpload') {
      result = recoverResumableUpload_(params);
    } else if (params.action === 'finalizeResumableUpload') {
      result = finalizeResumableUpload_(params);
    } else if (params.action === 'deleteFile') {
      deleteGalleryFile_(params);
      result.success = true;
      result.message = 'File Drive dihapus permanen.';
    } else if (params.action === 'createMember') {
      result = createFirebaseMember_(params);
    } else if (params.action === 'setMemberRole') {
      result = setFirebaseMemberRole_(params);
    } else {
      if (!params.fileData || !params.fileName) throw new Error('Data file kosong');
      var bytes = Utilities.base64Decode(params.fileData);
      var blob = Utilities.newBlob(bytes, params.mimeType || 'application/octet-stream', params.fileName);
      var folder;
      if (params.folderId) {
        try { folder = DriveApp.getFolderById(params.folderId); }
        catch (folderErr) { throw new Error('Gagal buka folder ID: ' + folderErr.message); }
      } else {
        folder = getOrCreateProfileFolder_();
      }
      var file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      result.success = true;
      result.fileId = file.getId();
      result.viewLink = 'https://drive.google.com/file/d/' + file.getId() + '/view';
    }
  } catch (err) {
    result = { success: false, error: err.message || String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}


// Membuat sesi upload resumable Google Drive. File tidak melewati Apps Script
// sebagai Base64; browser mengirim potongan 8 MiB langsung ke session URI.
function initResumableUpload_(params) {
  if (!params.fileName || !params.fileSize) throw new Error('Nama dan ukuran file wajib diisi.');
  var size = Number(params.fileSize);
  var max = 2 * 1024 * 1024 * 1024;
  if (!isFinite(size) || size <= 0 || size > max) throw new Error('Ukuran file harus di atas 0 dan maksimal 2 GiB.');

  var folder;
  if (params.folderId) {
    folder = DriveApp.getFolderById(params.folderId);
  } else {
    folder = getOrCreateProfileFolder_();
  }

  var mime = String(params.mimeType || 'application/octet-stream');
  var metadata = { name: String(params.fileName).slice(0, 240), mimeType: mime, parents: [folder.getId()] };
  var url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,webViewLink';
  var response = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify(metadata),
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'X-Upload-Content-Type': mime,
      'X-Upload-Content-Length': String(size)
    }, muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  var headers = response.getAllHeaders();
  var sessionUri = headers.Location || headers.location;
  if (code < 200 || code >= 300 || !sessionUri) {
    throw new Error('Google Drive gagal membuat sesi upload (HTTP ' + code + '): ' + response.getContentText().slice(0, 350));
  }
  return { success: true, sessionUri: String(sessionUri), chunkBytes: 8 * 1024 * 1024, maxBytes: max };
}

// Memeriksa status sesi dari sisi server. Ini menjadi jalur pemulihan ketika
// browser sudah mengirim 100% data tetapi gagal membaca respons Google Drive.
function recoverResumableUpload_(params) {
  var sessionUri = String(params.sessionUri || '');
  var totalSize = Number(params.totalSize);
  if (!/^https:\/\/(www\.)?googleapis\.com\/upload\/drive\/v3\/files\?/.test(sessionUri)) {
    throw new Error('Alamat sesi upload tidak valid.');
  }
  if (!isFinite(totalSize) || totalSize <= 0 || totalSize > 2 * 1024 * 1024 * 1024) {
    throw new Error('Ukuran sesi upload tidak valid.');
  }
  var response = UrlFetchApp.fetch(sessionUri, {
    method: 'put', payload: '',
    headers: { 'Content-Range': 'bytes */' + totalSize },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code === 200 || code === 201) {
    var data = JSON.parse(response.getContentText() || '{}');
    if (!data.id) throw new Error('Drive menyatakan selesai tetapi ID file tidak ditemukan.');
    return { success: true, complete: true, offset: totalSize, data: data };
  }
  if (code === 308) {
    var headers = response.getAllHeaders();
    var range = headers.Range || headers.range || '';
    var match = String(range).match(/bytes=0-(\d+)/i);
    return { success: true, complete: false, offset: match ? Number(match[1]) + 1 : 0 };
  }
  throw new Error('Drive gagal memeriksa sesi (HTTP ' + code + '): ' + response.getContentText().slice(0, 300));
}

// Finalisasi file resumable menggunakan Advanced Drive Service (Drive API v3).
// Spotlight meminta akses publik per file. Gallery/Aset tidak mengubah permission.
// Menggunakan Drive API langsung menghindari kegagalan DriveApp.setSharing pada file
// yang dibuat melalui resumable upload API.
function finalizeResumableUpload_(params) {
  if (!params.fileId) throw new Error('ID file hasil upload tidak ditemukan.');
  var fileId = String(params.fileId);
  var metadata;
  try {
    metadata = Drive.Files.get(fileId, {
      supportsAllDrives: true,
      fields: 'id,name,mimeType,parents,webViewLink'
    });
  } catch (err) {
    throw new Error('File sudah dikirim, tetapi metadata file tidak bisa dibaca melalui Drive API: ' + (err.message || err));
  }
  if (params.folderId) {
    var parents = metadata.parents || [];
    if (parents.indexOf(String(params.folderId)) === -1) {
      throw new Error('File hasil upload tidak berada di folder tujuan.');
    }
  }
  // Hanya foto/background Spotlight yang mengirim publicAccess=true.
  // Jangan mengubah akses file Gallery/Aset yang menggunakan jalur upload bersama.
  if (params.publicAccess === true || params.publicAccess === 'true') {
    try {
      var permissionList = Drive.Permissions.list(fileId, {
        supportsAllDrives: true,
        fields: 'permissions(id,type,role)'
      });
      var hasAnyonePermission = (permissionList.permissions || []).some(function (permission) {
        return permission.type === 'anyone';
      });
      if (!hasAnyonePermission) {
        Drive.Permissions.create(
          { type: 'anyone', role: 'reader' },
          fileId,
          { supportsAllDrives: true, fields: 'id,type,role' }
        );
      }
    } catch (err) {
      throw new Error('File berhasil diunggah, tetapi Google Drive menolak pengaturan akses publik (Anyone with the link): ' + (err.message || err));
    }
  }
  return {
    success: true,
    fileId: fileId,
    viewLink: metadata.webViewLink || ('https://drive.google.com/file/d/' + fileId + '/view')
  };
}

// Monitor penggunaan folder media. Dipanggil oleh halaman Settings Batu Kunci.
function doGet(e) {
  var result = { success: false };
  try {
    var params = (e && e.parameter) || {};
    if (params.secret !== SHARED_SECRET) throw new Error('Kata sandi salah.');
    if (params.action !== 'storageInfo') throw new Error('Aksi GET tidak dikenal.');
    if (!params.folderId) throw new Error('folderId wajib diisi.');
    var folder = DriveApp.getFolderById(params.folderId);
    var files = folder.getFiles();
    var used = 0;
    while (files.hasNext()) used += Number(files.next().getSize()) || 0;
    result = { success: true, usedBytes: used, limitBytes: CHAT_MEDIA_STORAGE_LIMIT_BYTES, folderName: folder.getName() };
  } catch (err) {
    result = { success: false, error: err.message || String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

// Penghapusan permanen tersedia untuk semua anggota aktif yang lolos verifikasi Firebase Auth.
// Aktifkan Advanced Google Service: Drive API v3 pada Apps Script sebelum deploy.
function deleteGalleryFile_(params) {
  if (!params.fileId || !params.folderId || !params.idToken) throw new Error('fileId, folderId, dan idToken wajib diisi.');
  var email = verifyFirebaseAccount_(params.idToken);
  if (!email.endsWith(WORKSPACE_DOMAIN)) throw new Error('Akun ini bukan anggota domain Batu Kunci.');
  var access = getAccountAccess_(email, params.idToken);
  if (!access || access.active !== true) throw new Error('Akun tidak aktif atau tidak terdaftar di Workspace.');

  var meta = Drive.Files.get(params.fileId, { fields: 'id,name,parents,trashed', supportsAllDrives: true });
  var parents = meta.parents || [];
  if (parents.indexOf(params.folderId) === -1) throw new Error('File tidak berada di folder Drive yang terhubung. File tidak dihapus.');
  if (meta.trashed) throw new Error('File sudah berada di Trash Drive.');
  // Advanced Drive Service Apps Script memetakan REST files.delete menjadi Drive.Files.remove.
  Drive.Files.remove(params.fileId, { supportsAllDrives: true });
}

function verifyFirebaseAccount_(idToken) {
  var response = UrlFetchApp.fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(FIREBASE_API_KEY),
    { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true }
  );
  var payload = JSON.parse(response.getContentText() || '{}');
  if (response.getResponseCode() !== 200 || !payload.users || !payload.users.length) throw new Error('Sesi Firebase tidak valid. Login ulang lalu coba lagi.');
  return String(payload.users[0].email || '').toLowerCase();
}

function getAccountAccess_(email, idToken) {
  var url = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents/accountAccess/' + encodeURIComponent(email);
  var response = UrlFetchApp.fetch(url, { method: 'get', headers: { Authorization: 'Bearer ' + idToken }, muteHttpExceptions: true });
  if (response.getResponseCode() === 404) return null;
  if (response.getResponseCode() !== 200) throw new Error('Gagal memeriksa status anggota di Firestore.');
  var doc = JSON.parse(response.getContentText() || '{}');
  var f = doc.fields || {};
  return { active: !!(f.active && f.active.booleanValue), role: f.role ? f.role.stringValue : 'member', userId: f.userId ? f.userId.stringValue : '' };
}

function assertWorkspaceAdmin_(email, idToken) {
  if (email === WORKSPACE_OWNER_EMAIL) return;
  var access = getAccountAccess_(email, idToken);
  if (!access || access.active !== true || access.role !== 'admin') throw new Error('Hanya admin Workspace yang dapat membuat akun anggota.');
}

function firestoreString_(value) { return { stringValue: String(value == null ? '' : value) }; }
function firestoreBool_(value) { return { booleanValue: !!value }; }
function firestoreTimestamp_() { return { timestampValue: new Date().toISOString() }; }

function createFirebaseMember_(params) {
  var required = ['adminIdToken', 'id', 'email', 'name', 'divisi', 'jabatan', 'password'];
  required.forEach(function (key) { if (!params[key]) throw new Error('Data ' + key + ' wajib diisi.'); });
  var adminEmail = verifyFirebaseAccount_(params.adminIdToken);
  assertWorkspaceAdmin_(adminEmail, params.adminIdToken);

  var id = String(params.id).toLowerCase();
  var email = String(params.email).toLowerCase();
  if (!/^[a-z0-9-]+-mdc\.26\.2$/.test(id) || email !== id + WORKSPACE_DOMAIN) throw new Error('Format ID/email anggota tidak sesuai.');
  var previousAccess = getAccountAccess_(email, params.adminIdToken);
  if (previousAccess && previousAccess.role === 'admin') throw new Error('Akun ini sudah tercatat sebagai admin. Jangan buat ulang melalui form anggota biasa.');
  if (String(params.password).length < 6) throw new Error('Password minimal 6 karakter.');
  if (String(params.name).length > 90 || String(params.jabatan).length > 60) throw new Error('Nama atau jabatan terlalu panjang.');

  var signupUrl = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + encodeURIComponent(FIREBASE_API_KEY);
  var signupResponse = UrlFetchApp.fetch(signupUrl, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify({ email: email, password: String(params.password), returnSecureToken: true }),
    muteHttpExceptions: true
  });
  var signup = JSON.parse(signupResponse.getContentText() || '{}');
  if (signupResponse.getResponseCode() !== 200 || !signup.localId || !signup.idToken) {
    var authError = signup.error && signup.error.message ? signup.error.message : 'Gagal membuat akun Firebase Authentication.';
    if (authError.indexOf('EMAIL_EXISTS') >= 0) authError = 'Email akun sudah terdaftar di Firebase Authentication.';
    if (authError.indexOf('WEAK_PASSWORD') >= 0) authError = 'Password terlalu lemah. Gunakan minimal 6 karakter.';
    throw new Error(authError);
  }

  var now = firestoreTimestamp_();
  var userFields = {
    name: firestoreString_(params.name), divisi: firestoreString_(params.divisi), jabatan: firestoreString_(params.jabatan),
    active: firestoreBool_(true), status: firestoreString_('aktif'), authUid: firestoreString_(signup.localId), createdAt: now, updatedAt: now
  };
  var accessFields = {
    email: firestoreString_(email), userId: firestoreString_(id), active: firestoreBool_(true), role: firestoreString_('member'), createdAt: now, updatedAt: now
  };
  var base = 'projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents/';
  var commitUrl = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents:commit';
  var writes = [
    { update: { name: base + 'users/' + id, fields: userFields }, updateMask: { fieldPaths: Object.keys(userFields) } },
    { update: { name: base + 'accountAccess/' + email, fields: accessFields }, updateMask: { fieldPaths: Object.keys(accessFields) } }
  ];
  try {
    var commit = UrlFetchApp.fetch(commitUrl, {
      method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + params.adminIdToken },
      payload: JSON.stringify({ writes: writes }), muteHttpExceptions: true
    });
    if (commit.getResponseCode() !== 200) throw new Error('Akun dibuat, tetapi profil Firestore gagal disimpan: ' + commit.getContentText().slice(0, 350));
  } catch (err) {
    // Roll back akun Auth jika sinkronisasi profil gagal.
    try {
      UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:delete?key=' + encodeURIComponent(FIREBASE_API_KEY), {
        method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: signup.idToken }), muteHttpExceptions: true
      });
    } catch (rollbackErr) { Logger.log('Rollback akun gagal: ' + rollbackErr.message); }
    throw err;
  }
  return { success: true, id: id, email: email, uid: signup.localId, message: 'Akun Authentication dan profil Firestore berhasil dibuat.' };
}


// Hanya pemilik workspace yang boleh menetapkan atau mencabut admin.
function setFirebaseMemberRole_(params) {
  if (!params.adminIdToken || !params.memberId || !['admin', 'member'].includes(String(params.role))) throw new Error('Data perubahan peran tidak lengkap.');
  var email = verifyFirebaseAccount_(params.adminIdToken);
  if (email !== WORKSPACE_OWNER_EMAIL) throw new Error('Hanya pemilik Batu Kunci yang boleh menambah atau mencabut admin.');
  var memberId = String(params.memberId).toLowerCase();
  if (!/^[a-z0-9-]+-mdc\.26\.2$/.test(memberId) || memberId === WORKSPACE_OWNER_EMAIL.split('@')[0]) throw new Error('ID anggota tidak valid atau merupakan pemilik workspace.');
  var targetEmail = memberId + WORKSPACE_DOMAIN;
  var access = getAccountAccess_(targetEmail, params.adminIdToken);
  if (!access || access.active !== true || access.userId !== memberId) throw new Error('Akun anggota tidak ditemukan atau sedang nonaktif.');
  var url = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents/accountAccess/' + encodeURIComponent(targetEmail) + '?updateMask.fieldPaths=role&updateMask.fieldPaths=updatedAt';
  var body = { fields: { role: firestoreString_(String(params.role)), updatedAt: firestoreTimestamp_() } };
  var response = UrlFetchApp.fetch(url, { method: 'patch', contentType: 'application/json', headers: { Authorization: 'Bearer ' + params.adminIdToken }, payload: JSON.stringify(body), muteHttpExceptions: true });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) throw new Error('Firestore menolak perubahan peran: ' + response.getContentText().slice(0, 250));
  return { success: true, memberId: memberId, role: String(params.role) };
}

function getOrCreateProfileFolder_() {
  var it = DriveApp.getFoldersByName(PROFILE_FOLDER_NAME);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(PROFILE_FOLDER_NAME);
}

/**
 * Buat tes manual dari editor Apps Script (opsional) — jalanin fungsi
 * ini, cek log-nya, harus muncul "OK" tanpa error.
 */
function testKoneksiDrive() {
  var folder = getOrCreateProfileFolder_();
  Logger.log('OK — bisa akses/bikin folder: ' + folder.getUrl());
}

/**
 * Tes langsung nulis file ke folder servermdc tertentu — buat isolasi
 * masalah "Akses ditolak" di Gallery/Aset. Ganti FOLDER_LINK di bawah
 * ini dengan link folder upload akun yang gagal (dari Settings Batu
 * Kunci), lalu jalanin fungsi ini (pilih testUploadKeFolder di
 * dropdown sebelah tombol Jalankan), baru cek Log eksekusi.
 */
function testUploadKeFolder() {
  var FOLDER_LINK = 'https://drive.google.com/drive/folders/1BIMgk7GXdl1pge5MYupkR9M-hVGeVDH5';

  var m = FOLDER_LINK.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (!m) {
    Logger.log('GAGAL: link gak valid / ID folder gak ketemu di link itu. Cek lagi link-nya.');
    return;
  }
  var folderId = m[1];
  Logger.log('Folder ID yang kepake: ' + folderId);

  var folder = DriveApp.getFolderById(folderId);
  Logger.log('Langkah 1 OK — berhasil buka folder: "' + folder.getName() + '"');

  var file = folder.createFile(Utilities.newBlob('tes dari Batu Kunci', 'text/plain', 'tes-batukunci.txt'));
  Logger.log('Langkah 2 OK — berhasil bikin file tes: ' + file.getUrl());

  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  Logger.log('Langkah 3 OK — berhasil set sharing. SEMUA LANGKAH BERHASIL ✓');
}
