/* Batu Kunci — Member Spotlight Operator controls */
(() => {
  const CONFIG_DOC = 'memberSpotlight';
  const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
  const SPOTLIGHT_UPLOAD_FOLDER_ID = '1VmN8A95aRfIodcpiwXvwqXgzBk8RDrHH';
  let started = false;
  let members = [];
  let config = { enabled: false, intervalSeconds: 5 };
  let editingId = null;
  let draftPhotoUrl = '';
  let draftBackgroundUrl = '';

  const $ = id => document.getElementById(id);
  const clean = value => String(value ?? '').trim();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const safeImageUrl = value => {
    try { const url = new URL(String(value || ''), location.href); return url.protocol === 'https:' ? url.href : ''; }
    catch (_) { return ''; }
  };
  const adminAllowed = () => typeof isWorkspaceAdmin === 'function' && isWorkspaceAdmin();

  function setPreview(kind, url) {
    const target = $(kind === 'photo' ? 'spotlight-photo-preview' : 'spotlight-background-preview');
    if (!target) return;
    target.replaceChildren();
    const safe = safeImageUrl(url);
    if (!safe) {
      const span = document.createElement('span');
      span.textContent = kind === 'photo' ? 'Foto anggota belum dipilih' : 'Background belum dipilih';
      target.appendChild(span);
      return;
    }
    const img = document.createElement('img');
    img.src = safe;
    img.alt = kind === 'photo' ? 'Preview foto anggota' : 'Preview background Spotlight';
    target.appendChild(img);
  }

  function renderList() {
    const list = $('spotlight-member-list');
    const count = $('spotlight-member-count');
    if (!list) return;
    const sorted = [...members].sort((a,b) => (Number(a.sortOrder)||999) - (Number(b.sortOrder)||999) || String(a.name||'').localeCompare(String(b.name||''), 'id'));
    if (count) count.textContent = `${sorted.length} anggota`;
    if (!sorted.length) {
      list.innerHTML = '<div class="chat-empty">Belum ada anggota Spotlight. Isi form di atas untuk menambahkan anggota pertama.</div>';
      return;
    }
    list.innerHTML = sorted.map(member => {
      const photo = safeImageUrl(member.photoUrl);
      return `<div class="bk-spotlight-admin-row">
        <div class="bk-spotlight-admin-avatar">${photo ? `<img src="${esc(photo)}" alt="">` : '<span>BK</span>'}</div>
        <div class="bk-spotlight-admin-person"><strong>${esc(member.name || 'Tanpa nama')}</strong><small>${esc(member.position || 'Jabatan belum diisi')} · ${esc(member.division || 'Divisi belum diisi')}</small><em>${member.active === false ? 'Nonaktif di Public View' : 'Aktif di Public View'} · Urutan ${Number(member.sortOrder)||1}</em></div>
        <div class="bk-spotlight-admin-actions"><button type="button" class="btn btn-ghost btn-sm" onclick="editSpotlightMember('${esc(member.id)}')">Edit</button><button type="button" class="btn ${member.active === false ? 'btn-primary' : 'btn-ghost'} btn-sm" onclick="toggleSpotlightMember('${esc(member.id)}')">${member.active === false ? 'Aktifkan' : 'Nonaktifkan'}</button></div>
      </div>`;
    }).join('');
  }

  function applyConfigToForm() {
    const enabled = $('spotlight-enabled');
    const interval = $('spotlight-interval');
    if (enabled && document.activeElement !== enabled) enabled.checked = config.enabled === true;
    if (interval && document.activeElement !== interval) interval.value = String([3,5,7,10,15,20].includes(Number(config.intervalSeconds)) ? Number(config.intervalSeconds) : 5);
  }

  function startListeners() {
    if (started || !adminAllowed()) return;
    started = true;
    db.collection('workspaceSettings').doc(CONFIG_DOC).onSnapshot(doc => {
      config = { enabled: false, intervalSeconds: 5, ...(doc.exists ? (doc.data() || {}) : {}) };
      applyConfigToForm();
    }, error => { console.error('Spotlight config listener', error); showToast('Pengaturan Spotlight gagal dimuat.'); });
    db.collection('spotlightMembers').onSnapshot(snapshot => {
      members = snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() || {}) }));
      renderList();
    }, error => { console.error('Spotlight members listener', error); showToast('Daftar Spotlight gagal dimuat. Periksa Firestore Rules.'); });
  }

  function render() {
    const section = $('member-spotlight-management-section');
    if (!section) return;
    section.classList.toggle('hidden', !adminAllowed());
    if (!adminAllowed()) return;
    startListeners();
    applyConfigToForm();
  }

  async function saveSettings() {
    if (!adminAllowed()) return showToast('Hanya Admin Workspace yang bisa mengatur Spotlight.');
    const enabled = !!$('spotlight-enabled')?.checked;
    const intervalSeconds = Math.min(20, Math.max(3, Number($('spotlight-interval')?.value) || 5));
    try {
      await db.collection('workspaceSettings').doc(CONFIG_DOC).set({ enabled, intervalSeconds, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
      config = { ...config, enabled, intervalSeconds };
      showToast('Pengaturan Spotlight tersimpan.');
    } catch (error) {
      console.error('save Spotlight settings', error);
      showToast('Gagal menyimpan pengaturan: ' + (error?.message || error));
    }
  }

  function resetForm() {
    editingId = null;
    draftPhotoUrl = '';
    draftBackgroundUrl = '';
    ['spotlight-member-name','spotlight-member-position','spotlight-member-division','spotlight-member-quote'].forEach(id => { if ($(id)) $(id).value = ''; });
    if ($('spotlight-member-order')) $('spotlight-member-order').value = String(members.length + 1);
    if ($('spotlight-member-active')) $('spotlight-member-active').checked = true;
    if ($('spotlight-form-title')) $('spotlight-form-title').textContent = 'Tambah anggota Spotlight';
    if ($('spotlight-member-save-btn')) $('spotlight-member-save-btn').textContent = 'Simpan anggota';
    setPreview('photo', '');
    setPreview('background', '');
  }

  function editMember(id) {
    if (!adminAllowed()) return;
    const member = members.find(item => item.id === id);
    if (!member) return showToast('Data anggota tidak ditemukan.');
    editingId = id;
    draftPhotoUrl = member.photoUrl || '';
    draftBackgroundUrl = member.backgroundUrl || '';
    $('spotlight-member-name').value = member.name || '';
    $('spotlight-member-position').value = member.position || '';
    $('spotlight-member-division').value = member.division || '';
    $('spotlight-member-quote').value = member.quote || '';
    $('spotlight-member-order').value = String(Number(member.sortOrder) || 1);
    $('spotlight-member-active').checked = member.active !== false;
    $('spotlight-form-title').textContent = 'Edit anggota Spotlight';
    $('spotlight-member-save-btn').textContent = 'Simpan perubahan';
    setPreview('photo', draftPhotoUrl);
    setPreview('background', draftBackgroundUrl);
    $('member-spotlight-management-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function saveMember() {
    if (!adminAllowed()) return showToast('Hanya Admin Workspace yang bisa mengelola Spotlight.');
    const name = clean($('spotlight-member-name')?.value);
    const position = clean($('spotlight-member-position')?.value);
    const division = clean($('spotlight-member-division')?.value);
    const quote = clean($('spotlight-member-quote')?.value);
    const photoUrl = safeImageUrl(draftPhotoUrl);
    const backgroundUrl = safeImageUrl(draftBackgroundUrl);
    const sortOrder = Math.max(1, Math.min(999, Number($('spotlight-member-order')?.value) || 1));
    const active = !!$('spotlight-member-active')?.checked;
    if (!name || !position || !division || !quote) return showToast('Nama, jabatan, divisi, dan personal quote wajib diisi.');
    if (!photoUrl) return showToast('Upload foto anggota terlebih dahulu.');
    const button = $('spotlight-member-save-btn');
    if (button) { button.disabled = true; button.textContent = 'Menyimpan…'; }
    try {
      const ref = editingId ? db.collection('spotlightMembers').doc(editingId) : db.collection('spotlightMembers').doc(`spotlight-${Date.now()}-${Math.random().toString(36).slice(2,7)}`);
      const payload = { name, position, division, quote, photoUrl, backgroundUrl, sortOrder, active, updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
      if (!editingId) payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      await ref.set(payload, { merge: true });
      showToast(editingId ? 'Data anggota Spotlight diperbarui.' : 'Anggota ditambahkan ke Spotlight.');
      resetForm();
    } catch (error) {
      console.error('save Spotlight member', error);
      showToast('Gagal menyimpan anggota: ' + (error?.message || error));
    } finally {
      if (button) { button.disabled = false; button.textContent = editingId ? 'Simpan perubahan' : 'Simpan anggota'; }
    }
  }

  async function toggleMember(id) {
    if (!adminAllowed()) return showToast('Hanya Admin Workspace yang bisa mengelola Spotlight.');
    const member = members.find(item => item.id === id);
    if (!member) return;
    try {
      await db.collection('spotlightMembers').doc(id).set({ active: member.active === false, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
      showToast(member.active === false ? 'Anggota diaktifkan kembali.' : 'Anggota dinonaktifkan dari Public View.');
    } catch (error) {
      console.error('toggle Spotlight member', error);
      showToast('Gagal mengubah status anggota: ' + (error?.message || error));
    }
  }

  function startUpload(kind) {
    if (!adminAllowed()) return showToast('Akses upload Spotlight hanya untuk Admin Workspace.');
    const input = $(kind === 'photo' ? 'spotlight-photo-input' : 'spotlight-background-input');
    if (input) { input.value = ''; input.click(); }
  }

  async function isTransparentPng(file) {
    const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const pngSignature = [137,80,78,71,13,10,26,10];
    if (signature.length !== 8 || !pngSignature.every((byte, index) => signature[index] === byte)) return false;
    // Check the actual alpha channel, not just the filename. Older browsers that cannot
    // decode via createImageBitmap still accept a valid PNG and leave final visual review to preview.
    if (typeof createImageBitmap !== 'function') return true;
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = 96; canvas.height = 96;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return true;
      const scale = Math.min(96 / bitmap.width, 96 / bitmap.height);
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      context.clearRect(0, 0, 96, 96);
      context.drawImage(bitmap, (96 - width) / 2, 96 - height, width, height);
      const pixels = context.getImageData(0, 0, 96, 96).data;
      for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] < 250) return true;
      }
      return false;
    } catch (_) {
      return true;
    } finally {
      bitmap?.close?.();
    }
  }

  async function uploadAsset(event, kind) {
    if (!adminAllowed()) return showToast('Akses upload Spotlight hanya untuk Admin Workspace.');
    const file = event?.target?.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) { showToast('Ukuran gambar maksimal 12 MB.'); event.target.value = ''; return; }
    if (kind === 'photo') {
      if (!(file.type === 'image/png' || /\.png$/i.test(file.name || '')) || !(await isTransparentPng(file))) {
        showToast('Foto anggota wajib PNG dengan background transparan. Ekspor ulang sebagai PNG transparan, lalu upload lagi.');
        event.target.value = ''; return;
      }
    } else if (!file.type.startsWith('image/')) {
      showToast('Background harus berupa file gambar.'); event.target.value = ''; return;
    }
    if (typeof bkUploadFileResumable !== 'function') { showToast('Modul upload Batu Kunci belum siap.'); return; }
    const button = $(kind === 'photo' ? 'spotlight-photo-upload-btn' : 'spotlight-background-upload-btn');
    const oldLabel = button?.textContent || '';
    if (button) { button.disabled = true; button.textContent = 'Menyiapkan…'; }
    try {
      const result = await bkUploadFileResumable(file, SPOTLIGHT_UPLOAD_FOLDER_ID, (sent,total) => {
        if (button) button.textContent = `Upload ${Math.min(100, Math.floor(sent / total * 100))}%`;
      }, true);
      const url = `https://drive.google.com/uc?export=view&id=${encodeURIComponent(result.fileId)}`;
      if (kind === 'photo') { draftPhotoUrl = url; setPreview('photo', url); }
      else { draftBackgroundUrl = url; setPreview('background', url); }
      showToast(kind === 'photo' ? 'PNG transparan berhasil diunggah. Simpan form untuk menerapkannya.' : 'Background berhasil diunggah. Simpan form untuk menerapkannya.');
    } catch (error) {
      console.error('upload Spotlight asset', error);
      showToast('Upload gagal: ' + (error?.message || error));
    } finally {
      if (button) { button.disabled = false; button.textContent = oldLabel; }
      event.target.value = '';
    }
  }

  window.BKMemberSpotlightAdmin = { render };
  window.saveSpotlightSettings = saveSettings;
  window.resetSpotlightMemberForm = resetForm;
  window.editSpotlightMember = editMember;
  window.saveSpotlightMember = saveMember;
  window.toggleSpotlightMember = toggleMember;
  window.startSpotlightUpload = startUpload;
  window.uploadSpotlightAsset = uploadAsset;
})();
