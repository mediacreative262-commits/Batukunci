/* Realtime session presence. Each browser tab owns a separate presence document. */
(() => {
  'use strict';
  let context = null, sessionId = '', unsubscribe = null, heartbeat = null;
  const staleAfterMs = 55000;
  function escape(value) { return window.BKStudioCore.escapeHTML(value); }
  function render(docs) {
    const root = document.getElementById('collaboration-avatars');
    const status = document.getElementById('collaboration-status');
    if (!root) return;
    const now = Date.now();
    const active = docs.map(d => ({ id: d.id, ...d.data() })).filter(p => {
      const updated = p.updatedAt?.toMillis?.() || 0;
      return updated && now - updated < staleAfterMs;
    });
    root.innerHTML = active.slice(0, 6).map(p => {
      const initials = (p.name || 'BK').split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase();
      const color = /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#9c82d5';
      return `<span class="presence-avatar" style="--presence-color:${color}" title="${escape(p.name || 'Anggota')} · ${escape(p.activity || 'Mengedit')}">${escape(initials)}</span>`;
    }).join('');
    const names = active.map(p => p.name || 'Anggota');
    if (status) status.textContent = active.length ? `${active.length} online · ${names.slice(0, 2).join(', ')}${active.length > 2 ? ` +${active.length - 2}` : ''}${active.length > 6 ? ' · di atas target 6' : ''}` : 'Menunggu anggota lain';
  }
  async function pulse(activity = 'Mengedit timeline') {
    if (!context || !sessionId) return;
    const ref = window.BKStudioCore.db.collection('projects').doc(context.projectId).collection('studioPresence').doc(sessionId);
    await ref.set({
      userId: context.profile.id, name: context.profile.name, division: context.profile.division || '',
      color: context.profile.color || ['#a98aff','#53b7a0','#e6a34d','#6d9bf2','#df83b2','#8cb45c'][Math.abs(String(context.profile.id).split('').reduce((n,c)=>n+c.charCodeAt(0),0)) % 6], activity,
      updatedAt: window.BKStudioCore.firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
  }
  function init(nextContext) {
    context = nextContext;
    sessionId = `${context.profile.id}_${Math.random().toString(36).slice(2, 10)}`;
    const ref = window.BKStudioCore.db.collection('projects').doc(context.projectId).collection('studioPresence');
    unsubscribe = ref.onSnapshot(snapshot => render(snapshot.docs), error => {
      console.warn('Creative Studio presence:', error);
      const status = document.getElementById('collaboration-status');
      if (status) status.textContent = 'Status kolaborasi tidak tersedia';
    });
    pulse().catch(error => console.warn('Presence heartbeat:', error));
    heartbeat = window.setInterval(() => pulse().catch(error => console.warn('Presence heartbeat:', error)), 18000);
    document.addEventListener('visibilitychange', onVisibility);
  }
  function onVisibility() { if (!document.hidden) pulse('Aktif di workspace').catch(() => {}); }
  async function destroy() {
    if (heartbeat) clearInterval(heartbeat);
    if (unsubscribe) unsubscribe();
    document.removeEventListener('visibilitychange', onVisibility);
    if (context && sessionId) {
      try { await window.BKStudioCore.db.collection('projects').doc(context.projectId).collection('studioPresence').doc(sessionId).delete(); } catch (_) {}
    }
  }
  window.BKStudioCollaboration = { init, pulse, destroy };
})();
