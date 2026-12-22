/* Batu Kunci — Public Member Spotlight */
(() => {
  const section = document.getElementById('member-spotlight-section');
  if (!section || !window.firebase || !firebase.firestore) return;
  const configRef = db.collection('workspaceSettings').doc('memberSpotlight');
  const membersRef = db.collection('spotlightMembers');
  const $ = id => document.getElementById(id);
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  const transitionMs = reducedMotion ? 0 : 680;
  let config = { enabled: false, intervalSeconds: 5 };
  let members = [];
  let currentIndex = 0;
  let currentImg = $('spotlight-photo-current');
  let nextImg = $('spotlight-photo-next');
  let timer = null;
  let transitioning = false;
  let paused = false;

  function safeImageUrl(value) {
    try { const url = new URL(String(value || ''), location.href); return url.protocol === 'https:' ? url.href : ''; }
    catch (_) { return ''; }
  }
  function updateBackground(member) {
    const url = safeImageUrl(member?.backgroundUrl);
    const fallback = 'linear-gradient(125deg, #202832 0%, #454d57 100%)';
    section.querySelector('.bk-spotlight-card').style.backgroundImage = url
      ? `linear-gradient(100deg, rgba(7,11,17,.12) 0%, rgba(7,11,17,.26) 38%, rgba(7,11,17,.76) 62%, rgba(7,11,17,.88) 100%), url("${url.replace(/["\\]/g, '\\$&')}")`
      : fallback;
  }
  function updateText(member) {
    $('spotlight-role').textContent = member.position || 'Anggota';
    $('spotlight-name').textContent = member.name || '';
    $('spotlight-division').textContent = member.division || '';
    $('spotlight-quote').textContent = `“${member.quote || ''}”`;
    $('spotlight-counter').textContent = `${String(currentIndex + 1).padStart(2,'0')} / ${String(members.length).padStart(2,'0')}`;
    const fallback = $('spotlight-photo-fallback');
    const hasPhoto = !!safeImageUrl(member.photoUrl);
    fallback.textContent = String(member.name || 'BK').trim().split(/\s+/).slice(0,2).map(part => part[0] || '').join('').toUpperCase() || 'BK';
    fallback.classList.toggle('is-visible', !hasPhoto);
    const prev = $('spotlight-prev'), next = $('spotlight-next');
    if (prev) prev.disabled = members.length < 2;
    if (next) next.disabled = members.length < 2;
  }
  function showSection() {
    const enabled = config.enabled === true && members.length > 0;
    section.classList.toggle('hidden', !enabled);
    if (!enabled) { clearTimeout(timer); timer = null; return; }
    const oldId = members[currentIndex]?.id;
    const newIndex = Math.max(0, members.findIndex(item => item.id === oldId));
    currentIndex = newIndex;
    currentImg = section.querySelector('.bk-spotlight-photo.is-current') || $('spotlight-photo-current');
    nextImg = section.querySelector('.bk-spotlight-photo.is-next') || $('spotlight-photo-next');
    transitioning = false;
    const member = members[currentIndex];
    currentImg.src = safeImageUrl(member.photoUrl) || '';
    currentImg.className = 'bk-spotlight-photo is-current';
    nextImg.src = '';
    nextImg.className = 'bk-spotlight-photo is-next';
    updateBackground(member);
    updateText(member);
    scheduleNext();
  }
  function scheduleNext() {
    clearTimeout(timer);
    timer = null;
    if (!config.enabled || members.length < 2 || paused || document.hidden) return;
    const delay = Math.max(3, Math.min(20, Number(config.intervalSeconds) || 5)) * 1000;
    timer = setTimeout(() => transitionTo((currentIndex + 1) % members.length), delay);
  }
  function transitionTo(targetIndex) {
    if (transitioning || members.length < 2) return;
    const nextIndex = (targetIndex + members.length) % members.length;
    if (nextIndex === currentIndex) return scheduleNext();
    transitioning = true;
    clearTimeout(timer);
    const nextMember = members[nextIndex];
    const photoUrl = safeImageUrl(nextMember.photoUrl);
    const copy = $('spotlight-copy');
    const fallback = $('spotlight-photo-fallback');
    nextImg.src = photoUrl || '';
    nextImg.className = 'bk-spotlight-photo is-next';
    if (copy) copy.classList.add('is-changing');
    if (fallback) fallback.classList.add('is-changing');
    // Current portrait exits left; the next portrait enters from above.
    void nextImg.offsetWidth;
    requestAnimationFrame(() => {
      currentImg.classList.add('is-exiting-left');
      nextImg.classList.add('is-entering-from-top');
    });
    setTimeout(() => {
      currentIndex = nextIndex;
      const outgoing = currentImg;
      currentImg = nextImg;
      nextImg = outgoing;
      currentImg.className = 'bk-spotlight-photo is-current';
      nextImg.className = 'bk-spotlight-photo is-next';
      nextImg.removeAttribute('src');
      updateBackground(nextMember);
      updateText(nextMember);
      if (copy) { copy.classList.remove('is-changing'); }
      if (fallback) fallback.classList.remove('is-changing');
      transitioning = false;
      scheduleNext();
    }, transitionMs || 20);
  }

  $('spotlight-prev')?.addEventListener('click', () => { paused = false; transitionTo((currentIndex - 1 + members.length) % members.length); });
  $('spotlight-next')?.addEventListener('click', () => { paused = false; transitionTo((currentIndex + 1) % members.length); });
  section.querySelector('.bk-spotlight-card')?.addEventListener('mouseenter', () => { paused = true; clearTimeout(timer); });
  section.querySelector('.bk-spotlight-card')?.addEventListener('mouseleave', () => { paused = false; scheduleNext(); });
  section.addEventListener('focusin', () => { paused = true; clearTimeout(timer); });
  section.addEventListener('focusout', () => { paused = false; scheduleNext(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else scheduleNext(); });

  configRef.onSnapshot(doc => {
    config = { enabled: false, intervalSeconds: 5, ...(doc.exists ? (doc.data() || {}) : {}) };
    showSection();
  }, error => { console.warn('Public Spotlight config unavailable:', error); section.classList.add('hidden'); });
  membersRef.where('active', '==', true).onSnapshot(snapshot => {
    const oldId = members[currentIndex]?.id;
    members = snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() || {}) }))
      .filter(member => safeImageUrl(member.photoUrl) && member.name && member.position && member.quote)
      .sort((a,b) => (Number(a.sortOrder)||999) - (Number(b.sortOrder)||999) || String(a.name||'').localeCompare(String(b.name||''), 'id'));
    const found = members.findIndex(item => item.id === oldId);
    currentIndex = found >= 0 ? found : 0;
    showSection();
  }, error => { console.warn('Public Spotlight members unavailable:', error); section.classList.add('hidden'); });
})();
