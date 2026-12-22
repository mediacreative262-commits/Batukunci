# Batu Kunci — Tema Kepengurusan 2026

## Fitur
- Menambahkan preset `Kepengurusan 2026` dengan palet Electric Purple, Neon Lime, Deep Aubergine, Royal Purple, Lavender Purple, Soft Lime, Pure White, dan Olive Green.
- Tema default Batu Kunci tetap `Batu Kunci Original`; preset baru tidak otomatis aktif.
- Pemilihan tema berada di Operator > Settings > Appearance / Theme dan hanya ditampilkan untuk admin workspace. Setiap kartu dapat dipratinjau terlebih dahulu, lalu diterapkan atau dibatalkan.
- Tema disimpan pada `workspaceSettings/appearance` dan disinkronkan real-time ke Operator dan Public View.
- Mode terang/gelap tetap menjadi preferensi lokal masing-masing pengguna, terpisah dari skin workspace.

## File yang berubah
`app.html`, `app.js`, `view.js`, `style.css`, `ui-refresh.css`, `labs-refresh.css`, `firestore.rules`, `README-THEME-KEPENGURUSAN-2026.md`.

## Deployment
1. Deploy file frontend yang berubah ke hosting/GitHub Pages.
2. Publikasikan `firestore.rules` yang sudah diperbarui. Rules ini mengizinkan pembacaan publik untuk `workspaceSettings/appearance`, tetapi hanya admin workspace yang boleh menulisnya.
3. Login sebagai admin workspace, buka Settings > Appearance / Theme, klik `Pratinjau` pada `Kepengurusan 2026`, lalu pilih `Terapkan tema` untuk menyimpan. Preview dapat dibatalkan tanpa mengubah tema tersimpan.
4. Buka Public View di tab/perangkat lain untuk memastikan perubahan tersinkron.

## Catatan
- Jangan menghapus dokumen `workspaceSettings/appearance` setelah tema dipilih; field `skin` menentukan preset global.
- Jika dokumen belum ada, sistem menggunakan `original` sebagai fallback.
- Pengujian pada Firebase produksi tidak dijalankan dari paket lokal ini. Setelah rules dipublikasikan, lakukan smoke test login admin, akses anggota biasa, dan Public View.
