BATU KUNCI — HOME / PROJECT VISIBILITY / GALLERY SHORTCUT / VIDEO / ACTIVITY BOARD

Perubahan utama:
1. Home memiliki hero + Explore your workspace (feature cards) dan pergantian section mengembalikan scroll ke awal agar fitur Home tidak terlewat.
2. Pagination dot pada slider jadwal dibuat kecil, pendek, dan rapi.
3. Form Upload Project memiliki visibilitas Publik atau Hanya Operator (default Publik).
4. Public View hanya mengambil project dengan visibility == public. Firestore Rules mengizinkan pembacaan project publik untuk pengunjung tanpa login dan membatasi project operator-only ke anggota aktif.
5. Dokumen project lama yang belum memiliki visibility akan dimigrasikan otomatis menjadi public ketika anggota login membuka Operator.
6. Data project menyimpan nama pembuat, divisi, dan waktu pembuatan. Operator + Public View menampilkan CC: nama · divisi.
7. Detail project memiliki pemilih album + tombol untuk memublikasikan seluruh aset project ke Gallery. Dialog memperingatkan bahwa Gallery tampil di Web View.
8. Video HTML5 mencoba autoplay dalam keadaan muted, playsinline, dan loop ketika terlihat di viewport. Google Drive preview diberi parameter autoplay/mute; keberhasilannya tetap bergantung pada browser dan kebijakan embed.

File berubah:
- app.html
- app.js
- view.html
- view.js
- ui-refresh.css
- firestore.rules
- video-preview.js (baru)

Deployment:
- Replace all changed files and add video-preview.js to GitHub Pages.
- Publish firestore.rules to the Firebase project before testing public/private visibility.
- Project lama otomatis ditandai public saat ada anggota login setelah deploy. Jangan hapus visibility field pada project baru.
- Setelah deploy, hard refresh: browser mungkin memakai app.js/view.js lama dari cache.

Testing:
- Jalankan node --check app.js, node --check view.js, node --check video-preview.js.
- Parse HTML dan CSS.
- Verifikasi dengan satu project publik, satu project operator-only, dan akun publik tanpa login.
- Video autoplay tidak bisa dipaksa jika browser memakai Low Power Mode, penghemat data, reduced-motion, atau kebijakan embed Google Drive menolak autoplay.

UPDATE TAMBAHAN: Sistem poin, pencatatan activityLogs, dan Papan Kontribusi/Leaderboard anggota dihapus dari antarmuka dan alur aplikasi. Rules tidak lagi membuka akses koleksi activityLogs (default deny). Data lama di koleksi activityLogs tidak dihapus otomatis.
