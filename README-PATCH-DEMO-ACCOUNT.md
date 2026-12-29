# Batu Kunci — Demo Account & Local Meja Kerja Sandbox

Patch ini menambahkan akun demonstrasi yang dibuat admin, dengan Meja Kerja terpisah dari workspace produksi.

## Fitur

- Admin membuat akun demo dari Profil & Settings.
- Login memiliki pilihan Anggota atau Akun Demo.
- Akun demo memiliki masa berlaku 1, 3, 7, 14, atau 30 hari.
- Admin dapat mencabut atau mengaktifkan kembali akses sebelum masa berlaku habis.
- Demo mendapat Meja Kerja sendiri: Projects, Gallery lokal, Ruang Gagasan, Agenda pribadi, dan Karya Tim (konten publik, hanya baca).
- Projects, file, gagasan, komentar, dan agenda sandbox disimpan di IndexedDB browser, bukan di Firestore workspace atau Google Drive tim.
- Akun demo tidak dapat menggunakan Chat/Japri, notifikasi tim, AI Studio, Creative Studio tim, atau fungsi administrasi.
- Firestore Rules menolak akses demo ke data yang dibatasi untuk anggota aktif.
- Apps Script memverifikasi Firebase ID token anggota aktif sebelum jalur upload, delete, storage, dan push workspace dijalankan.

## Batasan yang perlu diketahui

1. Sandbox bersifat lokal per akun Firebase dan per browser/perangkat. Data tidak tersinkron antarperangkat. Menghapus data situs/browser atau memakai mode privat yang ditutup dapat menghapus data sandbox.
2. Aset demo dibatasi 120 MiB per file. Batas aktual juga bergantung pada kuota penyimpanan browser/perangkat.
3. Revoke/expiry menghentikan akses akun, tetapi tidak dapat menghapus IndexedDB secara remote dari perangkat yang sedang offline. Untuk tamu berbeda, buat akun demo berbeda. Gunakan profil browser terpisah atau mode privat pada perangkat presentasi.
4. Tab Karya Tim hanya membaca data yang memang Public menurut aturan dan struktur aplikasi saat ini. Data Operator Only dan koleksi workspace yang dilindungi activeAccount tidak diberikan kepada demo. Data yang sudah dibuka untuk publik oleh aturan lama tetap merupakan konten publik.
5. Demo sandbox ini belum terhubung ke timeline/editor Creative Studio tim. Creative Studio menolak akun demo agar aset dan proyek Drive tim tidak dapat diakses.
6. Patch ini belum diuji terhadap Firebase live. Uji dengan akun admin dan satu akun demo setelah pemasangan sebelum dipakai untuk portofolio.

## Isi patch

- `app.html`
- `app.js`
- `ai.js`
- `ideas.js` and `ideas.css` (fitur komentar per gagasan dari patch sebelumnya)
- `view.js` and `view.html` (komentar read-only pada Public View)
- `demo-workspace.js` (file baru)
- `demo-workspace.css` (file baru)
- `Code.gs` (Apps Script)
- `firestore.rules`
- `firebase.json`
- `creative-studio/studio.html`
- `creative-studio/studio-core.js`

## Cara memasang

### 0. Cadangkan versi sekarang

Sebelum mengubah apa pun:

- Unduh/backup repository GitHub yang sedang aktif.
- Salin kode `Code.gs` yang sekarang dipakai Apps Script.
- Salin Firestore Rules aktif dari Firebase Console.

Jangan langsung menimpa jika lo sudah punya perubahan baru setelah source `Batukunci-main (20)`.

### 1. Perbarui Firestore Rules terlebih dahulu

1. Buka Firebase Console → Firestore Database → Rules.
2. Bandingkan rules aktif dengan `firestore.rules` dari patch.
3. Jika rules aktif masih sama dengan source main20 + patch Komentar Ruang Gagasan, ganti seluruh isi dengan `firestore.rules` dari ZIP ini lalu klik Publish.
4. Jika ada perubahan rules lain yang dibuat setelah source main20, jangan timpa mentah-mentah. Gabungkan blok `activeAccount`, `demoAccountPath`, `activeDemoAccount`, `/accountAccess/{email}`, `/demoAccounts/{uid}`, serta penolakan demo pada koleksi workspace ke rules terbaru lo.

Rules ini mempertahankan aturan Public yang sudah ada. Karena itu, konten yang memang sudah Public menurut rules lama masih dapat dibaca akun demo.

### 2. Perbarui Apps Script

1. Buka project Google Apps Script yang digunakan oleh URL Web App Batu Kunci sekarang.
2. Buka file `Code.gs`.
3. Ganti seluruh isi file dengan `Code.gs` dari patch, selama tidak ada perubahan Apps Script lain setelah source main20. Jika ada perubahan baru, gabungkan fungsi/guard terkait demo dan verifikasi anggota dengan kode terbaru, jangan menimpa perubahan itu.
4. Klik Save.
5. Pilih Deploy → Manage deployments.
6. Edit deployment Web App yang sedang dipakai.
7. Pilih **New version**, lalu Deploy.
8. Pertahankan URL `/exec` deployment yang digunakan app.js. Jika Google menampilkan URL berbeda, pastikan cocok dengan `UPLOAD_SCRIPT_URL` di app.js.

