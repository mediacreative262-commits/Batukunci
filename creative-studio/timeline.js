/* Shared multi-track timeline. Playhead and zoom are intentionally local-only. */
(() => {
  'use strict';
  const core = () => window.BKStudioCore;
  const TRACKS = [
    { id: 'video1', label: 'VIDEO 01', kind: 'video' },
    { id: 'video2', label: 'VIDEO 02', kind: 'video' },
    { id: 'audio1', label: 'AUDIO 01', kind: 'audio' },
    { id: 'audio2', label: 'AUDIO 02', kind: 'audio' }
  ];
  const PX_PER_SECOND = 18;
  let context = null;
  let clips = [];
  let unsubscribe = null;
  let selectedClipId = null;
  let selectedClip = null;
  let inspectorDirty = false;
  let remoteChanged = false;
  let playheadSeconds = 0;
  let viewZoom = 1;
  let viewMaxSeconds = 60;
  let saving = false;

  function setNotice(message, type = 'info') {
    const node = document.getElementById('timeline-notice');
    if (!node) return;
    node.textContent = message;
    node.dataset.type = type;
    node.hidden = !message;
  }

  function niceTime(value) {
    const seconds = Math.max(0, Math.floor(Number(value) || 0));
    const minutes = Math.floor(seconds / 60);
    return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function sortedClips() {
    return [...clips].sort((a, b) => (Number(a.startSeconds) || 0) - (Number(b.startSeconds) || 0));
  }

  function ensureTrackOptions() {
    const select = document.getElementById('clip-track');
    if (select) select.innerHTML = TRACKS.map(track => `<option value="${track.id}">${track.label}</option>`).join('');
  }

  function renderRuler(width) {
    const ruler = document.getElementById('timeline-ruler');
    if (!ruler) return;
    const ticks = [];
    const interval = viewZoom >= 1.5 ? 2 : 5;
    for (let seconds = 0; seconds <= viewMaxSeconds; seconds += interval) {
      ticks.push(`<span class="ruler-tick" style="left:${seconds * PX_PER_SECOND * viewZoom}px"><i></i>${niceTime(seconds)}</span>`);
    }
    ruler.style.width = `${width}px`;
    ruler.innerHTML = ticks.join('');
  }

  function renderTracks(width) {
    const root = document.getElementById('timeline-tracks');
    if (!root) return;
    root.innerHTML = TRACKS.map(track => {
      const trackClips = sortedClips().filter(clip => (clip.trackId || 'video1') === track.id);
      const cards = trackClips.map(clip => {
        const start = Math.max(0, Number(clip.startSeconds) || 0);
        const duration = Math.max(0.5, Number(clip.durationSeconds) || 5);
        const left = start * PX_PER_SECOND * viewZoom;
        const cardWidth = Math.max(72, duration * PX_PER_SECOND * viewZoom);
        const selected = clip.id === selectedClipId;
        const icon = clip.type === 'audio' ? 'audio-lines' : clip.type === 'image' ? 'image' : 'film';
        return `<button type="button" class="timeline-clip ${clip.type || 'video'} ${selected ? 'selected' : ''}" data-select-clip="${core().escapeHTML(clip.id)}" style="left:${left}px;width:${cardWidth}px" title="${core().escapeHTML(clip.name || 'Klip')}">
          <i data-lucide="${icon}"></i><span>${core().escapeHTML(clip.name || 'Klip')}</span><small>${niceTime(start)} · ${Math.round(duration)}s</small>
        </button>`;
      }).join('');
      return `<div class="timeline-track-row" data-track-row="${track.id}">
        <div class="timeline-track-label"><strong>${track.label}</strong><small>${track.kind === 'video' ? 'Visual layer' : 'Audio layer'}</small></div>
        <div class="timeline-lane" data-track-drop="${track.id}" style="width:${width}px">${cards}</div>
      </div>`;
    }).join('');
    root.style.width = `${width}px`;
    window.lucide?.createIcons?.();
  }

  function renderPlayhead() {
    const stage = document.getElementById('timeline-stage');
    const label = document.getElementById('playhead-time');
    const range = document.getElementById('playhead-range');
    const x = playheadSeconds * PX_PER_SECOND * viewZoom;
    if (stage) stage.style.setProperty('--playhead-x', `${x}px`);
    if (label) label.textContent = niceTime(playheadSeconds);
    if (range) {
      range.max = String(Math.max(60, viewMaxSeconds));
      range.value = String(Math.min(playheadSeconds, Number(range.max)));
    }
  }

  function renderTimeline() {
    const maxClipEnd = clips.reduce((maximum, clip) => Math.max(maximum, (Number(clip.startSeconds) || 0) + (Number(clip.durationSeconds) || 5)), 0);
    viewMaxSeconds = Math.max(60, Math.ceil((maxClipEnd + 5) / 10) * 10);
    const width = Math.max(1080, viewMaxSeconds * PX_PER_SECOND * viewZoom);
    document.getElementById('timeline-stage')?.style.setProperty('--ruler-step', `${5 * PX_PER_SECOND * viewZoom}px`);
    renderRuler(width);
    renderTracks(width);
    renderPlayhead();
    const count = document.getElementById('timeline-clip-count');
    if (count) count.textContent = `${clips.length} klip · ${TRACKS.length} track`;
    const latest = [...clips].sort((a, b) => {
      const at = a.updatedAt?.toMillis?.() || 0;
      const bt = b.updatedAt?.toMillis?.() || 0;
      return bt - at;
    })[0];
    const collab = document.getElementById('collaboration-status');
    if (collab) collab.textContent = latest?.updatedByName ? `Terakhir diubah ${latest.updatedByName}` : 'Timeline bersama siap';
  }

  function renderInspector() {
    const empty = document.getElementById('inspector-empty');
    const form = document.getElementById('clip-inspector-form');
    if (!selectedClip) {
      if (empty) empty.hidden = false;
      if (form) form.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    if (form) form.hidden = false;
    document.getElementById('clip-name').value = selectedClip.name || '';
    document.getElementById('clip-track').value = selectedClip.trackId || 'video1';
    document.getElementById('clip-start').value = Number(selectedClip.startSeconds) || 0;
    document.getElementById('clip-duration').value = Number(selectedClip.durationSeconds) || 5;
    const updated = selectedClip.updatedByName ? `Versi ${selectedClip.version || 1} · terakhir oleh ${selectedClip.updatedByName}` : `Versi ${selectedClip.version || 1}`;
    document.getElementById('clip-version').textContent = updated;
    const save = document.getElementById('save-clip-button');
    if (save) save.disabled = false;
  }

  function selectClip(clipId) {
    selectedClipId = clipId;
    selectedClip = clips.find(clip => clip.id === clipId) || null;
    inspectorDirty = false;
    remoteChanged = false;
    setNotice('');
    renderTimeline();
    renderInspector();
    if (selectedClip) previewAsset(selectedClip);
  }

  function subscribe() {
    if (unsubscribe) unsubscribe();
    unsubscribe = core().db.collection('projects').doc(context.projectId).collection('studioClips')
      .onSnapshot(snapshot => {
        const next = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        const remoteSelection = selectedClipId ? next.find(item => item.id === selectedClipId) : null;
        if (selectedClipId && !remoteSelection) {
          selectedClipId = null;
          selectedClip = null;
          inspectorDirty = false;
        } else if (remoteSelection) {
          const oldVersion = Number(selectedClip?.version) || 0;
          const newVersion = Number(remoteSelection.version) || 0;
          if (inspectorDirty && newVersion !== oldVersion && remoteSelection.updatedBy !== context.profile.id) {
            remoteChanged = true;
            setNotice(`Klip ini baru saja diubah oleh ${remoteSelection.updatedByName || 'anggota lain'}. Simpananmu akan ditolak bila versinya sudah berbeda.`, 'warning');
          } else if (inspectorDirty && newVersion !== oldVersion && remoteSelection.updatedBy === context.profile.id) {
            selectedClip = remoteSelection;
            inspectorDirty = false;
          } else if (!inspectorDirty) {
            selectedClip = remoteSelection;
          }
        }
        clips = next;
        renderTimeline();
        if (!selectedClip) renderInspector();
        else if (!inspectorDirty) renderInspector();
      }, error => {
        console.error('Creative Studio timeline listener:', error);
        setNotice(`Timeline gagal dimuat: ${error.code || error.message}. Periksa Firestore Rules.`, 'error');
      });
  }

  async function addAssetToTimeline(asset) {
    if (!['video', 'image', 'audio'].includes(asset.type || window.BKStudioAssets.mediaType(asset))) {
      setNotice('Jenis file ini tidak dapat ditempatkan pada timeline.', 'warning');
      return;
    }
    const type = asset.type || window.BKStudioAssets.mediaType(asset);
    const trackId = type === 'audio' ? 'audio1' : 'video1';
    const end = clips.filter(clip => clip.trackId === trackId).reduce((maximum, clip) => Math.max(maximum, (Number(clip.startSeconds) || 0) + (Number(clip.durationSeconds) || 5)), 0);
    const duration = type === 'image' ? 5 : type === 'audio' ? 12 : 10;
    try {
      const ref = await core().db.collection('projects').doc(context.projectId).collection('studioClips').add({
        assetId: asset.assetSource === 'studio' ? asset.id : (asset.fileId || ''),
        name: asset.name || asset.label || 'Klip baru',
        link: asset.link || asset.viewLink || '',
        fileId: asset.fileId || core().driveFileIdFromLink(asset.link || asset.viewLink || ''),
        mimeType: asset.mimeType || '',
        type,
        trackId,
        startSeconds: Math.ceil(end * 10) / 10,
        durationSeconds: duration,
        version: 1,
        createdBy: context.profile.id,
        createdByName: context.profile.name,
        updatedBy: context.profile.id,
        updatedByName: context.profile.name,
        createdAt: core().firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: core().firebase.firestore.FieldValue.serverTimestamp()
      });
      setNotice(`${asset.name || asset.label || 'Aset'} ditambahkan ke timeline.`, 'success');
      selectedClipId = ref.id;
      previewAsset(asset);
    } catch (error) {
      console.error('Add clip:', error);
      setNotice(`Gagal menambahkan klip: ${error.message}`, 'error');
    }
  }

  function previewAsset(asset) {
    const stage = document.getElementById('preview-content');
    const title = document.getElementById('preview-title');
    if (!stage) return;
    const type = asset.type || window.BKStudioAssets.mediaType(asset);
    const name = asset.name || asset.label || 'Preview aset';
    const link = String(asset.link || asset.viewLink || '');
    const fileId = asset.fileId || core().driveFileIdFromLink(link);
    const safeLink = /^https:\/\//i.test(link) ? core().escapeHTML(link) : '';
    if (title) title.textContent = name;
    if (type === 'image') {
      const source = fileId ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600` : safeLink;
      stage.innerHTML = source ? `<img class="preview-image" src="${core().escapeHTML(source)}" alt="${core().escapeHTML(name)}">` : '<div class="preview-placeholder">Link gambar tidak valid.</div>';
    } else if (type === 'video') {
      const driveEmbed = fileId ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview` : '';
      const isDirect = safeLink && /\.(mp4|m4v|webm|mov|ogv)(?:[?#].*)?$/i.test(link);
      stage.innerHTML = isDirect
        ? `<video class="preview-video" controls playsinline preload="metadata" src="${safeLink}"></video>`
        : driveEmbed ? `<iframe class="preview-frame" src="${driveEmbed}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen title="${core().escapeHTML(name)}"></iframe>` : '<div class="preview-placeholder">Preview video tidak tersedia untuk link ini.</div>';
    } else if (type === 'audio') {
      stage.innerHTML = safeLink ? `<div class="preview-audio"><i data-lucide="audio-lines"></i><strong>${core().escapeHTML(name)}</strong><audio controls preload="metadata" src="${safeLink}"></audio><small>Untuk audio Google Drive, buka file dari Asset Library.</small></div>` : '<div class="preview-placeholder">Preview audio tidak tersedia.</div>';
    } else {
      stage.innerHTML = '<div class="preview-placeholder">Preview untuk jenis file ini belum tersedia.</div>';
    }
    window.lucide?.createIcons?.();
  }

  function markDirty() { inspectorDirty = true; }

  async function saveSelectedClip() {
    if (!selectedClip || saving) return;
    const name = document.getElementById('clip-name').value.trim();
    const trackId = document.getElementById('clip-track').value;
    const startSeconds = Number(document.getElementById('clip-start').value);
    const durationSeconds = Number(document.getElementById('clip-duration').value);
    if (!name) return setNotice('Nama klip tidak boleh kosong.', 'warning');
    if (!Number.isFinite(startSeconds) || startSeconds < 0 || startSeconds > 86400) return setNotice('Posisi timeline harus antara 0 dan 86.400 detik.', 'warning');
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 3600) return setNotice('Durasi klip harus di atas 0 dan maksimal 3.600 detik.', 'warning');
    if (!TRACKS.some(track => track.id === trackId)) return setNotice('Track tidak valid.', 'warning');

    saving = true;
    const button = document.getElementById('save-clip-button');
    if (button) { button.disabled = true; button.textContent = 'Menyimpan…'; }
    const ref = core().db.collection('projects').doc(context.projectId).collection('studioClips').doc(selectedClip.id);
    const expectedVersion = Number(selectedClip.version) || 1;
    try {
      await core().db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists) throw new Error('Klip sudah dihapus oleh anggota lain.');
        const current = snap.data() || {};
        const currentVersion = Number(current.version) || 1;
        if (currentVersion !== expectedVersion) {
          const conflict = new Error(`Konflik edit: klip sudah diperbarui oleh ${current.updatedByName || 'anggota lain'}. Muat ulang pilihan klip sebelum mengedit lagi.`);
          conflict.code = 'BK_CONFLICT';
          throw conflict;
        }
        transaction.update(ref, {
          name, trackId, startSeconds, durationSeconds,
          version: currentVersion + 1,
          updatedBy: context.profile.id,
          updatedByName: context.profile.name,
          updatedAt: core().firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      inspectorDirty = false;
      remoteChanged = false;
      setNotice('Perubahan klip tersimpan dan tersinkron ke anggota lain.', 'success');
    } catch (error) {
      console.error('Save clip:', error);
      setNotice(error.message || 'Gagal menyimpan klip.', error.code === 'BK_CONFLICT' ? 'warning' : 'error');
    } finally {
      saving = false;
      if (button) { button.disabled = false; button.textContent = 'Simpan perubahan'; }
    }
  }

  async function deleteSelectedClip() {
    if (!selectedClip || saving) return;
    if (!window.confirm(`Hapus klip “${selectedClip.name || 'Klip'}” dari timeline bersama?`)) return;
    saving = true;
    const ref = core().db.collection('projects').doc(context.projectId).collection('studioClips').doc(selectedClip.id);
    const expectedVersion = Number(selectedClip.version) || 1;
    try {
      await core().db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists) return;
        const currentVersion = Number(snap.data()?.version) || 1;
        if (currentVersion !== expectedVersion) throw new Error('Klip sudah diubah anggota lain. Pilih ulang klip sebelum menghapus.');
        transaction.delete(ref);
      });
      selectedClipId = null;
      selectedClip = null;
      inspectorDirty = false;
      renderInspector();
      setNotice('Klip dihapus dari timeline bersama.', 'success');
    } catch (error) {
      setNotice(error.message || 'Gagal menghapus klip.', 'warning');
    } finally {
      saving = false;
    }
  }

  function setZoom(value) {
    viewZoom = Math.max(0.5, Math.min(2.5, Number(value) || 1));
    renderTimeline();
  }

  function init(nextContext) {
    context = nextContext;
    ensureTrackOptions();
    subscribe();
    document.getElementById('timeline-tracks').addEventListener('click', event => {
      const clipButton = event.target.closest('[data-select-clip]');
      if (clipButton) selectClip(clipButton.dataset.selectClip);
    });
    ['clip-name', 'clip-track', 'clip-start', 'clip-duration'].forEach(id => {
      const node = document.getElementById(id);
      node.addEventListener('input', markDirty);
      node.addEventListener('change', markDirty);
    });
    document.getElementById('save-clip-button').addEventListener('click', saveSelectedClip);
    document.getElementById('delete-clip-button').addEventListener('click', deleteSelectedClip);
    document.getElementById('playhead-range').addEventListener('input', event => {
      playheadSeconds = Number(event.target.value) || 0;
      renderPlayhead();
    });
    document.getElementById('timeline-zoom').addEventListener('input', event => setZoom(event.target.value));
  }

  function destroy() { if (unsubscribe) unsubscribe(); unsubscribe = null; }
  window.BKStudioTimeline = { init, destroy, addAssetToTimeline, previewAsset };
})();
