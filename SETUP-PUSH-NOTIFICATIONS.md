# Batu Kunci Push Notification Update

## Hasil audit source
- PWA manifest, Firebase Messaging SDK, `firebase-messaging-sw.js`, token registration, chat/comment triggers, dan scheduler deadline memang sudah ada.
- FCM VAPID public key belum ditulis di `app.js` (SDK masih menggunakan fallback default).
- Firebase `appId` pada messaging service worker berbeda dari `app.js`; sudah disamakan.
- Pesan chat sebelumnya hanya memicu push dari Cloud Function dan tidak membuat item di Notification Center Firestore.
- Project baru belum punya trigger notifikasi.
- Preferensi OFF di browser belum disimpan ke profil Firestore.
- Reminder deadline client dapat membuat dokumen lebih dulu sehingga scheduler menganggap reminder sudah diproses.

## File patch
Ganti file berikut dari patch ke repository:
1. `app.js`
2. `app.html`
3. `firebase-messaging-sw.js`
4. `functions/index.js`

Tidak ada perubahan pada Firestore Rules. Rules yang ada sudah mengizinkan anggota memperbarui `notificationEnabled` dan `fcmToken` pada dokumen profil sendiri; Cloud Functions memakai Admin SDK.

## Wajib: pasang VAPID public key project
1. Buka Firebase Console project `mediacreativeut262b`.
2. Project settings → Cloud Messaging → Web configuration → Web Push certificates.
3. Generate key pair bila belum ada, lalu salin **public key**.
4. Di `app.js`, isi `FCM_VAPID_KEY` dengan public key tersebut. Jangan masukkan private key.

Contoh bentuk baris (gunakan nilai asli dari console, bukan contoh ini):
`const FCM_VAPID_KEY = "PUBLIC_VAPID_KEY_DARI_FIREBASE_CONSOLE";`

FCM `getToken()` bisa memakai default VAPID key, tetapi Firebase menyarankan key project sendiri dan sebagian layanan push memerlukan key non-default.

## Deploy backend
Dari root repository, jalankan:
`cd functions && npm install && cd ..`
`firebase deploy --only functions`

Cloud Functions v2 dan scheduler memerlukan project Firebase yang mendukung deployment Functions/Scheduler (umumnya billing Blaze). Jika functions belum pernah dideploy, Firebase CLI akan meminta pemilihan project dan konfigurasi billing/API yang diperlukan.

Setelah itu commit/push file web ke GitHub Pages seperti alur deployment Batu Kunci sekarang.

## Aktivasi di HP
1. Buka Batu Kunci dari PWA yang sudah di-install, bukan tab browser biasa bila ingin pengalaman standalone.
2. Login.
3. Settings → Notifikasi → aktifkan toggle lalu tekan **Izinkan Notifikasi**.
4. Pastikan izin notifikasi Chrome untuk situs Batu Kunci = Allow.
5. Cek status harus menjadi **Push aktif**.
6. Uji dengan pesan Japri dari akun lain, pesan grup, komentar, dan project public baru.

## Routing saat notifikasi ditekan
- Project/deadline/komentar membuka `app.html#project=<id>`.
- Chat grup/Japri membuka `app.html#chat=<id>`.
- Service worker hanya menampilkan data-only push agar satu notifikasi tidak digambar dua kali.

## Perilaku penerima
- Pesan Japri dan grup: semua anggota chat selain pengirim.
- Komentar project: pembuat project dan anggota yang ditugaskan, kecuali penulis komentar.
- Project public baru: semua profil anggota aktif, kecuali pembuat.
- Project operator-only: anggota yang ditugaskan saja.
- Deadline: pembuat dan anggota yang ditugaskan, H-3, H-2, H-1, dan hari-H.
- Preferensi OFF disimpan di profil, sehingga Cloud Functions tidak mengirim push ke akun yang menonaktifkannya. Item inbox tetap tersimpan untuk riwayat.

## Batasan yang perlu diketahui
- Satu field `fcmToken` per akun berarti perangkat terakhir yang mendaftar akan menggantikan token perangkat sebelumnya. Multi-device per akun memerlukan koleksi token per perangkat.
- File patch sudah diperiksa sintaks JavaScript. Pengiriman push nyata tetap harus dites setelah VAPID key, Cloud Functions, dan izin HP aktif.
