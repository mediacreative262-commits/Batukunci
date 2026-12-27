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
    } else if (params.action === 'enableStudioPlayback') {
      result = enableStudioPlayback_(params);
    } else if (params.action === 'deleteFile') {
      deleteGalleryFile_(params);
      result.success = true;
      result.message = 'File Drive dihapus permanen.';
    } else if (params.action === 'createMember') {
      result = createFirebaseMember_(params);
    } else if (params.action === 'setMemberRole') {
      result = setFirebaseMemberRole_(params);
    } else if (params.action === 'sendPushEvent') {
      result = sendBatuKunciPushEvent_(params);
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
      fields: 'id,name,mimeType,parents,webViewLink,webContentLink,size'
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
  // Studio menentukan akses berdasarkan metadata di server, bukan hanya flag
  // publicAccess dari browser. Semua aset tetap di folder Studio; hanya media
  // video/audio yang diberi permission Anyone-with-link untuk kebutuhan player.
  // Gambar, dokumen, dan aset non-media tidak otomatis dibuka.
  var playbackAccess = false;
  var wantsPublicAccess = params.publicAccess === true || String(params.publicAccess).toLowerCase() === 'true';
  var isStudioPlayback = params.studioPlayback === true || String(params.studioPlayback).toLowerCase() === 'true';
  if (isStudioPlayback && isPlayableStudioMetadata_(metadata)) {
    if (!params.idToken) throw new Error('Sesi login diperlukan untuk mengaktifkan pemutaran media Studio.');
    verifyActiveStudioMember_(params.idToken);
    playbackAccess = ensureAnyoneReaderPermission_(fileId);
  } else if (wantsPublicAccess && !isStudioPlayback) {
    // Jalur lama aplikasi utama, termasuk foto Member Spotlight, tetap sama.
    ensureAnyoneReaderPermission_(fileId);
  }
  // Ambil ulang metadata setelah permission dibuat agar webContentLink tersedia.
  try {
    metadata = Drive.Files.get(fileId, {
      supportsAllDrives: true,
      fields: 'id,name,mimeType,parents,webViewLink,webContentLink,size'
    });
  } catch (refreshErr) {
    // Metadata awal tetap cukup untuk menghasilkan fallback URL.
  }
  return {
    success: true,
    fileId: fileId,
    playbackAccess: playbackAccess,
    mediaUrl: playbackAccess ? (metadata.webContentLink || ('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(fileId))) : '',
    viewLink: metadata.webViewLink || ('https://drive.google.com/file/d/' + fileId + '/view')
  };
}

// Pastikan hanya link file media Studio yang diminta pemilik project/anggota aktif
// yang menjadi Anyone-with-link. Fungsi dipakai untuk aset lama yang sebelumnya private.
function enableStudioPlayback_(params) {
  if (!params.fileId || !params.folderId || !params.idToken) {
    throw new Error('fileId, folderId, dan sesi login diperlukan untuk mengaktifkan preview.');
  }
  verifyActiveStudioMember_(params.idToken);

  var fileId = String(params.fileId);
  var folderId = String(params.folderId);
  var metadata = Drive.Files.get(fileId, {
    supportsAllDrives: true,
    fields: 'id,name,mimeType,parents,webViewLink,webContentLink,size'
  });
  var parents = metadata.parents || [];
  if (parents.indexOf(folderId) === -1) throw new Error('File tidak berada di folder Drive yang dipilih. Akses tidak diubah.');
  if (!isPlayableStudioMetadata_(metadata)) {
    throw new Error('Hanya file video dan audio yang dapat diaktifkan untuk pemutaran langsung.');
  }
  ensureAnyoneReaderPermission_(fileId);
  try {
    metadata = Drive.Files.get(fileId, {
      supportsAllDrives: true,
      fields: 'id,name,mimeType,parents,webViewLink,webContentLink,size'
    });
  } catch (refreshErr) {}
  return {
    success: true,
    fileId: fileId,
    playbackAccess: true,
    mediaUrl: metadata.webContentLink || ('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(fileId)),
    viewLink: metadata.webViewLink || ('https://drive.google.com/file/d/' + fileId + '/view')
  };
}



function isPlayableStudioMetadata_(metadata) {
  var mime = String(metadata && metadata.mimeType || '').toLowerCase();
  if (/^(video|audio)\//.test(mime)) return true;
  var name = String(metadata && metadata.name || '').toLowerCase();
  return /\.(mp4|m4v|mov|webm|ogv|mkv|mp3|wav|m4a|aac|ogg|flac)$/.test(name);
}

function verifyActiveStudioMember_(idToken) {
  var email = verifyFirebaseAccount_(idToken);
  if (!email || email.slice(-WORKSPACE_DOMAIN.length) !== WORKSPACE_DOMAIN) {
    throw new Error('Hanya akun anggota Batu Kunci yang dapat mengaktifkan preview Studio.');
  }
  var access = getAccountAccess_(email, idToken);
  if (!access || access.active !== true || !access.userId) throw new Error('Akun Batu Kunci tidak aktif atau tidak memiliki akses.');
  var profileUrl = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents/users/' + encodeURIComponent(access.userId);
  var profileResponse = UrlFetchApp.fetch(profileUrl, {
    method: 'get', headers: { Authorization: 'Bearer ' + idToken }, muteHttpExceptions: true
  });
  if (profileResponse.getResponseCode() !== 200) throw new Error('Profil anggota tidak ditemukan atau tidak dapat diverifikasi.');
  var profileDoc = JSON.parse(profileResponse.getContentText() || '{}');
  var profileFields = profileDoc.fields || {};
  var profileActive = profileFields.active ? profileFields.active.booleanValue : true;
  var profileStatus = profileFields.status ? String(profileFields.status.stringValue || '').toLowerCase() : '';
  if (profileActive === false || profileStatus === 'nonaktif') throw new Error('Profil anggota sedang nonaktif. Akses pemutaran tidak diubah.');
  return email;
}

function ensureAnyoneReaderPermission_(fileId) {
  try {
    var permissionList = Drive.Permissions.list(fileId, {
      supportsAllDrives: true,
      fields: 'permissions(id,type,role)'
    });
    var hasAnyonePermission = (permissionList.permissions || []).some(function (permission) {
      return permission.type === 'anyone' && (permission.role === 'reader' || permission.role === 'writer' || permission.role === 'owner');
    });
    if (!hasAnyonePermission) {
      Drive.Permissions.create(
        { type: 'anyone', role: 'reader' },
        fileId,
        { supportsAllDrives: true, fields: 'id,type,role' }
      );
    }
    return true;
  } catch (err) {
    throw new Error('Google Drive menolak akses Anyone with the link. Periksa kebijakan berbagi Drive: ' + (err.message || err));
  }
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


/* ============================================================
 * BATU KUNCI — FREE PUSH BRIDGE (Firebase Spark + Apps Script)
 * FCM remains free. This code uses the Apps Script owner's
 * OAuth token; it does NOT use Firebase Cloud Functions.
 * ============================================================ */

function bkFirestoreDocUrl_(path) {
  return 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents/' +
    String(path).split('/').map(encodeURIComponent).join('/');
}

function bkGetDoc_(path, bearerToken) {
  var response = UrlFetchApp.fetch(bkFirestoreDocUrl_(path), {
    method: 'get', headers: { Authorization: 'Bearer ' + bearerToken }, muteHttpExceptions: true
  });
  if (response.getResponseCode() === 404) return null;
  if (response.getResponseCode() !== 200) throw new Error('Firestore read gagal (' + response.getResponseCode() + '): ' + response.getContentText().slice(0, 220));
  return JSON.parse(response.getContentText() || '{}');
}

function bkListDocs_(collection, bearerToken) {
  var all = [], pageToken = '';
  do {
    var url = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents/' + encodeURIComponent(collection) + '?pageSize=1000';
    if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
    var response = UrlFetchApp.fetch(url, { method: 'get', headers: { Authorization: 'Bearer ' + bearerToken }, muteHttpExceptions: true });
    if (response.getResponseCode() !== 200) throw new Error('Firestore list ' + collection + ' gagal (' + response.getResponseCode() + '): ' + response.getContentText().slice(0, 220));
    var payload = JSON.parse(response.getContentText() || '{}');
    all = all.concat(payload.documents || []);
    pageToken = payload.nextPageToken || '';
  } while (pageToken && all.length < 5000);
  return all;
}

function bkField_(doc, key) {
  var v = doc && doc.fields ? doc.fields[key] : null;
  if (!v) return null;
  if (Object.prototype.hasOwnProperty.call(v, 'stringValue')) return v.stringValue;
  if (Object.prototype.hasOwnProperty.call(v, 'booleanValue')) return v.booleanValue;
  if (Object.prototype.hasOwnProperty.call(v, 'integerValue')) return Number(v.integerValue);
  if (Object.prototype.hasOwnProperty.call(v, 'doubleValue')) return Number(v.doubleValue);
  if (Object.prototype.hasOwnProperty.call(v, 'timestampValue')) return v.timestampValue;
  return v;
}

function bkArrayField_(doc, key) {
  var v = doc && doc.fields ? doc.fields[key] : null;
  var values = v && v.arrayValue && Array.isArray(v.arrayValue.values) ? v.arrayValue.values : [];
  return values.map(function (item) {
    if (item.stringValue != null) return String(item.stringValue);
    if (item.referenceValue != null) return String(item.referenceValue).split('/').pop();
    return '';
  }).filter(Boolean);
}

function bkFirestoreScalar_(value) {
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (value && value.__timestamp) return { timestampValue: value.__timestamp };
  return { stringValue: String(value == null ? '' : value) };
}

function bkCreateNotification_(docId, fields, bearerToken) {
  var url = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/databases/(default)/documents/notifications?documentId=' + encodeURIComponent(docId);
  var out = {};
  Object.keys(fields).forEach(function (key) { out[key] = bkFirestoreScalar_(fields[key]); });
  var response = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + bearerToken },
    payload: JSON.stringify({ fields: out }), muteHttpExceptions: true
  });
  // A duplicate is expected when a browser created the same reminder first.
  if (response.getResponseCode() === 409) return false;
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
    Logger.log('Notification doc gagal dibuat: ' + response.getResponseCode() + ' ' + response.getContentText().slice(0, 180));
    return false;
  }
  return true;
}

function bkGetUserPushProfile_(userId, bearerToken) {
  var doc = bkGetDoc_('users/' + userId, bearerToken);
  if (!doc) return null;
  if (bkField_(doc, 'active') === false || bkField_(doc, 'notificationEnabled') === false) return null;
  var token = bkField_(doc, 'fcmToken');
  if (!token || String(token).length < 20) return null;
  return { id: userId, token: String(token) };
}

function bkSendFcm_(token, title, body, data) {
  var oauth = ScriptApp.getOAuthToken();
  var endpoint = 'https://fcm.googleapis.com/v1/projects/' + FIREBASE_PROJECT_ID + '/messages:send';
  var safeData = {};
  Object.keys(data || {}).forEach(function (key) { safeData[key] = String(data[key] == null ? '' : data[key]); });
  var message = {
    message: {
      token: token,
      notification: { title: String(title || 'Batu Kunci').slice(0, 100), body: String(body || 'Ada pembaruan baru.').slice(0, 220) },
      data: safeData,
      webpush: { notification: { icon: './icon-192.png', badge: './icon-192.png', tag: safeData.tag || 'batukunci' } }
    }
  };
  var response = UrlFetchApp.fetch(endpoint, {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + oauth },
    payload: JSON.stringify(message), muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    Logger.log('FCM send gagal (' + code + '): ' + response.getContentText().slice(0, 280));
    return false;
  }
  return true;
}

function bkSendToUsers_(userIds, senderId, bearerToken, title, body, data, notificationBase) {
  var ids = Array.from(new Set((userIds || []).map(String).filter(function (id) { return id && id !== senderId; })));
  var sent = 0;
  var props = PropertiesService.getScriptProperties();
  ids.forEach(function (userId) {
    try {
      var eventPrefix = notificationBase && notificationBase.idPrefix ? String(notificationBase.idPrefix) : '';
      var dedupeKey = eventPrefix ? 'bk_push_sent_' + eventPrefix + '_' + userId : '';
      if (dedupeKey && props.getProperty(dedupeKey)) return;
      var profile = bkGetUserPushProfile_(userId, bearerToken);
      if (!profile) return;
      if (bkSendFcm_(profile.token, title, body, data)) {
        sent++;
        if (dedupeKey) props.setProperty(dedupeKey, '1');
      }
      if (notificationBase && notificationBase.createDoc !== false) {
        var docId = String(notificationBase.idPrefix || 'bk') + '_' + userId;
        var fields = {
          userId: userId, type: notificationBase.type || 'general', title: title, body: body,
          read: false, createdAt: { __timestamp: new Date().toISOString() }
        };
        if (notificationBase.projectId) fields.projectId = notificationBase.projectId;
        if (notificationBase.chatId) fields.chatId = notificationBase.chatId;
        bkCreateNotification_(docId, fields, bearerToken);
      }
    } catch (err) { Logger.log('Push recipient ' + userId + ' gagal: ' + err.message); }
  });
  return sent;
}

function sendBatuKunciPushEvent_(params) {
  if (!params.idToken) throw new Error('ID Token Firebase wajib ada.');
  var email = verifyFirebaseAccount_(params.idToken);
  var access = getAccountAccess_(email, params.idToken);
  if (!access || access.active !== true || !access.userId) throw new Error('Akun tidak aktif atau tidak terdaftar.');
  var senderId = String(access.userId);
  var eventType = String(params.eventType || '');

  if (eventType === 'chat') {
    var chatId = String(params.chatId || '');
    var messageId = String(params.messageId || '');
    if (!chatId || !messageId) throw new Error('chatId/messageId tidak lengkap.');
    var chat = bkGetDoc_('chats/' + chatId, params.idToken);
    var memberIds = bkArrayField_(chat, 'memberIds');
    var memberEmails = bkArrayField_(chat, 'memberEmails').map(function (x) { return x.toLowerCase(); });
    if (!chat || memberIds.indexOf(senderId) < 0 || memberEmails.indexOf(email.toLowerCase()) < 0) throw new Error('Pengirim bukan anggota chat ini.');
    var message = bkGetDoc_('chats/' + chatId + '/messages/' + messageId, params.idToken);
    if (!message || String(bkField_(message, 'senderId') || '') !== senderId) throw new Error('Pesan tidak valid atau bukan milik pengirim.');
    var chatType = String(bkField_(chat, 'type') || 'group');
    var senderName = String(bkField_(message, 'senderName') || 'Anggota');
    var chatName = String(bkField_(chat, 'name') || 'Grup Chat');
    var text = String(bkField_(message, 'text') || 'Mengirim lampiran baru.').slice(0, 120);
    var title = chatType === 'dm' ? 'Pesan dari ' + senderName : 'Pesan baru di ' + chatName;
    var recipients = memberIds.filter(function (id) { return id !== senderId; });
    var sentChat = bkSendToUsers_(recipients, senderId, params.idToken, title, text,
      { type: 'chat', chatId: chatId, messageId: messageId, tag: 'chat-' + chatId },
      { type: 'chat', chatId: chatId, idPrefix: 'bk_chat_' + messageId });
    return { success: true, sent: sentChat };
  }

  if (eventType === 'comment') {
    var projectId = String(params.projectId || ''), commentId = String(params.commentId || '');
    if (!projectId || !commentId) throw new Error('projectId/commentId tidak lengkap.');
    var project = bkGetDoc_('projects/' + projectId, params.idToken);
    var comment = bkGetDoc_('projects/' + projectId + '/comments/' + commentId, params.idToken);
    if (!project || !comment || String(bkField_(comment, 'senderId') || '') !== senderId) throw new Error('Komentar tidak valid.');
    var recipients = bkArrayField_(project, 'assignedTo');
    var createdBy = String(bkField_(project, 'createdBy') || '');
    if (createdBy) recipients.push(createdBy);
    var projectName = String(bkField_(project, 'nama') || 'project');
    var senderName = String(bkField_(comment, 'senderName') || 'Anggota');
    var commentText = String(bkField_(comment, 'text') || 'Mengirim komentar.').slice(0, 120);
    var sentComment = bkSendToUsers_(recipients, senderId, params.idToken,
      'Komentar baru di ' + projectName, senderName + ': ' + commentText,
      { type: 'comment', projectId: projectId, tag: 'comment-' + projectId },
      { type: 'comment', idPrefix: 'bk_comment_' + commentId, createDoc: false });
    return { success: true, sent: sentComment };
  }

  if (eventType === 'project') {
    var newProjectId = String(params.projectId || '');
    if (!newProjectId) throw new Error('projectId tidak lengkap.');
    var newProject = bkGetDoc_('projects/' + newProjectId, params.idToken);
    if (!newProject || String(bkField_(newProject, 'createdBy') || '') !== senderId) throw new Error('Project tidak valid atau bukan milik pembuat.');
    if (String(bkField_(newProject, 'visibility') || '') !== 'public') return { success: true, sent: 0, skipped: 'Project internal tidak dikirim.' };
    var allUsers = bkListDocs_('users', params.idToken);
    var recipients = allUsers.map(function (doc) { return String((doc.name || '').split('/').pop()); }).filter(Boolean);
    var projectName = String(bkField_(newProject, 'nama') || 'Project baru');
    var sentProject = bkSendToUsers_(recipients, senderId, params.idToken,
      'Project baru di Batu Kunci', projectName + ' telah dipublikasikan.',
      { type: 'project', projectId: newProjectId, tag: 'project-' + newProjectId },
      { type: 'project', projectId: newProjectId, idPrefix: 'bk_project_' + newProjectId });
    return { success: true, sent: sentProject };
  }

  throw new Error('Jenis event push tidak dikenal.');
}

// Jalankan sekali secara manual di Apps Script editor setelah manifest diperbarui.
function installBatuKunciDeadlineTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'bkSendDeadlineReminders') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('bkSendDeadlineReminders').timeBased().everyDays(1).atHour(8).create();
  Logger.log('Trigger deadline Batu Kunci terpasang. Jadwal harian sekitar pukul 08.00 WIB.');
}

