/* Batu Kunci Firebase Cloud Messaging service worker. Keep Firebase config aligned with app.js. */
importScripts('https://www.gstatic.com/firebasejs/12.19.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/12.19.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyBoAiVpGp_QBa_FQYOQefflFwqKv8Pbry0",
  authDomain: "mediacreativeut262b.firebaseapp.com",
  projectId: "mediacreativeut262b",
  storageBucket: "mediacreativeut262b.firebasestorage.app",
  messagingSenderId: "263094318099",
  appId: "1:263094318099:web:2ac146e842a16035cebbe6"
});

const messaging = firebase.messaging();

// Cloud Functions mengirim data-only payload; SW ini yang menggambar notifikasi saat app tertutup.
messaging.onBackgroundMessage(async payload => {
  const data = payload.data || {};
  const title = payload.notification?.title || data.title || 'Batu Kunci';
  const body = payload.notification?.body || data.body || 'Ada pembaruan baru.';
  const tag = data.tag || (data.chatId ? `bk-chat-${data.chatId}` : data.projectId ? `bk-project-${data.projectId}` : 'bk-update');
  await self.registration.showNotification(title, {
    body,
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag,
    renotify: false,
    data: {
      type: data.type || '',
      projectId: data.projectId || '',
      chatId: data.chatId || '',
      url: data.url || ''
    }
  });
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = new URL('./app.html', self.location.href);
  if (data.chatId) target.hash = `chat=${encodeURIComponent(data.chatId)}`;
  else if (data.projectId) target.hash = `project=${encodeURIComponent(data.projectId)}`;
  else if (data.url) {
    try {
      const requested = new URL(data.url, self.location.href);
      if (requested.origin === self.location.origin) target.href = requested.href;
    } catch (_) {}
  }
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const sameApp = windows.find(client => new URL(client.url).origin === target.origin && 'focus' in client);
    if (sameApp) {
      if ('navigate' in sameApp && sameApp.url !== target.href) await sameApp.navigate(target.href);
      return sameApp.focus();
    }
    return clients.openWindow(target.href);
  })());
});
