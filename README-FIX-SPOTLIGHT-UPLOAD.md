# Batu Kunci — Fix Upload Member Spotlight

Paket ini memperbaiki dua masalah pada jalur upload foto anggota dan background Member Spotlight.

## Yang diperbaiki

1. **Finalisasi akses publik memakai Advanced Drive Service (Drive API v3)**, bukan `DriveApp.setSharing()` pada file hasil resumable upload. Hanya request dengan `publicAccess: true` (Spotlight) yang diberi permission `Anyone with the link / Viewer`. Upload Gallery/Aset tetap tidak mengubah permission-nya.
2. **Retry untuk sesi yang sebenarnya sudah selesai** sekarang tetap menjalankan proses finalisasi. Sebelumnya, bila browser mengulang setelah upload selesai, uploader mengembalikan data mentah Google Drive dan melewati finalisasi akses publik serta format hasil yang dibutuhkan UI.
3. Error finalisasi dibuat lebih jelas agar bila kebijakan Google Workspace menolak akses publik, pesan yang tampil menyebut operasi yang gagal.

## File di dalam patch

- `app.js` — uploader resumable dan finalisasi di sisi browser.
- `Code.gs` — proses finalisasi file dan permission publik di Apps Script.
- `appsscript.json` — memastikan Advanced Drive Service v3 dan OAuth scope Drive tersedia.

## Cara memasang

### 1. Website Batu Kunci

Ganti `app.js` di repository/deployment website dengan file dari patch, lalu deploy/update website seperti biasa. File `member-spotlight-admin.js` tidak perlu diganti untuk perbaikan ini.

### 2. Apps Script

1. Buka project **Batu Kunci Upload Bridge**.
2. Ganti isi `Code.gs` dengan `Code.gs` dari patch.
3. Pastikan Advanced Google Service **Drive API v3** aktif (manifest `appsscript.json` di patch sudah mencantumkannya).
4. Simpan. Bila manifest perlu disamakan, tampilkan `appsscript.json` dari Project Settings lalu cocokkan dengan file manifest di patch. Jangan menghapus pengaturan lain yang memang khusus project tersebut.
5. Deploy → Manage deployments → Edit deployment Web App → **New version** → Deploy. Pertahankan URL deployment yang sama.

### 3. Uji

1. Refresh website dengan cache baru.
2. Upload satu background Spotlight.
3. Upload satu PNG transparan untuk foto anggota.
4. Pastikan preview muncul, lalu simpan data anggota.
5. Periksa Google Drive: file harus ada dan permission-nya `Anyone with the link / Viewer`.
6. Pastikan upload Gallery dan Aset tetap berjalan.

## Catatan

- Jika Drive API menolak permission `anyone`, Apps Script sekarang akan menampilkan pesan spesifik dari Drive API. Itu berarti kebijakan akun Google Workspace membatasi berbagi publik, bukan masalah format gambar.
- Pemeriksaan yang dilakukan pada paket: sintaks JavaScript, sintaks Apps Script, dan integritas arsip ZIP. Pengujian langsung ke project Firebase/Apps Script produksi tidak dilakukan dari sini.