Perubahan Apps Script ini menambahkan validasi Firebase ID token pada endpoint upload/delete/storage/push. Frontend patch sudah mengirim token pada jalur yang digunakan aplikasi. Setelah deploy, uji upload anggota biasa juga.

### 3. Perbarui file di GitHub Web

Ekstrak ZIP patch terlebih dahulu. Jangan upload ZIP sebagai pengganti source repository.

Di GitHub, buka repository → Add file → Upload files. Upload/replace file berikut dengan path yang sama:

- Root: `app.html`
- Root: `app.js`
- Root: `ai.js`
- Root: `Code.gs`
- Root: `ideas.js`
- Root: `ideas.css`
- Root: `view.js`
- Root: `view.html`
- Root: `firestore.rules`
- Root: `firebase.json`
- Root: `demo-workspace.js` (file baru)
- Root: `demo-workspace.css` (file baru)
- Folder `creative-studio/`: `studio.html`
- Folder `creative-studio/`: `studio-core.js`

Kalau GitHub Web tidak mempertahankan folder saat upload dari HP, buka folder tujuan di GitHub terlebih dahulu sebelum mengunggah file di dalam `creative-studio/`.

**Penting:** `Code.gs` adalah sumber Apps Script, bukan frontend. `firebase.json` pada patch juga menambahkan `Code.gs` ke daftar ignore Hosting agar file backend tidak ikut disajikan sebagai file statis oleh Firebase Hosting.

Commit perubahan ke branch yang dipakai untuk deployment.

### 4. Deploy Firebase Hosting

Upload/commit ke GitHub tidak otomatis memperbarui Firebase Hosting kecuali repository lo memang terhubung ke workflow deployment otomatis.

Setelah commit:

- Jika auto-deploy aktif, tunggu status deployment GitHub Actions/Hosting menjadi berhasil.
- Jika tidak, jalankan proses deploy Hosting yang selama ini lo gunakan.
- `firebase.json` pada patch perlu ikut ter-deploy agar `Code.gs` dikecualikan dari file Hosting.

### 5. Buat akun demo

1. Login sebagai admin Batu Kunci.
2. Buka Profil & Settings.
3. Cari bagian **Demo Account**.
4. Isi nama tamu, password sementara minimal 8 karakter, dan masa berlaku.
5. Klik Buat Akun Demo.
6. Simpan ID, email, dan password yang muncul. Password hanya ditampilkan setelah pembuatan dan tidak disimpan di dokumen profil demo.
7. Bagikan kredensial tersebut kepada tamu.

Tamu login dari halaman login Batu Kunci dengan memilih **Akun Demo**, lalu mengisi ID dan password yang diberikan.

### 6. Uji sebelum digunakan untuk presentasi

Dengan akun demo, coba:

- Buat, ubah status, dan hapus project.
- Upload gambar/video/audio ke Gallery sandbox.
- Buat gagasan, komentar lokal, dan agenda.
- Buka Karya Tim dan pastikan hanya konten Public yang tampil.
- Coba membuka Chat/Japri dan AI Studio: akses harus ditolak/diarahkan kembali.
- Buka Creative Studio langsung melalui URL: akun demo harus ditolak.
- Pastikan semua percobaan tetap ada setelah reload pada browser yang sama.

Dengan akun anggota biasa, uji:

- Login normal.
- Upload Project/Gallery ke Drive.
- Upload media Chat dan voice note.
- Penghapusan item Gallery jika memang digunakan.
- Creative Studio anggota aktif.

Dari akun admin, cabut akses demo dan pastikan akun demo yang sedang online menerima pencabutan lalu logout.

## Catatan keamanan

- Demo tidak memakai koleksi Projects/Ideas/Schedule internal untuk menyimpan percobaannya. Data sandbox berada di IndexedDB browser.
- Jangan memakai akun demo bersama-sama untuk beberapa tamu pada browser/perangkat yang sama. Buat akun berbeda untuk tiap orang.
- Jangan mengunggah materi rahasia atau data pribadi ke sandbox demo pada perangkat bersama.
- `UPLOAD_SECRET` yang berada di frontend bukan rahasia yang bisa disimpan aman dari pengguna browser. Keamanan endpoint sensitif di patch ini mengandalkan verifikasi Firebase ID token dan status/role akun di Firestore, bukan mengandalkan string tersebut sebagai satu-satunya proteksi.
- Patch tidak otomatis menghapus akun Firebase Auth setelah expired/revoke. Akses aplikasi sudah ditolak, tetapi record Auth bisa tetap ada. Admin dapat mencabut akses melalui panel Demo Account.