function bkSendDeadlineReminders() {
  var ownerToken = ScriptApp.getOAuthToken();
  var projects = bkListDocs_('projects', ownerToken);
  var props = PropertiesService.getScriptProperties();
  var todayText = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
  var today = new Date(todayText + 'T00:00:00+07:00');
  var sentTotal = 0;
  projects.forEach(function (projectDoc) {
    try {
      var fields = projectDoc.fields || {};
      var status = String(bkField_(projectDoc, 'status') || '');
      var deadline = String(bkField_(projectDoc, 'deadline') || '');
      if (!deadline || status === 'selesai') return;
      var deadlineDate = new Date(deadline + 'T00:00:00+07:00');
      if (isNaN(deadlineDate.getTime())) return;
      var left = Math.round((deadlineDate.getTime() - today.getTime()) / 86400000);
      if ([3, 2, 1, 0].indexOf(left) < 0) return;
      var projectId = String((projectDoc.name || '').split('/').pop());
      var recipients = bkArrayField_(projectDoc, 'assignedTo');
      var creator = String(bkField_(projectDoc, 'createdBy') || '');
      if (creator) recipients.push(creator);
      recipients = Array.from(new Set(recipients));
      var title = left === 0 ? 'Deadline hari ini' : 'Deadline H-' + left;
      var projectName = String(bkField_(projectDoc, 'nama') || 'Project');
      var body = 'Project “' + projectName + '” belum selesai dan deadline ' + deadline + '.';
      recipients.forEach(function (userId) {
        var key = 'bk_deadline_' + userId + '_' + projectId + '_' + deadline + '_h' + left;
        if (props.getProperty(key)) return;
        var profile = bkGetUserPushProfile_(userId, ownerToken);
        if (!profile) return;
        if (bkSendFcm_(profile.token, title, body, { type: 'deadline', projectId: projectId, tag: 'deadline-' + projectId + '-h' + left })) {
          props.setProperty(key, '1');
          var notificationId = (userId + '_' + projectId + '_' + deadline + '_h' + left).replace(/[^a-zA-Z0-9_-]/g, '_');
          bkCreateNotification_(notificationId, {
            userId: userId, projectId: projectId, type: 'deadline', title: title, body: body,
            read: false, createdAt: { __timestamp: new Date().toISOString() }
          }, ownerToken);
          sentTotal++;
        }
      });
    } catch (err) { Logger.log('Deadline project error: ' + err.message); }
  });
  Logger.log('Batu Kunci deadline push sent: ' + sentTotal);
  return sentTotal;
}


