/* Local playback/compositing engine. Timeline data is shared; decoding/rendering stays on each device. */
(() => {
  'use strict';
  let stage, mediaLayer, textLayer, audioPreviewCard, audioPreview;
  const mediaNodes = new Map(), audioNodes = new Map(), textNodes = new Map();
  let clips = [], playhead = 0, playing = false, previewOverride = null;
  const trackOrder = ['video1', 'video2', 'video3', 'overlay1'];
  const FILTERS = {
    none: 'none', cinematic: 'contrast(1.13) saturate(.82) brightness(.94)',
    mono: 'grayscale(1)', sepia: 'sepia(.78)', warm: 'sepia(.18) saturate(1.2) hue-rotate(-8deg)',
    cool: 'saturate(.92) hue-rotate(12deg) brightness(1.02)', vivid: 'saturate(1.45) contrast(1.08)'
  };
  const idFromLink = clip => {
    if (clip.fileId) return clip.fileId;
    const link = String(clip.link || clip.viewLink || '');
    const match = link.match(/\/d\/([\w-]{10,})/) || link.match(/[?&]id=([\w-]{10,})/);
    return match ? match[1] : '';
  };
  function mediaUrl(clip) {
    // Use Drive API's webContentLink returned by Apps Script after playback permission
    // is verified. Fall back to the standard Drive download URL for older clip records.
    const explicit = String(clip.mediaUrl || clip.downloadUrl || '');
    if (/^https:\/\//i.test(explicit)) return explicit;
    const link = String(clip.link || clip.viewLink || '');
    if (/^https:\/\//i.test(link) && !/drive\.google\.com\/file\/d\//i.test(link)) return link;
    const id = idFromLink(clip);
    return id ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}` : link;
  }
  function imageUrl(clip) {
    const id = idFromLink(clip);
    return id ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1600` : mediaUrl(clip);
  }
  function isActive(clip, time) {
    const start = Number(clip.startSeconds) || 0;
    return time >= start && time < start + Math.max(.1, Number(clip.durationSeconds) || .1);
  }
  function alphaFor(clip) {
    const duration = Math.max(.1, Number(clip.durationSeconds) || .1);
    const local = playhead - (Number(clip.startSeconds) || 0);
    let alpha = Math.max(0, Math.min(1, Number(clip.opacity ?? 1)));
    const fade = Math.min(.8, duration / 2);
    if (clip.transitionIn === 'fade') alpha *= Math.min(1, local / fade);
    if (clip.transitionOut === 'fade') alpha *= Math.min(1, (duration - local) / fade);
    return alpha;
  }
  function transformNode(node, clip) {
    node.style.transform = `translate(${Number(clip.positionX) || 0}%, ${Number(clip.positionY) || 0}%) scale(${Math.max(.1, Math.min(4, Number(clip.scale) || 1))}) rotate(${Number(clip.rotation) || 0}deg)`;
    node.style.opacity = String(alphaFor(clip));
    node.style.filter = FILTERS[clip.filter || 'none'] || 'none';
    node.style.zIndex = String(trackOrder.indexOf(clip.trackId || 'video1') + 1);
  }
  function ensureStage() {
    const host = document.getElementById('preview-content');
    if (!host) return;
    if (stage && host.contains(stage)) return;
    host.innerHTML = '';
    stage = document.createElement('div'); stage.className = 'editor-preview-stage';
    mediaLayer = document.createElement('div'); mediaLayer.className = 'engine-media-layer';
    textLayer = document.createElement('div'); textLayer.className = 'engine-text-layer';
    audioPreviewCard = document.createElement('div'); audioPreviewCard.className = 'engine-audio-preview'; audioPreviewCard.hidden = true;
    const audioIcon = document.createElement('span'); audioIcon.className = 'engine-audio-icon'; audioIcon.textContent = '♫';
    const audioLabel = document.createElement('strong'); audioLabel.textContent = 'Audio preview';
    audioPreview = document.createElement('audio'); audioPreview.controls = true; audioPreview.preload = 'metadata';
    audioPreview.addEventListener('error', showMediaError);
    audioPreview.addEventListener('loadedmetadata', clearMediaError);
    audioPreviewCard.append(audioIcon, audioLabel, audioPreview);
    const placeholder = document.createElement('div'); placeholder.className = 'engine-preview-placeholder';
    placeholder.innerHTML = '<span class="engine-placeholder-icon">▶</span><strong>Preview canvas</strong><small>Tambahkan footage, gambar, atau teks ke timeline.</small>';
    const error = document.createElement('div'); error.className = 'engine-media-error';
    const errorText = document.createElement('span'); errorText.textContent = 'Media gagal dimuat. Periksa izin Drive atau format file.';
    const openDrive = document.createElement('a'); openDrive.target = '_blank'; openDrive.rel = 'noopener noreferrer'; openDrive.textContent = 'Buka file di Google Drive'; openDrive.hidden = true;
    error.append(errorText, openDrive);
    error.hidden = true;
    stage.append(mediaLayer, textLayer, audioPreviewCard, placeholder, error); host.append(stage);
  }
  function makeMediaNode(clip) {
    const node = clip.type === 'video' ? document.createElement('video') : document.createElement('img');
    node.className = clip.type === 'video' ? 'engine-video' : 'engine-image';
    if (clip.type === 'video') {
      node.playsInline = true; node.setAttribute('playsinline', ''); node.preload = 'metadata'; node.controls = false;
      node.addEventListener('error', showMediaError);
      node.addEventListener('loadedmetadata', clearMediaError, { once: true });
    } else { node.alt = clip.name || 'Layer gambar'; node.loading = 'eager'; node.addEventListener('error', showMediaError); }
    return node;
  }
  function showMediaError(event) {
    const media = event?.currentTarget;
    // Google Drive webContentLink can behave differently from its legacy download URL.
    // Try the fallback once before showing an actionable error.
    if (media?.dataset?.fallbackUrl && media.dataset.fallbackTried !== 'true' && media.src !== media.dataset.fallbackUrl) {
      media.dataset.fallbackTried = 'true';
      media.src = media.dataset.fallbackUrl;
      if (typeof media.load === 'function') media.load();
      return;
    }
    const error = stage?.querySelector('.engine-media-error');
    if (!error) return;
    error.hidden = false;
    const driveLink = error.querySelector('a');
    const source = media?.dataset?.driveUrl || '';
    if (driveLink) { driveLink.href = source; driveLink.hidden = !source; }
    const text = error.querySelector('span');
    if (text) text.textContent = 'Media belum bisa diputar browser. Periksa izin, ukuran, atau codec file; tautan Drive tersedia sebagai alternatif.';
  }
  function clearMediaError() {
    const error = stage?.querySelector('.engine-media-error');
    if (error) error.hidden = true;
  }
  function renderMedia(visuals) {
    const liveIds = new Set(visuals.map(c => c.id));
    mediaNodes.forEach((entry, id) => {
      if (!liveIds.has(id)) { if (entry.node.tagName === 'VIDEO') entry.node.pause(); entry.node.remove(); mediaNodes.delete(id); }
    });
    visuals.forEach(clip => {
      let entry = mediaNodes.get(clip.id);
      const source = clip.type === 'image' ? imageUrl(clip) : mediaUrl(clip);
      if (!entry || entry.type !== clip.type) {
        if (entry?.node.tagName === 'VIDEO') entry.node.pause();
        entry?.node.remove(); entry = { type: clip.type, source: '', node: makeMediaNode(clip) }; mediaNodes.set(clip.id, entry);
      }
      if (entry.source !== source) {
        entry.source = source;
        entry.node.dataset.driveUrl = clip.link || clip.viewLink || '';
        const driveId = idFromLink(clip);
        entry.node.dataset.fallbackUrl = driveId ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}` : '';
        entry.node.dataset.fallbackTried = 'false';
        if (clip.type === 'video') { entry.node.src = source; entry.node.load(); }
        else entry.node.src = source;
      }
      transformNode(entry.node, clip);
      if (!entry.node.isConnected) mediaLayer.append(entry.node);
      if (clip.type === 'video') {
        const speed = Math.max(.25, Math.min(2, Number(clip.speed) || 1)); entry.node.playbackRate = speed;
        entry.node.volume = Math.max(0, Math.min(1, Number(clip.volume ?? 1)));
        const wanted = Math.max(0, (Number(clip.sourceStartSeconds) || 0) + (playhead - (Number(clip.startSeconds) || 0)) * speed);
        if (Math.abs((entry.node.currentTime || 0) - wanted) > (playing ? .55 : .08)) { try { entry.node.currentTime = wanted; } catch (_) {} }
        if (playing && entry.node.paused) entry.node.play().catch(() => {}); else if (!playing && !entry.node.paused) entry.node.pause();
      }
    });
  }
  function renderText(activeTexts) {
    const activeIds = new Set(activeTexts.map(c => c.id));
    textNodes.forEach((node, id) => { if (!activeIds.has(id)) { node.remove(); textNodes.delete(id); } });
    activeTexts.forEach(clip => {
      let node = textNodes.get(clip.id);
      if (!node) { node = document.createElement('div'); node.className = 'engine-text-clip'; textNodes.set(clip.id, node); textLayer.append(node); }
      const value = clip.textContent || clip.name || 'Text'; if (node.textContent !== value) node.textContent = value;
      node.style.fontFamily = clip.fontFamily || 'DM Sans'; node.style.fontSize = `${Math.max(8, Math.min(160, Number(clip.fontSize) || 42))}px`;
      node.style.color = clip.textColor || '#ffffff'; node.style.background = clip.textBackground || 'transparent';
      node.style.textAlign = clip.textAlign || 'center'; node.style.left = `${50 + (Number(clip.positionX) || 0)}%`; node.style.top = `${50 + (Number(clip.positionY) || 0)}%`;
      node.style.opacity = String(alphaFor(clip)); node.style.transform = `translate(-50%, -50%) scale(${Number(clip.scale) || 1}) rotate(${Number(clip.rotation) || 0}deg)`;
      node.style.textShadow = clip.textShadow === false ? 'none' : '0 2px 12px rgba(0,0,0,.6)';
    });
  }
  function syncAudio(activeAudios) {
    const activeIds = new Set(activeAudios.map(c => c.id));
    for (const [id, node] of audioNodes) if (!activeIds.has(id)) { node.pause(); audioNodes.delete(id); }
    activeAudios.forEach(clip => {
      let node = audioNodes.get(clip.id); const source = mediaUrl(clip);
      if (!node) {
        node = new Audio(); node.preload = 'metadata';
        node.addEventListener('error', showMediaError);
        node.addEventListener('loadedmetadata', clearMediaError);
        audioNodes.set(clip.id, node);
      }
      const audioId = idFromLink(clip);
      node.dataset.driveUrl = clip.link || clip.viewLink || '';
      node.dataset.fallbackUrl = audioId ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(audioId)}` : '';
      if (node.src !== source) { node.src = source; node.load(); }
      const speed = Math.max(.25, Math.min(2, Number(clip.speed) || 1)); node.playbackRate = speed; node.volume = Math.max(0, Math.min(1, Number(clip.volume ?? 1)));
      const wanted = Math.max(0, (Number(clip.sourceStartSeconds) || 0) + (playhead - (Number(clip.startSeconds) || 0)) * speed);
      if (Math.abs((node.currentTime || 0) - wanted) > (playing ? .65 : .08)) { try { node.currentTime = wanted; } catch (_) {} }
      if (playing && node.paused) node.play().catch(() => {}); else if (!playing && !node.paused) node.pause();
    });
  }
  function sync() {
    ensureStage(); if (!stage) return;
    const active = clips.filter(c => isActive(c, playhead));
    const allVisuals = active.filter(c => ['video', 'image'].includes(c.type) && trackOrder.includes(c.trackId || 'video1'))
      .sort((a, b) => trackOrder.indexOf(a.trackId || 'video1') - trackOrder.indexOf(b.trackId || 'video1') || (Number(a.startSeconds) || 0) - (Number(b.startSeconds) || 0));
    const activeTexts = active.filter(c => c.type === 'text'); const activeAudios = active.filter(c => c.type === 'audio');
    let visuals = allVisuals;
    if (previewOverride) {
      if (previewOverride.type === 'audio') {
        visuals = []; audioPreviewCard.hidden = false;
        const source = mediaUrl(previewOverride);
        audioPreview.dataset.driveUrl = previewOverride.link || previewOverride.viewLink || '';
        const audioId = idFromLink(previewOverride);
        audioPreview.dataset.fallbackUrl = audioId ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(audioId)}` : '';
        audioPreview.dataset.fallbackTried = 'false';
        if (audioPreview.src !== source) { audioPreview.src = source; audioPreview.load(); }
        audioPreviewCard.querySelector('strong').textContent = previewOverride.name || previewOverride.label || 'Audio preview';
      } else {
        audioPreviewCard.hidden = true;
        if (['video', 'image'].includes(previewOverride.type)) {
          visuals = [{ ...previewOverride, id: `preview-${previewOverride.id || 'asset'}`, trackId: 'video1', startSeconds: 0, durationSeconds: Number.MAX_SAFE_INTEGER }];
        } else visuals = [];
      }
    } else audioPreviewCard.hidden = true;
    renderMedia(visuals); renderText(previewOverride ? [] : activeTexts); syncAudio(previewOverride ? [] : activeAudios);
    const hasContent = visuals.length > 0 || (!previewOverride && activeTexts.length > 0) || (previewOverride?.type === 'audio');
    stage.dataset.hasContent = String(hasContent);
    const placeholder = stage.querySelector('.engine-preview-placeholder'); if (placeholder) placeholder.hidden = hasContent;
    const title = document.getElementById('preview-title');
    if (title && !previewOverride) title.textContent = visuals[visuals.length - 1]?.name || activeTexts[activeTexts.length - 1]?.name || activeAudios[0]?.name || 'Belum ada klip aktif pada playhead';
    if (previewOverride?.type && !['video','image','audio'].includes(previewOverride.type)) {
      const placeholder = stage.querySelector('.engine-preview-placeholder');
      const strong = placeholder?.querySelector('strong'); const small = placeholder?.querySelector('small');
      if (strong) strong.textContent = 'Preview belum tersedia';
      if (small) small.textContent = 'Dokumen atau arsip dapat dibuka dari Asset Library, tetapi belum dapat ditampilkan pada canvas editor.';
    } else {
      const placeholder = stage.querySelector('.engine-preview-placeholder');
      const strong = placeholder?.querySelector('strong'); const small = placeholder?.querySelector('small');
      if (strong) strong.textContent = 'Preview canvas';
      if (small) small.textContent = 'Tambahkan footage, gambar, atau teks ke timeline.';
    }
    const transport = document.getElementById('transport-time'); if (transport) transport.textContent = `${timecode(playhead)} / ${timecode(duration())}`;
  }
  function timecode(value) { const n = Math.max(0, Number(value) || 0); return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.floor(n % 60)).padStart(2, '0')}.${Math.floor((n % 1) * 10)}`; }
  function duration() { return clips.reduce((m, c) => Math.max(m, (Number(c.startSeconds) || 0) + (Number(c.durationSeconds) || 0)), 0); }
  function init() { ensureStage(); }
  function setState(nextClips, time, isPlaying) { clips = Array.isArray(nextClips) ? nextClips : []; playhead = Math.max(0, Number(time) || 0); playing = !!isPlaying; sync(); }
  function previewAsset(asset) { previewOverride = { ...asset, type: asset.type || 'file' }; sync(); }
  function clearPreviewOverride() { previewOverride = null; if (audioPreview) { audioPreview.pause(); audioPreview.removeAttribute('src'); } sync(); }
  function destroy() { mediaNodes.forEach(entry => { if (entry.node.tagName === 'VIDEO') entry.node.pause(); }); audioPreview?.pause(); audioNodes.forEach(n => n.pause()); audioNodes.clear(); mediaNodes.clear(); textNodes.clear(); }
  window.BKStudioEngine = { init, setState, previewAsset, clearPreviewOverride, destroy, timecode, duration };
})();
