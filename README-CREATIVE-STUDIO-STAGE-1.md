# Batu Kunci Creative Studio — Stage 1 (separate page)

Patch ini membuat Creative Studio sebagai halaman mandiri di `creative-studio/studio.html`. Halaman utama Batu Kunci tidak memuat stylesheet, library, atau JavaScript editor. `app.js` hanya menambahkan satu tautan **Buka Creative Studio** pada detail project.

## Isi Stage 1

- Asset Library per project: membaca aset lama dari `project.aset` dan aset baru dari subkoleksi Firestore `studioAssets`.
- Upload gambar, video, audio, PDF, dan arsip ke folder Google Drive yang dipilih di Settings → Drive Accounts. Upload memakai Apps Script resumable upload bridge yang sudah digunakan Batu Kunci.
- Timeline project bersama dengan 4 track dasar (Video 01, Video 02, Audio 01, Audio 02).
- Menambahkan aset gambar/video/audio ke timeline, mengubah nama, track, posisi, dan durasi klip, serta menghapus klip.
- Perubahan timeline disimpan sebagai dokumen klip terpisah di `projects/{projectId}/studioClips`. Perubahan klip berbeda tidak menulis ulang satu array timeline besar.
- Perubahan klip tersinkron melalui Firestore `onSnapshot`. Saat dua anggota menyunting klip yang sama, pemeriksaan versi transaksi menolak simpanan yang stale dan menampilkan pesan konflik.
- Playhead, preview, dan zoom bersifat lokal untuk tiap perangkat. Perubahan posisi/durasi klip bersifat bersama.

## Pasang ke branch fitur

1. Buka GitHub dan pastikan branch aktif adalah `feature/creative-studio`.
2. Dari source `Batukunci-main (16)`, ganti file root `app.js` dengan file `app.js` dari patch ini.
3. Buat folder `creative-studio` pada root repository, lalu tambahkan seluruh file dari folder tersebut di patch dengan struktur dan nama yang sama.
4. Untuk `firestore.rules`, jangan langsung mengganti seluruh file. Buka Rules yang sedang aktif di repository/Console, lalu tambahkan snippet pada `CREATIVE-STUDIO-FIRESTORE-RULES-SNIPPET.txt` ke dalam `match /projects/{projectId}`. File `firestore.rules` di patch ini adalah salinan lengkap berbasis source `(16)` untuk referensi perbandingan.
5. Commit perubahan pada branch `feature/creative-studio`.
6. Publish Firestore Rules setelah memastikan blok baru berada DI DALAM `match /projects/{projectId}`.
7. Uji branch fitur melalui deployment/preview branch tersebut. GitHub Pages yang masih mengarah ke `main` tidak otomatis menampilkan commit dari branch fitur.

## Cara uji

1. Login ke Batu Kunci menggunakan akun anggota aktif.
2. Buka Home → expand salah satu project → tekan **Buka Creative Studio**.
3. Pastikan project dan daftar aset tampil.
4. Pilih akun Drive yang folder-nya sudah disetel di Settings → Drive Accounts. Upload satu file kecil dulu.
5. Tekan **Timeline** pada aset gambar/video/audio. Klip akan muncul di track bersama.
6. Buka URL Creative Studio project yang sama pada browser/perangkat lain dengan akun anggota aktif. Pastikan klip muncul. Ubah posisi/durasi klip dari perangkat pertama dan lihat sinkronisasi.
7. Coba edit klip yang sama dari dua perangkat dalam waktu berdekatan. Bila versi sudah berubah, simpanan stale seharusnya ditolak dengan pesan konflik.

## Catatan arsitektur dan batas tahap

- `studio.html` tidak memuat `app.js`, `style.css`, Chart.js, FullCalendar, GSAP, AI module, atau komponen dashboard lainnya. Dependensi halaman ini dibatasi ke Firebase compat SDK, Lucide, dan file Creative Studio sendiri.
- Login memakai Firebase Auth persistence yang sama dengan Batu Kunci pada origin yang sama. Pengguna harus sudah login lewat Batu Kunci lebih dulu.
- File disimpan ke Google Drive; metadata aset dan klip disimpan di Firestore. Google Drive 400 GB bukan server komputasi/rendering video.
- Upload menggunakan Apps Script bridge dan secret client-side yang sama dengan implementasi Batu Kunci sekarang. Ini mempertahankan kompatibilitas, tetapi shared secret di browser bukan mekanisme autentikasi kuat. Jangan menganggapnya sebagai proteksi upload tingkat tinggi.
- Aturan Firestore mengizinkan anggota aktif mengakses subkoleksi Studio di dalam project, selaras dengan aturan project yang ada pada source ini.
- Timeline Stage 1 ini menyimpan komposisi dasar (asset, track, posisi, durasi). Belum ada decoding dan preview komposit multi-track, frame-accurate trim/split, efek/transisi, keyframe, subtitle, audio mixing, render, atau export video. UI tidak menampilkan tombol export palsu.
- Konflik edit ditangani per dokumen klip melalui field `version` dan Firestore transaction. Edit objek berbeda bisa berjalan bersamaan. Belum ada CRDT/undo history atau sistem presence anggota aktif.
- Playhead/zoom tidak disinkronkan. Setiap editor bisa meninjau timeline masing-masing tanpa menggeser posisi anggota lain.
- Patch ini tidak memerlukan Cloud Functions baru dan tidak mengubah `Code.gs` atau `app.html`.