/**
 * DIAGNOSTIK CREATIVE STUDIO (READ-ONLY)
 * Ganti FILE_ID dengan ID video/audio dari Asset Library Studio, lalu jalankan
 * testStudioDriveAccess. Fungsi ini tidak mengubah permission atau file.
 */
function testStudioDriveAccess() {
  var FILE_ID = 'GANTI_DENGAN_FILE_ID_VIDEO';
  if (!FILE_ID || FILE_ID === 'GANTI_DENGAN_FILE_ID_VIDEO') {
    Logger.log('Isi FILE_ID dengan ID file video/audio Studio terlebih dahulu.');
    return;
  }

  try {
    var metadata = Drive.Files.get(FILE_ID, {
      supportsAllDrives: true,
      fields: 'id,name,mimeType,parents,webViewLink,webContentLink,size'
    });
    Logger.log('1. DRIVE API: OK');
    Logger.log('Nama: ' + metadata.name);
    Logger.log('MIME: ' + metadata.mimeType);
    Logger.log('Ukuran: ' + metadata.size);
    Logger.log('Folder induk: ' + JSON.stringify(metadata.parents || []));
    Logger.log('Media dikenali: ' + isPlayableStudioMetadata_(metadata));
    Logger.log('WebContentLink tersedia: ' + !!metadata.webContentLink);

    var permissionList = Drive.Permissions.list(FILE_ID, {
      supportsAllDrives: true,
      fields: 'permissions(id,type,role)'
    });
    var anyone = (permissionList.permissions || []).filter(function (permission) {
      return permission.type === 'anyone';
    });
    Logger.log('2. PERMISSION ANYONE: ' + JSON.stringify(anyone));
    Logger.log(anyone.some(function (permission) { return permission.role === 'reader'; })
      ? 'HASIL: file sudah dapat dibaca melalui link.'
      : 'HASIL: file belum memiliki permission Anyone Reader.');
  } catch (err) {
    Logger.log('DIAGNOSTIK GAGAL: ' + (err.message || String(err)));
    throw err;
  }
}
