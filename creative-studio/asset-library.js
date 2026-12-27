/* Asset Library: Drive upload + Firestore metadata. Loaded only by studio.html. */
(() => {
  'use strict';
  const core = () => window.BKStudioCore;
  let context = null;
  let projectAssets = [];
  let studioAssets = [];
  let driveAccounts = [];
  let unsubscribe = null;
  let uploadBusy = false;
  let activeFilter = 'all';

  function mediaType(asset) {
    const mime = String(asset?.mimeType || asset?.type || '').toLowerCase();
    const name = String(asset?.name || asset?.label || '').toLowerCase();
    const link = String(asset?.link || asset?.viewLink || '').toLowerCase();
    if (mime === 'image' || mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(name) || /\.(png|jpe?g|gif|webp|avif|svg)(?:$|[?#])/i.test(link)) return 'image';
    if (mime === 'video' || mime.startsWith('video/') || /\.(mp4|m4v|mov|webm|ogv|mkv)$/i.test(name) || /\.(mp4|m4v|mov|webm|ogv|mkv)(?:$|[?#])/i.test(link)) return 'video';
    if (mime === 'audio' || mime.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(name) || /\.(mp3|wav|m4a|aac|ogg|flac)(?:$|[?#])/i.test(link)) return 'audio';
    if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'document';
    return 'file';
  }

  function normalizedAssets() {
    const oldAssets = projectAssets.filter(item => item && (item.link || item.viewLink)).map((item, index) => ({
      ...item,
      id: `legacy-${index}`,
      name: item.label || item.name || `Aset Project ${index + 1}`,
      mimeType: item.mimeType || item.type || '',
      assetSource: 'project'
    }));
    const newAssets = studioAssets.map(item => ({ ...item, assetSource: 'studio' }));
    return [...newAssets, ...oldAssets];
  }

  function assetIcon(type) {
    return type === 'video' ? 'film' : type === 'audio' ? 'audio-lines' : type === 'image' ? 'image' : type === 'document' ? 'file-text' : 'file';
  }

  function assetPreview(asset, type) {
    const fileId = asset.fileId || core().driveFileIdFromLink(asset.link || asset.viewLink || '');
    if (type === 'image') {
      const source = fileId ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w480` : (asset.link || asset.viewLink || '');
      return source ? `<img src="${core().escapeHTML(source)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<i data-lucide="image"></i>`;
    }
    return `<i data-lucide="${assetIcon(type)}"></i><span>${type.toUpperCase()}</span>`;
  }

  function renderDriveAccounts() {
    const select = document.getElementById('drive-account-select');
    const hint = document.getElementById('drive-account-hint');
    const button = document.getElementById('upload-assets-button');
    const previous = select.value;
    const available = driveAccounts.filter(account => core().driveFolderIdFromLink(account.folderLink));
    select.innerHTML = available.length
      ? available.map(account => `<option value="${core().escapeHTML(account.email || account.id)}">${core().escapeHTML(account.email || 'Akun Drive')} · ${core().escapeHTML(account.kelompok || 'Storage')}</option>`).join('')
      : '<option value="">Folder Drive belum dikonfigurasi</option>';
    if (available.some(account => (account.email || account.id) === previous)) select.value = previous;
    if (hint) hint.textContent = available.length
      ? 'Video/audio Studio dapat diputar bersama dan menjadi Anyone with the link. File lain tetap mengikuti izin Drive.'
      : 'Admin perlu menambahkan folder Drive melalui Settings → Drive Accounts di Batu Kunci.';
    if (button) button.disabled = !available.length || uploadBusy;
  }

  function render() {
    const root = document.getElementById('asset-grid');
    const count = document.getElementById('asset-count');
    if (!root) return;
    const assets = normalizedAssets();
    const filtered = activeFilter === 'all' ? assets : assets.filter(asset => mediaType(asset) === activeFilter);
    if (count) count.textContent = `${assets.length} aset`;
    if (!filtered.length) {
      root.innerHTML = `<div class="empty-state"><i data-lucide="folder-open"></i><strong>${assets.length ? 'Tidak ada aset pada filter ini' : 'Asset Library masih kosong'}</strong><span>${assets.length ? 'Ganti filter untuk melihat aset lain.' : 'Upload footage, gambar, atau audio untuk mulai membangun project.'}</span></div>`;
    } else {
      root.innerHTML = filtered.map((asset, index) => {
        const type = mediaType(asset);
        const name = asset.name || asset.label || `Aset ${index + 1}`;
        const size = Number(asset.size) ? core().formatBytes(asset.size) : 'Ukuran tidak diketahui';
        const source = asset.assetSource === 'studio' ? 'CREATIVE STUDIO' : 'PROJECT';
        const canAdd = ['image', 'video', 'audio'].includes(type);
        const openLink = asset.link || asset.viewLink || '';
        const safeLink = /^https:\/\//i.test(openLink) ? openLink : '';
        return `<article class="asset-card" data-asset-id="${core().escapeHTML(asset.id)}">
          <button class="asset-preview" type="button" data-preview-asset="${core().escapeHTML(asset.id)}" aria-label="Preview ${core().escapeHTML(name)}">
            ${assetPreview(asset, type)}
            <span class="asset-type-pill">${type}</span>
          </button>
          <div class="asset-card-info">
            <span class="asset-source">${source}</span>
            <strong title="${core().escapeHTML(name)}">${core().escapeHTML(name)}</strong>
            <small>${core().escapeHTML(asset.uploadedByName || asset.akun || 'Anggota Batu Kunci')} · ${size}</small>
            <div class="asset-card-actions">
              ${canAdd ? `<button type="button" class="mini-action primary" data-add-asset="${core().escapeHTML(asset.id)}"><i data-lucide="plus"></i> Timeline</button>` : ''}
              ${safeLink ? `<a class="mini-action" href="${core().escapeHTML(safeLink)}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i> Buka</a>` : ''}
            </div>
          </div>
        </article>`;
      }).join('');
    }
    window.lucide?.createIcons?.();
  }

  function setStatus(message, isError = false) {
    const status = document.getElementById('upload-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('is-error', !!isError);
  }

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    if (!file || uploadBusy) return;
    const allowed = /^(image|video|audio)\//i.test(file.type)
      || /\.(png|jpe?g|gif|webp|avif|svg|mp4|m4v|mov|webm|ogv|mkv|mp3|wav|m4a|aac|ogg|flac|pdf|zip|rar|7z)$/i.test(file.name);
    if (!allowed) { setStatus('Format belum didukung. Gunakan gambar, video, audio, PDF, atau arsip.', true); event.target.value = ''; return; }
    if (file.size <= 0 || file.size > core().MAX_UPLOAD_BYTES) { setStatus('Ukuran file harus di atas 0 dan maksimal 2 GiB.', true); event.target.value = ''; return; }
    const selectedEmail = document.getElementById('drive-account-select').value;
    const account = driveAccounts.find(item => (item.email || item.id) === selectedEmail);
    const folderId = account ? core().driveFolderIdFromLink(account.folderLink) : '';
    if (!folderId) { setStatus('Folder Drive tujuan belum valid. Periksa Settings → Drive Accounts.', true); event.target.value = ''; return; }

    uploadBusy = true;
    const button = document.getElementById('upload-assets-button');
    const progressWrap = document.getElementById('upload-progress-wrap');
    const progressBar = document.getElementById('upload-progress-bar');
    const progressLabel = document.getElementById('upload-progress-label');
    if (button) { button.disabled = true; button.innerHTML = '<i data-lucide="loader-circle"></i> Mengunggah…'; }
    progressWrap.hidden = false;
    progressBar.style.width = '0%';
    progressLabel.textContent = '0%';
    setStatus(`Menyiapkan ${file.name}…`);
    window.lucide?.createIcons?.();

    let uploaded = null;
    try {
      uploaded = await core().uploadFile(file, folderId, (sent, total) => {
        const percent = Math.max(0, Math.min(100, Math.floor(sent / total * 100)));
        progressBar.style.width = `${percent}%`;
        progressLabel.textContent = `${percent}% · ${core().formatBytes(sent)} / ${core().formatBytes(total)}`;
        setStatus(`Mengunggah ${file.name}…`);
      });
      const resolvedMimeType = core().resolveMimeType(file);
      const type = mediaType({ name: file.name, mimeType: resolvedMimeType });
      await core().db.collection('projects').doc(context.projectId).collection('studioAssets').add({
        name: file.name,
        label: file.name,
        fileId: uploaded.fileId,
        link: uploaded.viewLink,
        mediaUrl: uploaded.mediaUrl || '',
        playbackAccess: uploaded.playbackAccess === true,
        mimeType: resolvedMimeType,
        type,
        size: Number(file.size),
        driveAccount: selectedEmail,
        folderId,
        uploadedBy: context.profile.id,
        uploadedByName: context.profile.name,
        createdAt: core().firebase.firestore.FieldValue.serverTimestamp()
      });
      progressBar.style.width = '100%';
      progressLabel.textContent = '100% · Selesai';
      setStatus(`${file.name} berhasil masuk ke Asset Library.`);
    } catch (error) {
      console.error('Creative Studio upload:', error);
      const recoveryLink = uploaded?.viewLink ? ` File sudah tersimpan di Drive: ${uploaded.viewLink}` : '';
      setStatus((error.message || 'Upload gagal. Periksa koneksi dan coba lagi.') + recoveryLink, true);
    } finally {
      uploadBusy = false;
      if (button) { button.disabled = false; button.innerHTML = '<i data-lucide="upload-cloud"></i> Upload aset'; }
      renderDriveAccounts();
      window.lucide?.createIcons?.();
      event.target.value = '';
    }
  }

  function init(nextContext) {
    context = nextContext;
    projectAssets = Array.isArray(context.project.aset) ? context.project.aset : [];
    driveAccounts = context.driveAccounts || [];
    renderDriveAccounts();
    render();
    document.getElementById('asset-file-input').addEventListener('change', handleUpload);
    document.getElementById('upload-assets-button').addEventListener('click', () => {
      if (!uploadBusy) document.getElementById('asset-file-input').click();
    });
    document.querySelectorAll('[data-asset-filter]').forEach(button => {
      button.addEventListener('click', () => {
        activeFilter = button.dataset.assetFilter;
        document.querySelectorAll('[data-asset-filter]').forEach(item => item.classList.toggle('active', item === button));
        render();
      });
    });
    const grid = document.getElementById('asset-grid');
    grid.addEventListener('click', async event => {
      const previewButton = event.target.closest('[data-preview-asset]');
      const addButton = event.target.closest('[data-add-asset]');
      const key = previewButton?.dataset.previewAsset || addButton?.dataset.addAsset;
      if (!key) return;
      let asset = normalizedAssets().find(item => item.id === key);
      if (!asset) return;
      const actionButton = previewButton || addButton;
      if (actionButton) actionButton.disabled = true;
      try {
        if (asset.assetSource === 'studio' && ['video', 'audio'].includes(asset.type || mediaType(asset))) {
          if (!(asset.playbackAccess === true && asset.mediaUrl)) {
            setStatus('Memeriksa izin Drive dan menyiapkan pemutaran bersama…');
            asset = await core().ensureStudioPlaybackAccess(asset);
            await core().db.collection('projects').doc(context.projectId).collection('studioAssets').doc(asset.id).set({
              playbackAccess: true, mediaUrl: asset.mediaUrl, link: asset.viewLink || asset.link
            }, { merge: true });
            setStatus('Akses pemutaran video/audio aktif untuk siapa pun yang memiliki link Drive.');
          }
        }
        if (addButton) await window.BKStudioTimeline?.addAssetToTimeline(asset);
        else window.BKStudioTimeline?.previewAsset(asset);
      } catch (error) {
        console.error('Studio media playback access:', error);
        setStatus(error.message || 'Akses pemutaran tidak berhasil diaktifkan.', true);
      } finally {
        if (actionButton) actionButton.disabled = false;
      }
    });
    unsubscribe = core().db.collection('projects').doc(context.projectId).collection('studioAssets')
      .orderBy('createdAt', 'desc')
      .onSnapshot(snapshot => {
        studioAssets = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data(), assetSource: 'studio' }));
        render();
      }, error => {
        console.error('Creative Studio asset listener:', error);
        setStatus(`Asset belum dapat dimuat: ${error.code || error.message}`, true);
      });
  }

  function getAssets() { return normalizedAssets(); }
  function destroy() { if (unsubscribe) unsubscribe(); unsubscribe = null; }

  window.BKStudioAssets = { init, getAssets, destroy, mediaType };
})();
