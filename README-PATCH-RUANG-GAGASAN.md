# Batu Kunci — Visual Refinement & Ruang Gagasan Patch

Patch ini dibuat dari source `Batukunci-main (16).zip` yang dikirim pada 26 Desember 2026.

## Isi patch

### Penyegaran Project media
- Preview gambar di kartu/detail Project memakai rasio asli gambar, tidak lagi dipaksa ke ukuran tetap.
- Preview video memakai rasio yang tersimpan saat file dipilih dari perangkat sebelum diunggah ke Google Drive.
- Player video langsung membaca dimensi dari metadata video saat `loadedmetadata`.
- Preview menggunakan sudut rounded dan batas tinggi supaya media portrait tidak memenuhi seluruh layar.
- Pola deteksi ekstensi video dan domain Google Drive diperbaiki.

**Catatan untuk aset lama:** gambar lama otomatis mengikuti dimensi aslinya. Video Google Drive lama yang belum memiliki metadata `aspectRatio` akan memakai fallback 16:9, karena ukuran video di dalam iframe Drive tidak bisa dibaca lintas-domain. Untuk mendapatkan rasio otomatis pada video Drive lama, unggah ulang file melalui tombol upload langsung dari perangkat agar metadata rasio tersimpan. Video URL langsung membaca rasio dari metadata player.

### Kalkulator Nilai UT
- Panel, input, tombol, kartu hasil, metrik, dan tabel mengikuti dark theme Public View.
- Light theme tetap menggunakan tampilan terang.

### Ruang Gagasan
- Halaman baru untuk Ide, Agenda, Rencana, dan Notulen.
- Pilihan divisi Media, Humas, Manajerial, dan Lintas Divisi.
- Visibilitas `Operator Only` (default) atau `Public`.
- Public View hanya menampilkan gagasan dengan `visibility == public`; gagasan Operator Only tidak akan dimuat di halaman publik.
- Rich Text Editor ringan: bold, italic, underline, strikethrough, heading, subheading, paragraf, bullet list, numbered list, checklist, quote, tautan, undo, dan redo.
- Polling opsional. Jika tidak diaktifkan, panel polling tidak dibuat.
- Polling mendukung pilihan teks, URL gambar HTTPS, atau kombinasi keduanya; maksimal 6 pilihan; batas waktu bersifat opsional.
- Satu akun aktif hanya bisa mengirim satu suara untuk satu polling. Dokumen suara menggunakan ID akun sebagai document ID dan aturan Firestore menolak update/delete suara.
- Hasil suara dan persentase terlihat setelah anggota memilih atau polling ditutup.
- Polling publik tetap read-only pada Public View; anggota aktif memberikan suara melalui Operator View.
- Pemilik catatan dan admin dapat mengedit/menghapus. Catatan dapat dikembangkan menjadi Project.
- Saat gagasan dijadikan Project, judul, isi, dan visibilitas dipindahkan ke form Project. Deadline tetap wajib diisi sebelum Project dapat disimpan.

## Cara memasang

1. **Cadangkan project yang sedang aktif.** Simpan ZIP/folder project sebelum mengganti file.
2. Ekstrak patch ini. Salin seluruh file yang ada di ZIP ke root repository Batu Kunci, lalu pilih **Replace/Overwrite** untuk file yang namanya sama.
3. **Deploy Firestore Rules terlebih dahulu.** Buka Firebase Console → project `mediacreativeut262b` → Firestore Database → Rules. Ganti isi rules dengan isi file `firestore.rules` dari patch ini, lalu klik **Publish**. File `firestore.rules` dalam patch adalah rules lengkap dari source terbaru yang menjadi dasar patch ini, bukan potongan yang ditempel di bagian paling bawah.
4. Setelah rules dipublikasikan, commit dan push file website ke repository GitHub Pages seperti alur deployment Batu Kunci biasanya.
5. Buka Operator View dan uji dengan akun anggota aktif:
   - Buat satu catatan Operator Only, pastikan tidak muncul di Public View.
   - Buat satu catatan Public, pastikan muncul di Public View.
   - Buat polling dengan minimal dua pilihan, lalu uji voting memakai dua akun anggota berbeda.
   - Uji konversi catatan menjadi Project dan pastikan deadline wajib diisi.
   - Uji satu gambar portrait, satu gambar landscape, satu video portrait, dan satu video landscape.
6. Buka Public View dalam mode dark dan light untuk memeriksa kalkulator.

## File dalam patch

- `app.html`
- `app.js`
- `data.js`
- `device-responsive.css`
- `firestore.rules`
- `ideas.css`
- `ideas.js`
- `ideas-utils.js`
- `kalkulator-nilai-ut.css`
- `video-preview.js`
- `view.html`
- `view.js`

## Validasi yang dilakukan

- Pemeriksaan sintaks JavaScript dengan `node --check`.
- Pemeriksaan jumlah kurung CSS.
- Pemeriksaan ID HTML duplikat.
- Pemeriksaan link file CSS/JavaScript lokal.
- Uji pola deteksi ekstensi video dan domain Google Drive.

Rules belum dipublikasikan atau diuji pada project Firebase live dari sini. Pastikan langkah deploy Rules dilakukan sebelum pengujian fitur Ruang Gagasan.
