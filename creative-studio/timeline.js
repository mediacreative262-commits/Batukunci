/* Shared multi-track timeline with local transport, optimistic concurrency and edit history. */
(() => {
  'use strict';
  const core = () => window.BKStudioCore;
  const TRACKS = [
    { id: 'video1', label: 'VIDEO 01', kind: 'video' },
    { id: 'video2', label: 'VIDEO 02', kind: 'video' },
    { id: 'video3', label: 'VIDEO 03', kind: 'video' },
    { id: 'overlay1', label: 'OVERLAY', kind: 'video' },
    { id: 'text1', label: 'TEXT', kind: 'text' },
    { id: 'audio1', label: 'AUDIO 01', kind: 'audio' },
    { id: 'audio2', label: 'AUDIO 02', kind: 'audio' }
  ];
  const PX_PER_SECOND = 18;
  const FILTER_NAMES = ['none', 'cinematic', 'mono', 'sepia', 'warm', 'cool', 'vivid'];
  let context = null, clips = [], unsubscribe = null;
  let selectedClipId = null, selectedClip = null;
  let inspectorDirty = false, remoteChanged = false, saving = false;
  let playheadSeconds = 0, viewZoom = 1, viewMaxSeconds = 60;
  let playing = false, rafId = 0, lastFrameAt = 0;
  let history = [], redoStack = [];

  const projectRef = () => core().db.collection('projects').doc(context.projectId);
  const clipsRef = () => projectRef().collection('studioClips');
  const nowStamp = () => core().firebase.firestore.FieldValue.serverTimestamp();
  const safeNum = (value, fallback, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : fallback));
  const escape = value => core().escapeHTML(value);
  const clone = value => JSON.parse(JSON.stringify(value || {}));
  const niceTime = value => {
    const n = Math.max(0, Number(value) || 0);
    const min = Math.floor(n / 60);
    return `${String(min).padStart(2, '0')}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
  };
  const secondsTime = value => `${niceTime(value)}.${Math.floor((Number(value) % 1) * 10)}`;
  function setNotice(message, type = 'info') {
    const node = document.getElementById('timeline-notice');
    if (!node) return;
    node.textContent = message; node.dataset.type = type; node.hidden = !message;
  }
  function sortedClips() { return [...clips].sort((a, b) => (Number(a.startSeconds) || 0) - (Number(b.startSeconds) || 0)); }
  function nextClipStart(trackId) {
    const end = clips.filter(c => (c.trackId || 'video1') === trackId).reduce((m, c) => Math.max(m, (Number(c.startSeconds) || 0) + (Number(c.durationSeconds) || 0)), 0);
    return Math.ceil(end * 10) / 10;
  }
  function ensureTrackOptions() {
    const select = document.getElementById('clip-track');
    if (select) select.innerHTML = TRACKS.map(t => `<option value="${t.id}">${t.label}</option>`).join('');
  }
  function renderRuler(width) {
    const ruler = document.getElementById('timeline-ruler');
    if (!ruler) return;
    const interval = viewZoom >= 1.8 ? 1 : viewZoom >= 1.15 ? 2 : 5;
    const ticks = [];
    for (let sec = 0; sec <= viewMaxSeconds; sec += interval) ticks.push(`<span class="ruler-tick" style="left:${sec * PX_PER_SECOND * viewZoom}px"><i></i>${niceTime(sec)}</span>`);
    ruler.style.width = `${width}px`; ruler.innerHTML = ticks.join('');
  }
  function renderTracks(width) {
    const root = document.getElementById('timeline-tracks');
    if (!root) return;
    root.innerHTML = TRACKS.map(track => {
      const cards = sortedClips().filter(c => (c.trackId || 'video1') === track.id).map(clip => {
        const start = Math.max(0, Number(clip.startSeconds) || 0);
        const duration = Math.max(.1, Number(clip.durationSeconds) || 5);
        const left = start * PX_PER_SECOND * viewZoom;
        const cardWidth = Math.max(70, duration * PX_PER_SECOND * viewZoom);
        const selected = clip.id === selectedClipId;
        const icon = clip.type === 'audio' ? 'audio-lines' : clip.type === 'image' ? 'image' : clip.type === 'text' ? 'type' : 'film';
        return `<button type="button" draggable="true" class="timeline-clip ${escape(clip.type || 'video')} ${selected ? 'selected' : ''}" data-select-clip="${escape(clip.id)}" style="left:${left}px;width:${cardWidth}px" title="${escape(clip.name || 'Klip')}">
          <i data-lucide="${icon}"></i><span>${escape(clip.name || 'Klip')}</span><small>${secondsTime(start)} · ${Number(duration).toFixed(1)}s</small>
        </button>`;
      }).join('');
      return `<div class="timeline-track-row" data-track-row="${track.id}"><div class="timeline-track-label"><strong>${track.label}</strong><small>${track.kind === 'video' ? 'Visual layer' : track.kind === 'text' ? 'Title layer' : 'Audio layer'}</small></div><div class="timeline-lane" data-track-drop="${track.id}" style="width:${width}px">${cards}</div></div>`;
    }).join('');
    root.style.width = `${width}px`;
    window.lucide?.createIcons?.();
  }
  function renderPlayhead() {
    const stage = document.getElementById('timeline-stage');
    const label = document.getElementById('playhead-time');
    const range = document.getElementById('playhead-range');
    if (stage) stage.style.setProperty('--playhead-x', `${playheadSeconds * PX_PER_SECOND * viewZoom}px`);
    if (label) label.textContent = secondsTime(playheadSeconds);
    if (range) { range.max = String(Math.max(60, viewMaxSeconds)); range.value = String(Math.min(playheadSeconds, Number(range.max))); }
    const playButton = document.getElementById('transport-play');
    if (playButton && playButton.dataset.playing !== String(playing)) { playButton.dataset.playing = String(playing); playButton.innerHTML = `<i data-lucide="${playing ? 'pause' : 'play'}"></i>`; playButton.title = playing ? 'Jeda' : 'Putar'; window.lucide?.createIcons?.(); }
  }
  function renderButtons() {
    const has = !!selectedClip;
    ['split-clip-button', 'duplicate-clip-button'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = !has; });
    const undo = document.getElementById('undo-clip-button'); if (undo) undo.disabled = !history.length || saving;
    const redo = document.getElementById('redo-clip-button'); if (redo) redo.disabled = !redoStack.length || saving;
  }
  function renderTimeline() {
    const maxEnd = clips.reduce((m, c) => Math.max(m, (Number(c.startSeconds) || 0) + (Number(c.durationSeconds) || 5)), 0);
    viewMaxSeconds = Math.max(60, Math.ceil((maxEnd + 5) / 10) * 10);
    const width = Math.max(1080, viewMaxSeconds * PX_PER_SECOND * viewZoom);
    document.getElementById('timeline-stage')?.style.setProperty('--ruler-step', `${5 * PX_PER_SECOND * viewZoom}px`);
    renderRuler(width); renderTracks(width); renderPlayhead(); renderButtons();
    const count = document.getElementById('timeline-clip-count');
    if (count) count.textContent = `${clips.length} klip · ${TRACKS.length} track`;
    if (window.BKStudioEngine) window.BKStudioEngine.setState(clips, playheadSeconds, playing);
  }
  function setField(id, value) { const el = document.getElementById(id); if (el) el.value = value ?? ''; }
  function renderInspector() {
    const empty = document.getElementById('inspector-empty');
    const form = document.getElementById('clip-inspector-form');
    const textFields = document.getElementById('text-clip-fields');
    if (!selectedClip) { if (empty) empty.hidden = false; if (form) form.hidden = true; if (textFields) textFields.hidden = true; renderButtons(); return; }
    if (empty) empty.hidden = true; if (form) form.hidden = false;
    setField('clip-name', selectedClip.name || ''); setField('clip-track', selectedClip.trackId || 'video1');
    setField('clip-start', Number(selectedClip.startSeconds) || 0); setField('clip-duration', Number(selectedClip.durationSeconds) || 5);
    setField('clip-source-in', Number(selectedClip.sourceStartSeconds) || 0); setField('clip-speed', Number(selectedClip.speed) || 1);
    setField('clip-scale', Number(selectedClip.scale) || 1); setField('clip-position-x', Number(selectedClip.positionX) || 0); setField('clip-position-y', Number(selectedClip.positionY) || 0);
    setField('clip-rotation', Number(selectedClip.rotation) || 0); setField('clip-opacity', Number(selectedClip.opacity ?? 1)); setField('clip-volume', Number(selectedClip.volume ?? 1));
    setField('clip-filter', selectedClip.filter || 'none'); setField('clip-transition-in', selectedClip.transitionIn || 'none'); setField('clip-transition-out', selectedClip.transitionOut || 'none');
    setField('clip-text-content', selectedClip.textContent || ''); setField('clip-font-family', selectedClip.fontFamily || 'DM Sans'); setField('clip-font-size', Number(selectedClip.fontSize) || 42);
    setField('clip-text-color', selectedClip.textColor || '#ffffff'); setField('clip-text-bg', selectedClip.textBackground || 'transparent');
    if (textFields) textFields.hidden = selectedClip.type !== 'text';
    const scaleVal = document.getElementById('clip-scale-value'); if (scaleVal) scaleVal.textContent = `${Math.round((Number(selectedClip.scale) || 1) * 100)}%`;
    const opacityVal = document.getElementById('clip-opacity-value'); if (opacityVal) opacityVal.textContent = `${Math.round(Number(selectedClip.opacity ?? 1) * 100)}%`;
    const volumeVal = document.getElementById('clip-volume-value'); if (volumeVal) volumeVal.textContent = `${Math.round(Number(selectedClip.volume ?? 1) * 100)}%`;
    const updated = selectedClip.updatedByName ? `v${selectedClip.version || 1} · ${selectedClip.updatedByName}` : `v${selectedClip.version || 1}`;
    const version = document.getElementById('clip-version'); if (version) version.textContent = updated;
    const save = document.getElementById('save-clip-button'); if (save) save.disabled = false;
    renderButtons();
  }
  function selectClip(id) {
    selectedClipId = id; selectedClip = clips.find(c => c.id === id) || null;
    if (selectedClip) playheadSeconds = Math.max(0, Number(selectedClip.startSeconds) || 0);
    inspectorDirty = false; remoteChanged = false; setNotice(''); renderTimeline(); renderInspector();
    if (selectedClip && window.BKStudioEngine) window.BKStudioEngine.clearPreviewOverride();
    if (selectedClip) window.BKStudioCollaboration?.pulse?.(`Memilih ${selectedClip.name || 'klip'}`).catch(() => {});
    const title = document.getElementById('preview-title'); if (title) title.textContent = selectedClip?.name || 'Belum ada klip dipilih';
  }
  function subscribe() {
    if (unsubscribe) unsubscribe();
    unsubscribe = clipsRef().onSnapshot(snapshot => {
      const next = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      const remote = selectedClipId ? next.find(c => c.id === selectedClipId) : null;
      if (selectedClipId && !remote) { selectedClipId = null; selectedClip = null; inspectorDirty = false; renderInspector(); }
      else if (remote) {
        const oldVersion = Number(selectedClip?.version) || 0; const newVersion = Number(remote.version) || 1;
        if (inspectorDirty && newVersion !== oldVersion && remote.updatedBy !== context.profile.id) {
          remoteChanged = true; setNotice(`Klip diubah ${remote.updatedByName || 'anggota lain'}. Simpanan lokal ditahan untuk mencegah overwrite. Muat ulang klip sebelum melanjutkan.`, 'warning');
        } else if (!inspectorDirty) selectedClip = remote;
      }
      clips = next; renderTimeline(); if (!inspectorDirty) renderInspector();
    }, error => { console.error('Studio timeline listener:', error); setNotice(`Timeline gagal dimuat: ${error.code || error.message}. Periksa Firestore Rules.`, 'error'); });
  }
  function defaultClipData(asset, trackId, type, start, duration) {
    return {
      assetId: asset?.assetSource === 'studio' ? asset.id : (asset?.fileId || ''),
      assetDocId: asset?.assetSource === 'studio' ? asset.id : '',
      privateAsset: asset?.assetSource === 'studio',
      name: asset?.name || asset?.label || (type === 'text' ? 'Title' : 'Klip baru'),
      link: asset?.link || asset?.viewLink || '',
      fileId: asset?.fileId || core().driveFileIdFromLink(asset?.link || asset?.viewLink || ''),
      mimeType: asset?.mimeType || '', type, trackId, startSeconds: start, durationSeconds: duration,
      sourceStartSeconds: 0, speed: 1, scale: 1, positionX: 0, positionY: 0, rotation: 0, opacity: 1,
      volume: 1, filter: 'none', transitionIn: 'none', transitionOut: 'none',
      version: 1, createdBy: context.profile.id, createdByName: context.profile.name,
      updatedBy: context.profile.id, updatedByName: context.profile.name,
      createdAt: nowStamp(), updatedAt: nowStamp()
    };
  }
  async function addClip(payload, label = 'Klip') {
    try {
      const ref = await clipsRef().add(payload);
      const clean = { ...payload, createdAt: null, updatedAt: null };
      pushHistory({ id: ref.id, before: null, after: clean, currentVersion: 1, currentState: 'after' });
      selectedClipId = ref.id; playheadSeconds = Math.max(0, Number(payload.startSeconds) || 0);
      window.BKStudioEngine?.clearPreviewOverride?.();
      setNotice(`${label} ditambahkan ke timeline bersama.`, 'success');
      return ref.id;
    } catch (error) { console.error('Add clip:', error); setNotice(`Gagal menambahkan ${label.toLowerCase()}: ${error.message}`, 'error'); return null; }
  }
  async function addAssetToTimeline(asset) {
    const type = asset.type || window.BKStudioAssets.mediaType(asset);
    if (!['video', 'image', 'audio'].includes(type)) { setNotice('Jenis file ini tidak dapat ditempatkan pada timeline.', 'warning'); return; }
    const trackId = type === 'audio' ? 'audio1' : type === 'image' ? 'overlay1' : 'video1';
    const duration = type === 'image' ? 5 : type === 'audio' ? 12 : 10;
    const payload = defaultClipData(asset, trackId, type, nextClipStart(trackId), duration);
    const id = await addClip(payload, asset.name || 'Aset');
    if (id) { const clip = { ...payload, id }; window.BKStudioEngine?.clearPreviewOverride?.(); }
  }
  async function addTextClip(preset = false) {
    const text = window.prompt(preset ? 'Teks lower third:' : 'Teks yang ingin ditambahkan:', preset ? 'Nama Kegiatan · Batu Kunci' : 'Judul baru');
    if (text === null) return;
    const content = text.trim(); if (!content) return setNotice('Teks tidak boleh kosong.', 'warning');
    const payload = defaultClipData(null, 'text1', 'text', nextClipStart('text1'), 4);
    Object.assign(payload, { name: content.slice(0, 80), textContent: content, fontFamily: 'DM Sans', fontSize: 42, textColor: '#ffffff', textBackground: 'transparent', textAlign: 'center', textShadow: true });
    await addClip(payload, 'Layer teks');
  }
  function previewAsset(asset) { window.BKStudioEngine?.previewAsset?.({ ...asset, type: asset.type || window.BKStudioAssets.mediaType(asset) }); const title = document.getElementById('preview-title'); if (title) title.textContent = asset.name || asset.label || 'Preview aset'; }
  function pushHistory(entry) { history.push(entry); if (history.length > 60) history.shift(); redoStack = []; renderButtons(); }
  function markDirty() { inspectorDirty = true; }
  function readInspector() {
    return {
      name: document.getElementById('clip-name').value.trim(), trackId: document.getElementById('clip-track').value,
      startSeconds: safeNum(document.getElementById('clip-start').value, 0, 0, 86400), durationSeconds: safeNum(document.getElementById('clip-duration').value, 5, .1, 3600),
      sourceStartSeconds: safeNum(document.getElementById('clip-source-in').value, 0, 0, 86400), speed: safeNum(document.getElementById('clip-speed').value, 1, .25, 2),
      scale: safeNum(document.getElementById('clip-scale').value, 1, .1, 3), positionX: safeNum(document.getElementById('clip-position-x').value, 0, -100, 100), positionY: safeNum(document.getElementById('clip-position-y').value, 0, -100, 100),
      rotation: safeNum(document.getElementById('clip-rotation').value, 0, -180, 180), opacity: safeNum(document.getElementById('clip-opacity').value, 1, 0, 1), volume: safeNum(document.getElementById('clip-volume').value, 1, 0, 1),
      filter: FILTER_NAMES.includes(document.getElementById('clip-filter').value) ? document.getElementById('clip-filter').value : 'none',
      transitionIn: document.getElementById('clip-transition-in').value === 'fade' ? 'fade' : 'none',
      transitionOut: document.getElementById('clip-transition-out').value === 'fade' ? 'fade' : 'none',
      textContent: document.getElementById('clip-text-content').value.slice(0, 500),
      fontFamily: document.getElementById('clip-font-family').value,
      fontSize: safeNum(document.getElementById('clip-font-size').value, 42, 8, 160),
      textColor: /^#[0-9a-f]{6}$/i.test(document.getElementById('clip-text-color').value) ? document.getElementById('clip-text-color').value : '#ffffff',
      textBackground: ['transparent', 'rgba(0,0,0,.55)', 'rgba(255,255,255,.22)'].includes(document.getElementById('clip-text-bg').value) ? document.getElementById('clip-text-bg').value : 'transparent'
    };
  }
  async function savePatch(id, patch, { historyRecord = true, expectedVersion = null } = {}) {
    const ref = clipsRef().doc(id); let beforeData = null, afterData = null, nextVersion = 0;
    await core().db.runTransaction(async tx => {
      const snap = await tx.get(ref); if (!snap.exists) throw new Error('Klip sudah dihapus oleh anggota lain.');
      const current = snap.data() || {}; const version = Number(current.version) || 1;
      if (expectedVersion !== null && version !== expectedVersion) { const err = new Error(`Konflik edit: klip sudah diperbarui oleh ${current.updatedByName || 'anggota lain'}. Pilih ulang klip sebelum menyimpan.`); err.code = 'BK_CONFLICT'; throw err; }
      beforeData = clone(current);
      const changes = { ...patch, version: version + 1, updatedBy: context.profile.id, updatedByName: context.profile.name, updatedAt: nowStamp() };
      tx.update(ref, changes); nextVersion = version + 1; afterData = { ...current, ...patch, version: nextVersion, updatedBy: context.profile.id, updatedByName: context.profile.name };
    });
    if (historyRecord) pushHistory({ id, before: beforeData, after: afterData, currentVersion: nextVersion, currentState: 'after' });
    return afterData;
  }
  async function saveSelectedClip() {
    if (!selectedClip || saving) return;
    if (remoteChanged) return setNotice('Klip berubah dari perangkat lain. Klik ulang klip untuk memuat versi terbaru sebelum menyimpan.', 'warning');
    const patch = readInspector();
    if (!patch.name) return setNotice('Nama klip tidak boleh kosong.', 'warning');
    if (!TRACKS.some(t => t.id === patch.trackId)) return setNotice('Track tidak valid.', 'warning');
    if (selectedClip.type !== 'text') delete patch.textContent;
    saving = true; const button = document.getElementById('save-clip-button'); if (button) { button.disabled = true; button.textContent = 'Menyimpan…'; }
    try {
      const updated = await savePatch(selectedClip.id, patch, { expectedVersion: Number(selectedClip.version) || 1 });
      selectedClip = { ...selectedClip, ...updated }; inspectorDirty = false; remoteChanged = false;
      setNotice('Properti klip tersimpan dan disinkronkan ke anggota lain.', 'success'); renderInspector(); renderTimeline();
    } catch (error) { console.error('Save clip:', error); setNotice(error.message || 'Gagal menyimpan klip.', error.code === 'BK_CONFLICT' ? 'warning' : 'error'); }
    finally { saving = false; if (button) { button.disabled = false; button.textContent = 'Simpan perubahan'; } renderButtons(); }
  }
  async function deleteSelectedClip() {
    if (!selectedClip || saving) return;
    if (!window.confirm(`Hapus klip “${selectedClip.name || 'Klip'}” dari timeline bersama?`)) return;
    saving = true;
    try {
      const ref = clipsRef().doc(selectedClip.id); let before = null, version = 0;
      await core().db.runTransaction(async tx => {
        const snap = await tx.get(ref); if (!snap.exists) return;
        const current = snap.data() || {}; version = Number(current.version) || 1;
        if (version !== (Number(selectedClip.version) || 1)) throw new Error('Klip sudah diubah anggota lain. Pilih ulang sebelum menghapus.');
        before = clone(current); tx.delete(ref);
      });
      if (before) pushHistory({ id: selectedClip.id, before, after: null, currentVersion: 0, currentState: 'before' });
      selectedClipId = null; selectedClip = null; inspectorDirty = false; renderInspector(); renderTimeline(); setNotice('Klip dihapus dari timeline bersama.', 'success');
    } catch (error) { setNotice(error.message || 'Gagal menghapus klip.', 'warning'); }
    finally { saving = false; renderButtons(); }
  }
  async function duplicateSelectedClip() {
    if (!selectedClip) return;
    const data = clone(selectedClip); delete data.id; delete data.createdAt; delete data.updatedAt;
    data.name = `${data.name || 'Klip'} (copy)`; data.startSeconds = Math.round(((Number(data.startSeconds) || 0) + (Number(data.durationSeconds) || 5) + .2) * 10) / 10;
    data.version = 1; data.createdBy = context.profile.id; data.createdByName = context.profile.name; data.updatedBy = context.profile.id; data.updatedByName = context.profile.name; data.createdAt = nowStamp(); data.updatedAt = nowStamp();
    const id = await addClip(data, 'Duplikat klip'); if (id) selectClip(id);
  }
  async function splitSelectedClip() {
    if (!selectedClip || saving) return;
    const start = Number(selectedClip.startSeconds) || 0, duration = Number(selectedClip.durationSeconds) || 0;
    const cut = playheadSeconds - start;
    if (cut < .1 || cut > duration - .1) return setNotice('Geser playhead ke tengah klip terlebih dahulu untuk melakukan split.', 'warning');
    const ref = clipsRef().doc(selectedClip.id); const secondRef = clipsRef().doc(); saving = true;
    try {
      let before = null, after = null, newPayload = null, nextVersion = 0;
      await core().db.runTransaction(async tx => {
        const snap = await tx.get(ref); if (!snap.exists) throw new Error('Klip sudah dihapus.');
        const current = snap.data() || {}; const version = Number(current.version) || 1;
        if (version !== (Number(selectedClip.version) || 1)) throw new Error(`Klip sudah diperbarui oleh ${current.updatedByName || 'anggota lain'}. Muat ulang dahulu.`);
        before = clone(current); const remaining = duration - cut;
        const patch = { durationSeconds: Math.round(cut * 1000) / 1000, version: version + 1, updatedBy: context.profile.id, updatedByName: context.profile.name, updatedAt: nowStamp() };
        tx.update(ref, patch); nextVersion = version + 1; after = { ...current, ...patch };
        newPayload = { ...current, startSeconds: Math.round((start + cut) * 1000) / 1000, durationSeconds: Math.round(remaining * 1000) / 1000,
          sourceStartSeconds: (Number(current.sourceStartSeconds) || 0) + cut * (Number(current.speed) || 1), name: `${current.name || 'Klip'} · split`, version: 1,
          createdBy: context.profile.id, createdByName: context.profile.name, updatedBy: context.profile.id, updatedByName: context.profile.name, createdAt: nowStamp(), updatedAt: nowStamp() };
        tx.set(secondRef, newPayload);
      });
      pushHistory({ id: selectedClip.id, before, after, currentVersion: nextVersion, currentState: 'after' });
      pushHistory({ id: secondRef.id, before: null, after: newPayload, currentVersion: 1, currentState: 'after' });
      selectedClipId = secondRef.id; setNotice('Klip berhasil di-split pada posisi playhead. Perubahan tersinkron ke anggota lain.', 'success');
    } catch (error) { setNotice(error.message || 'Split gagal.', 'warning'); }
    finally { saving = false; renderButtons(); }
  }
  async function applyHistory(entry, direction) {
    const target = direction === 'undo' ? entry.before : entry.after;
    const ref = clipsRef().doc(entry.id);
    await core().db.runTransaction(async tx => {
      const snap = await tx.get(ref); const exists = snap.exists;
      if (entry.currentState === 'after' && direction === 'undo' && !exists) throw new Error('Riwayat tidak dapat diterapkan karena klip sudah dihapus dari perangkat lain.');
      if (entry.currentState === 'before' && direction === 'redo' && exists) throw new Error('Riwayat tidak dapat diterapkan karena ID klip sudah digunakan.');
      if (exists && (Number(snap.data()?.version) || 1) !== entry.currentVersion) throw new Error('Perubahan sudah disentuh anggota lain. Undo/redo dibatalkan demi keamanan data.');
      if (!target) { if (exists) tx.delete(ref); entry.currentVersion = 0; }
      else {
        const nextVersion = exists ? (Number(snap.data()?.version) || 1) + 1 : 1;
        const payload = { ...target, version: nextVersion, updatedBy: context.profile.id, updatedByName: context.profile.name, updatedAt: nowStamp() };
        delete payload.id; tx.set(ref, payload); entry.currentVersion = nextVersion;
      }
    });
    entry.currentState = direction === 'undo' ? 'before' : 'after';
  }
  async function undoRedo(direction) {
    const from = direction === 'undo' ? history : redoStack; const to = direction === 'undo' ? redoStack : history;
    if (!from.length || saving) return;
    const entry = from[from.length - 1]; saving = true; renderButtons();
    try { await applyHistory(entry, direction); from.pop(); to.push(entry); selectedClipId = entry.id; setNotice(direction === 'undo' ? 'Perubahan terakhir dibatalkan dan disinkronkan.' : 'Perubahan dipulihkan dan disinkronkan.', 'success'); }
    catch (error) { setNotice(error.message || 'Riwayat tidak dapat diterapkan.', 'warning'); }
    finally { saving = false; renderButtons(); }
  }
  async function moveClip(id, trackId, startSeconds) {
    const clip = clips.find(c => c.id === id); if (!clip || !TRACKS.some(t => t.id === trackId)) return;
    const patch = { trackId, startSeconds: Math.round(Math.max(0, startSeconds) * 10) / 10 };
    try { const updated = await savePatch(id, patch, { expectedVersion: Number(clip.version) || 1 }); if (selectedClipId === id) { selectedClip = { ...clip, ...updated }; inspectorDirty = false; renderInspector(); } setNotice('Posisi klip diperbarui untuk semua anggota.', 'success'); }
    catch (error) { setNotice(error.message || 'Klip gagal dipindahkan.', 'warning'); }
  }
  function setPlayhead(value) {
    playheadSeconds = safeNum(value, 0, 0, Math.max(86400, viewMaxSeconds));
    renderPlayhead(); window.BKStudioEngine?.setState?.(clips, playheadSeconds, playing);
  }
  function tick(timestamp) {
    if (!playing) return;
    if (!lastFrameAt) lastFrameAt = timestamp;
    const delta = Math.min(.1, (timestamp - lastFrameAt) / 1000); lastFrameAt = timestamp;
    playheadSeconds += Math.max(0, delta);
    if (playheadSeconds >= viewMaxSeconds || (clips.length && playheadSeconds >= clips.reduce((m, c) => Math.max(m, (Number(c.startSeconds) || 0) + (Number(c.durationSeconds) || 0)), 0))) { pause(); return; }
    renderPlayhead(); window.BKStudioEngine?.setState?.(clips, playheadSeconds, true); rafId = requestAnimationFrame(tick);
  }
  function play() { if (playing) return; window.BKStudioEngine?.clearPreviewOverride?.(); const end = clips.reduce((m, c) => Math.max(m, (Number(c.startSeconds) || 0) + (Number(c.durationSeconds) || 0)), 0); if (playheadSeconds >= viewMaxSeconds || (clips.length && playheadSeconds >= end - .05)) setPlayhead(0); playing = true; lastFrameAt = 0; window.BKStudioEngine?.setState?.(clips, playheadSeconds, true); renderPlayhead(); rafId = requestAnimationFrame(tick); }
  function pause() { playing = false; if (rafId) cancelAnimationFrame(rafId); rafId = 0; window.BKStudioEngine?.setState?.(clips, playheadSeconds, false); renderPlayhead(); }
  function setZoom(value) { viewZoom = safeNum(value, 1, .5, 2.5); renderTimeline(); }
  function init(nextContext) {
    context = nextContext; ensureTrackOptions(); window.BKStudioEngine?.init?.(context); subscribe();
    const root = document.getElementById('timeline-tracks');
    root.addEventListener('click', event => { const btn = event.target.closest('[data-select-clip]'); if (btn) selectClip(btn.dataset.selectClip); });
    root.addEventListener('dragstart', event => { const btn = event.target.closest('[data-select-clip]'); if (!btn) return; event.dataTransfer.setData('text/plain', btn.dataset.selectClip); event.dataTransfer.effectAllowed = 'move'; });
    root.addEventListener('dragover', event => { if (event.target.closest('[data-track-drop]')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } });
    root.addEventListener('drop', event => {
      const lane = event.target.closest('[data-track-drop]'); if (!lane) return; event.preventDefault();
      const id = event.dataTransfer.getData('text/plain'); const rect = lane.getBoundingClientRect();
      const x = event.clientX - rect.left + lane.scrollLeft; moveClip(id, lane.dataset.trackDrop, Math.max(0, x / (PX_PER_SECOND * viewZoom)));
    });
    ['clip-name','clip-track','clip-start','clip-duration','clip-source-in','clip-speed','clip-scale','clip-position-x','clip-position-y','clip-rotation','clip-opacity','clip-volume','clip-filter','clip-transition-in','clip-transition-out','clip-text-content','clip-font-family','clip-font-size','clip-text-color','clip-text-bg'].forEach(id => {
      const node = document.getElementById(id); node?.addEventListener('input', () => { markDirty(); updateRangeLabels(); }); node?.addEventListener('change', () => { markDirty(); updateRangeLabels(); });
    });
    document.getElementById('save-clip-button').addEventListener('click', saveSelectedClip);
    document.getElementById('delete-clip-button').addEventListener('click', deleteSelectedClip);
    document.getElementById('split-clip-button').addEventListener('click', splitSelectedClip);
    document.getElementById('duplicate-clip-button').addEventListener('click', duplicateSelectedClip);
    document.getElementById('undo-clip-button').addEventListener('click', () => undoRedo('undo'));
    document.getElementById('redo-clip-button').addEventListener('click', () => undoRedo('redo'));
    document.getElementById('add-text-clip').addEventListener('click', () => addTextClip(false));
    document.getElementById('add-track-note').addEventListener('click', () => addTextClip(true));
    document.getElementById('playhead-range').addEventListener('input', e => { pause(); setPlayhead(e.target.value); });
    document.getElementById('timeline-zoom').addEventListener('input', e => setZoom(e.target.value));
    document.getElementById('transport-play').addEventListener('click', () => playing ? pause() : play());
    document.getElementById('transport-start').addEventListener('click', () => { pause(); setPlayhead(0); });
    document.getElementById('transport-stop').addEventListener('click', () => pause());
    document.getElementById('timeline-ruler').addEventListener('click', e => { const rect = e.currentTarget.getBoundingClientRect(); pause(); setPlayhead((e.clientX - rect.left) / (PX_PER_SECOND * viewZoom)); });
    document.addEventListener('keydown', e => {
      const tag = document.activeElement?.tagName?.toLowerCase(); if (['input','textarea','select'].includes(tag) || e.altKey) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoRedo(e.shiftKey ? 'redo' : 'undo'); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); undoRedo('redo'); return; }
      if (e.ctrlKey || e.metaKey) return;
      if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClip && !saving) { e.preventDefault(); deleteSelectedClip(); }
    });
    renderTimeline();
  }
  function updateRangeLabels() {
    const scale = document.getElementById('clip-scale-value'); if (scale) scale.textContent = `${Math.round(Number(document.getElementById('clip-scale').value || 1) * 100)}%`;
    const opacity = document.getElementById('clip-opacity-value'); if (opacity) opacity.textContent = `${Math.round(Number(document.getElementById('clip-opacity').value || 0) * 100)}%`;
    const volume = document.getElementById('clip-volume-value'); if (volume) volume.textContent = `${Math.round(Number(document.getElementById('clip-volume').value || 0) * 100)}%`;
  }
  function destroy() { pause(); if (unsubscribe) unsubscribe(); unsubscribe = null; }
  window.BKStudioTimeline = { init, destroy, addAssetToTimeline, previewAsset, setPlayhead, getClips: () => [...clips] };
})();
