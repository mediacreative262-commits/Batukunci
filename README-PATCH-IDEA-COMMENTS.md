# Batu Kunci — Komentar Ruang Gagasan

Patch ini menambahkan thread komentar untuk setiap catatan Ruang Gagasan (Ide, Agenda, Rencana, dan Notulen).

## Perilaku
- Setiap catatan memiliki thread komentar tersendiri di `ideas/{ideaId}/comments`.
- Anggota aktif dapat mengirim komentar dari Operator View.
- Komentar pada catatan berstatus Public dapat dibaca di Public View.
- Pengunjung Public View hanya dapat membaca komentar; pengiriman komentar tetap memerlukan akun anggota aktif melalui Operator View.
- Komentar berupa teks biasa, maksimal 1.000 karakter.
- Pemilik komentar dan admin dapat menghapus komentar. Pemilik catatan/admin juga dapat menghapus komentar saat menghapus catatannya.
- Menghapus catatan melalui Operator View akan menghapus komentar pada catatan tersebut terlebih dahulu.
- Thread dimuat saat dibuka dan menampilkan maksimal 50 komentar terbaru.

## File yang berubah
- `ideas.js` — UI, pengiriman, listener realtime, dan penghapusan komentar pada Operator View.
- `view.js` — tampilan thread komentar read-only pada catatan Public.
- `ideas.css` — tampilan responsif untuk thread komentar.
- `firestore.rules` — akses baca/tulis komentar dengan pemeriksaan akun aktif dan kepemilikan.
- `app.html` dan `view.html` — pembaruan versi cache untuk stylesheet dan script yang berubah.

## Pemasangan
1. Cadangkan repository dan Firestore Rules yang sedang aktif.
2. Ganti file-file dari patch pada root repository (`ideas.js`, `view.js`, `ideas.css`, `firestore.rules`, `app.html`, dan `view.html`).
3. Buka Firebase Console → Firestore Database → Rules. Periksa dan publikasikan rules lengkap dari file `firestore.rules` ini. File tersebut berasal dari source `Batukunci-main (20).zip` dan menambahkan aturan komentar tanpa menghapus aturan fitur yang sudah ada.
4. Commit/push file website ke GitHub seperti biasa.
5. Uji melalui Operator View: buka satu catatan, pilih Komentar, kirim komentar, lalu pastikan komentar muncul realtime.
6. Uji melalui Public View: buka catatan Public dan pastikan komentar terlihat namun tidak ada kolom untuk mengirim komentar.
7. Uji akun anggota berbeda: anggota lain dapat mengirim komentar; hanya pemilik komentar/admin yang dapat menghapusnya.

## Catatan keamanan
- Komentar tidak menggunakan HTML; teks di-escape saat ditampilkan.
- Public View hanya dapat membaca komentar dari catatan dengan `visibility == 'public'`.
- Akun tidak aktif dan pengunjung umum tidak dapat membuat komentar.
- Rules belum dipublikasikan atau diuji pada Firebase live. Publikasikan rules sebelum menguji fitur.
