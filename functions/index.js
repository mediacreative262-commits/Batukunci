const crypto = require('crypto');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { logger } = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();
const messaging = admin.messaging();
const SERVER_TIMESTAMP = () => admin.firestore.FieldValue.serverTimestamp();

function stableNotificationId(sourceKey, userId) {
  return crypto.createHash('sha256').update(`${sourceKey}|${userId}`).digest('hex');
}
function uniqueIds(values) {
  return [...new Set((values || []).filter(value => typeof value === 'string' && value.trim()))];
}
function cleanToken(token) {
  return typeof token === 'string' && token.length > 20 ? token : null;
}
async function createInboxNotification(userId, sourceKey, notification) {
  const id = stableNotificationId(sourceKey, userId);
  const ref = db.collection('notifications').doc(id);
  let pendingPush = false;
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      tx.set(ref, {
        userId,
        type: notification.type || 'update',
        title: notification.title || 'Pembaruan Batu Kunci',
        body: notification.body || '',
        projectId: notification.projectId || '',
        chatId: notification.chatId || '',
        read: false,
        pushSent: false,
        createdAt: SERVER_TIMESTAMP(),
        source: 'cloud-function'
      });
      pendingPush = true;
    } else {
      pendingPush = snap.data()?.pushSent !== true;
    }
  });
  return pendingPush ? userId : null;
}
async function getPushTargets(userIds) {
  const ids = uniqueIds(userIds);
  if (!ids.length) return [];
  const refs = ids.map(id => db.collection('users').doc(id));
  const snaps = await db.getAll(...refs);
  return snaps.map(snap => {
    const data = snap.data() || {};
    return {
      userId: snap.id,
      token: data.active === false || data.notificationEnabled === false ? null : cleanToken(data.fcmToken)
    };
  }).filter(item => item.token);
}
async function sendPush(userIds, title, body, data = {}) {
  const targets = await getPushTargets(userIds);
  const deduped = [...new Map(targets.map(item => [item.token, item])).values()];
  if (!deduped.length) return { sentUserIds: [], targetCount: 0 };

  const messages = deduped.map(item => ({
    token: item.token,
    // Data-only payload: firebase-messaging-sw.js displays the background notification exactly once.
    data: Object.fromEntries(Object.entries({ ...data, title, body }).map(([key, value]) => [key, String(value ?? '')])),
    webpush: { headers: { Urgency: 'high' } }
  }));

  const sentUserIds = [];
  for (let offset = 0; offset < messages.length; offset += 500) {
    const chunkMessages = messages.slice(offset, offset + 500);
    const chunkTargets = deduped.slice(offset, offset + 500);
    const result = await messaging.sendEach(chunkMessages);
    result.responses.forEach((response, index) => {
      const target = chunkTargets[index];
      if (response.success) sentUserIds.push(target.userId);
      else {
        const code = response.error?.code || '';
        logger.warn('Batu Kunci push failed', { userId: target.userId, code });
        if (['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(code)) {
          db.collection('users').doc(target.userId).get().then(snap => {
            if (snap.exists && snap.data()?.fcmToken === target.token) {
              return snap.ref.update({ fcmToken: admin.firestore.FieldValue.delete(), notificationEnabled: false });
            }
            return null;
          }).catch(error => logger.warn('Failed to clean stale FCM token', error));
        }
      }
    });
    logger.info('Batu Kunci push batch', { success: result.successCount, failure: result.failureCount });
  }
  return { sentUserIds, targetCount: deduped.length };
}
async function markPushSent(sourceKey, userIds) {
  const ids = uniqueIds(userIds);
  for (let offset = 0; offset < ids.length; offset += 450) {
    const batch = db.batch();
    ids.slice(offset, offset + 450).forEach(userId => {
      batch.set(db.collection('notifications').doc(stableNotificationId(sourceKey, userId)), { pushSent: true }, { merge: true });
    });
    await batch.commit();
  }
}
async function deliverToUsers(userIds, sourceKey, notification, pushData = {}) {
  const recipients = uniqueIds(userIds);
  if (!recipients.length) return;
  const pending = (await Promise.all(recipients.map(userId => createInboxNotification(userId, sourceKey, notification)))).filter(Boolean);
  if (!pending.length) return;
  await sendPush(pending, notification.title, notification.body, {
    type: notification.type || 'update',
    projectId: notification.projectId || '',
    chatId: notification.chatId || '',
    tag: pushData.tag || `${notification.type || 'update'}-${sourceKey}`
  });
  await markPushSent(sourceKey, pending);
}
async function allActiveUserIds() {
  const snap = await db.collection('users').get();
  return snap.docs.filter(doc => doc.data()?.active !== false).map(doc => doc.id);
}

// Komentar project: beri tahu pembuat dan anggota yang ditugaskan, kecuali pengirim.
exports.notifyProjectComment = onDocumentCreated('projects/{projectId}/comments/{commentId}', async event => {
  const comment = event.data?.data();
  if (!comment) return;
  const projectSnap = await db.doc(`projects/${event.params.projectId}`).get();
  if (!projectSnap.exists) return;
  const project = projectSnap.data() || {};
  const recipients = uniqueIds([...(project.assignedTo || []), project.createdBy]).filter(id => id !== comment.senderId);
  const projectName = project.nama || 'project';
  await deliverToUsers(recipients, `comment_${event.params.projectId}_${event.params.commentId}`, {
    type: 'comment',
    title: `Komentar baru di ${projectName}`,
    body: `${comment.senderName || 'Anggota'}: ${String(comment.text || 'mengirim komentar').slice(0, 120)}`,
    projectId: event.params.projectId
  });
});

// Pesan grup dan Japri: semua anggota lain menerima notifikasi, pengirim dikecualikan.
exports.notifyChatMessage = onDocumentCreated('chats/{chatId}/messages/{messageId}', async event => {
  const message = event.data?.data();
  if (!message) return;
  const chatSnap = await db.doc(`chats/${event.params.chatId}`).get();
  if (!chatSnap.exists) return;
  const chat = chatSnap.data() || {};
  const recipients = uniqueIds(chat.memberIds).filter(id => id !== message.senderId);
  if (!recipients.length) return;
  const isDm = chat.type === 'dm';
  const title = isDm ? `Pesan dari ${message.senderName || 'Anggota'}` : `Pesan baru di ${chat.name || 'Grup Chat'}`;
  const body = message.text ? String(message.text).slice(0, 120) : (message.attachment?.type === 'audio' ? 'Mengirim pesan suara.' : 'Mengirim lampiran baru.');
  await deliverToUsers(recipients, `chat_${event.params.chatId}_${event.params.messageId}`, {
    type: 'chat', title, body, chatId: event.params.chatId
  });
});

// Project baru: public -> semua anggota aktif; operator-only -> anggota yang ditugaskan saja.
exports.notifyProjectCreated = onDocumentCreated('projects/{projectId}', async event => {
  const project = event.data?.data();
  if (!project) return;
  const creatorId = project.createdBy || '';
  let recipients;
  if (project.visibility === 'operator') recipients = uniqueIds(project.assignedTo || []);
  else recipients = await allActiveUserIds();
  recipients = uniqueIds(recipients).filter(id => id !== creatorId);
  if (!recipients.length) return;
  const deadlineText = project.deadline ? ` · Deadline ${project.deadline}` : '';
  await deliverToUsers(recipients, `project_${event.params.projectId}`, {
    type: 'project',
    title: 'Project baru di Batu Kunci',
    body: `${project.nama || 'Project baru'} ditambahkan${deadlineText}.`,
    projectId: event.params.projectId
  });
});

// Reminder deadline H-3, H-2, H-1, dan hari-H. Server-side sehingga tetap berjalan saat PWA ditutup.
exports.deadlineReminders = onSchedule({ schedule: 'every 1 hours', timeZone: 'Asia/Jakarta' }, async () => {
  const now = new Date();
  const jakarta = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
  const today = new Date(`${jakarta}T00:00:00+07:00`);
  const projectsSnap = await db.collection('projects').where('status', '!=', 'selesai').get();
  for (const doc of projectsSnap.docs) {
    const project = doc.data() || {};
    if (!project.deadline) continue;
    const deadline = new Date(`${project.deadline}T00:00:00+07:00`);
    const daysLeft = Math.round((deadline - today) / 86400000);
    if (daysLeft < 0 || daysLeft > 3) continue;
    const recipients = uniqueIds([...(project.assignedTo || []), project.createdBy]);
    if (!recipients.length) continue;
    const title = daysLeft === 0 ? 'Deadline hari ini' : `Deadline H-${daysLeft}`;
    const body = `Project “${project.nama || 'Project'}” belum selesai dan deadline ${project.deadline}.`;
    for (const userId of recipients) {
      // Keep the old deterministic ID so reminders created by the older client are not duplicated.
      const id = `${userId}_${doc.id}_${project.deadline}_h${daysLeft}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      const ref = db.collection('notifications').doc(id);
      let pendingPush = false;
      await db.runTransaction(async tx => {
        const existing = await tx.get(ref);
        if (!existing.exists) {
          tx.set(ref, {
            userId, projectId: doc.id, type: 'deadline', title, body,
            read: false, pushSent: false, createdAt: SERVER_TIMESTAMP(), source: 'scheduler'
          });
          pendingPush = true;
        } else {
          pendingPush = existing.data()?.pushSent !== true;
          if (existing.data()?.pushSent === undefined) tx.set(ref, { pushSent: false }, { merge: true });
        }
      });
      if (pendingPush) {
        await sendPush([userId], title, body, { type: 'deadline', projectId: doc.id, tag: `deadline-${doc.id}-${daysLeft}` });
        await ref.set({ pushSent: true }, { merge: true });
      }
    }
  }
});
