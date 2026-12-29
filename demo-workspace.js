/* Batu Kunci Demo Workspace — local-only portfolio sandbox. */
(() => {
  'use strict';

  const MAX_FILE_BYTES = 120 * 1024 * 1024;
  let db = null;
  let firestoreDb = null;
  let publicPortfolio = { projects: [], gallery: [] };
  let uid = '';
  let tab = 'overview';
  let root = null;
  let settingsRoot = null;
  let objects = new Map();
  let started = false;

  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const nowIso = () => new Date().toISOString();
  const id = prefix => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  const humanDate = value => {
    const date = new Date(value || 0);
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString('id-ID', {day:'numeric',month:'short',year:'numeric'}) : 'Tanpa tanggal';
  };
  const humanBytes = bytes => {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    const units = ['KB','MB','GB']; let v = n / 1024, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 10 ? 1 : 2)} ${units[i]}`;
  };

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(`bk-demo-workspace-${uid}`, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        ['projects','assets','ideas','schedule'].forEach(store => {
          if (!database.objectStoreNames.contains(store)) database.createObjectStore(store, { keyPath: 'id' });
        });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Penyimpanan lokal tidak tersedia.'));
      request.onblocked = () => reject(new Error('Database demo sedang dipakai tab lain. Tutup tab Batu Kunci demo yang lama lalu coba lagi.'));
    });
  }
  function storeRequest(store, mode, callback) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const objectStore = tx.objectStore(store);
      let request;
      try { request = callback(objectStore); }
      catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error || request?.error || new Error('Penyimpanan lokal gagal.'));
      tx.onabort = () => reject(tx.error || new Error('Perubahan lokal dibatalkan.'));
    });
  }
  const all = store => storeRequest(store, 'readonly', os => os.getAll());
  const put = (store, value) => storeRequest(store, 'readwrite', os => os.put(value));
  const remove = (store, key) => storeRequest(store, 'readwrite', os => os.delete(key));
  const clearStore = store => storeRequest(store, 'readwrite', os => os.clear());

  async function seedIfEmpty() {
    const [projects, ideas] = await Promise.all([all('projects'), all('ideas')]);
    if (!projects.length) {
      await put('projects', {
        id: id('project'), name: 'Kampanye Kreatif', type: 'Kampanye',
        brief: 'Contoh proyek untuk memperlihatkan alur kerja Batu Kunci. Ubah, tambahkan aset, atau hapus sesuka hati.',
        status: 'Berjalan', deadline: '', createdAt: nowIso(), updatedAt: nowIso(), sample: true
      });
    }
    if (!ideas.length) {
      await put('ideas', {
        id: id('idea'), title: 'Konsep konten perkenalan', category: 'Ide',
        body: 'Apa cerita utama yang ingin kita sampaikan? Gunakan ruang ini untuk mengembangkan gagasan.',
        comments: [{id:id('comment'),name:'Demo Guide',text:'Tambahkan tanggapan di sini. Semua komentar hanya tersimpan di perangkat ini.',createdAt:nowIso()}],
        createdAt: nowIso(), sample: true
      });
    }
  }

  function createRootIfNeeded() {
    root = document.getElementById('demo-workspace-root');
    settingsRoot = document.getElementById('demo-settings-root');
    if (!root) throw new Error('Wadah Meja Kerja Demo tidak ditemukan. Periksa app.html patch.');
    root.classList.remove('hidden');
  }

  async function start(profile, teamFirestore) {
    if (!profile?.isDemo || !profile.demoUid) return;
    uid = profile.demoUid;
    firestoreDb = teamFirestore || null;
    createRootIfNeeded();
    document.body.classList.add('bk-demo-session');
    root.innerHTML = '<div class="demo-loading">Menyiapkan Meja Kerja demo…</div>';
    try {
      if (db && db.name !== `bk-demo-workspace-${uid}`) { db.close(); db = null; }
      if (!db) db = await openDatabase();
      await seedIfEmpty();
      await loadPublicPortfolio();
      started = true;
      tab = 'overview';
      await render();
    } catch (error) {
      root.innerHTML = `<div class="demo-error"><strong>Meja Kerja demo belum bisa dibuka</strong><p>${esc(error.message || error)}</p><small>Periksa dukungan IndexedDB browser dan ruang penyimpanan perangkat.</small></div>`;
    }
  }

  function stop() {
    started = false;
    objects.forEach(url => URL.revokeObjectURL(url));
    objects.clear();
    if (db) { db.close(); db = null; }
    firestoreDb = null;
    publicPortfolio = { projects: [], gallery: [] };
    if (root) { root.innerHTML = ''; root.classList.add('hidden'); }
    if (settingsRoot) { settingsRoot.innerHTML = ''; settingsRoot.classList.add('hidden'); }
  }

  function setTab(next) {
    if (!started) return;
    const allowed = ['overview','projects','assets','ideas','schedule','portfolio'];
    tab = allowed.includes(next) ? next : 'overview';
    render();
  }

  async function loadPublicPortfolio() {
    publicPortfolio = { projects: [], gallery: [] };
    if (!firestoreDb) return;
    const results = await Promise.allSettled([
      firestoreDb.collection('projects').where('visibility', '==', 'public').limit(20).get(),
      firestoreDb.collection('gallery').limit(24).get()
    ]);
    if (results[0].status === 'fulfilled') {
      publicPortfolio.projects = results[0].value.docs.map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(item => item.visibility === 'public')
        .sort((a,b) => String(b.createdAt?.toDate?.() || b.createdAt || '').localeCompare(String(a.createdAt?.toDate?.() || a.createdAt || '')));
    }
    if (results[1].status === 'fulfilled') {
      publicPortfolio.gallery = results[1].value.docs.map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a,b) => String(b.createdAt?.toDate?.() || b.createdAt || '').localeCompare(String(a.createdAt?.toDate?.() || a.createdAt || '')));
    }
  }

  function safeWebUrl(value) {
    try { const url = new URL(String(value || ''), location.href); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; } catch (_) { return ''; }
  }
  function drivePreviewUrl(value) {
    const raw = String(value || '');
    const match = raw.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/) || raw.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    return match ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(match[1])}&sz=w640` : safeWebUrl(raw);
  }
  function portfolioMarkup() {
    const projects = publicPortfolio.projects || [];
    const gallery = publicPortfolio.gallery || [];
    return `<section class="demo-block"><div class="demo-block-head"><div><span class="demo-section-kicker">PUBLIC WORKSPACE</span><h2>Karya Tim</h2><p>Konten publik Batu Kunci yang bisa dilihat pengunjung. Data internal dan Operator Only tidak ditampilkan.</p></div><button type="button" class="demo-secondary-btn" onclick="BKDemoWorkspace.refreshPortfolio()">Muat ulang</button></div>
      <div class="demo-portfolio-section"><h3>Project publik <span>${projects.length}</span></h3>${projects.length ? `<div class="demo-project-grid">${projects.map(item => `<article class="demo-project-card"><div class="demo-project-icon"><i data-lucide="folder-kanban"></i></div><div class="demo-project-meta"><span>${esc(item.createdByDivision || item.divisi || 'Batu Kunci')} · ${humanDate(item.createdAt?.toDate?.() || item.createdAt)}</span><h4>${esc(item.nama || item.name || 'Project publik')}</h4><p>${esc(item.brief || item.deskripsi || 'Karya yang dipublikasikan oleh tim.')}</p><div class="demo-project-foot"><span class="demo-project-status">${esc(item.status || 'Publik')}</span><span>${Array.isArray(item.aset) ? item.aset.length : 0} aset</span></div></div></article>`).join('')}</div>` : emptyState('Belum ada project publik','Project yang dipublikasikan akan muncul di sini.')}
      </div><div class="demo-portfolio-section"><h3>Creative Gallery <span>${gallery.length}</span></h3>${gallery.length ? `<div class="demo-portfolio-grid">${gallery.map(item => { const link=safeWebUrl(item.link); const kind=String(item.type||'').toLowerCase(); const preview=kind==='image' ? drivePreviewUrl(item.link) : ''; return `<article class="demo-portfolio-card">${preview ? `<img src="${esc(preview)}" alt="${esc(item.label||'Karya')}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : `<div class="demo-portfolio-placeholder"><i data-lucide="${kind==='video'?'clapperboard':'file-image'}"></i><span>${kind==='video'?'VIDEO':'MEDIA'}</span></div>`}<div><strong>${esc(item.label||'Karya tanpa judul')}</strong><small>${esc(item.type||'Media')} · ${esc(item.albumId||'Gallery')}</small></div>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Buka karya ↗</a>` : ''}</article>`; }).join('')}</div>` : emptyState('Gallery masih kosong','Karya yang dipublikasikan akan muncul di sini.')}
      </div></section>`;
  }
  async function refreshPortfolio() { await loadPublicPortfolio(); await render(); toast('Karya publik diperbarui.'); }

  function headerMarkup() {
    const name = window.BK_CURRENT_USER?.name || 'Tamu';
    const expiry = window.BK_CURRENT_USER?.demoExpiresAt;
    return `<header class="demo-workspace-header">
      <div><span class="demo-eyebrow">BATU KUNCI · PORTFOLIO ACCESS</span><h1>Meja Kerja</h1><p>Selamat datang, ${esc(name)}. Coba alur kerja kreatif dalam ruang demonstrasi pribadi.</p></div>
      <span class="demo-local-pill"><i></i> LOCAL SANDBOX</span>
    </header>
    <div class="demo-sandbox-notice"><span class="demo-notice-icon">⌂</span><div><strong>Ruang percobaan pribadi</strong><p>Project, aset, gagasan, dan jadwal yang kamu buat tersimpan di browser perangkat ini. Tidak dikirim ke Drive atau workspace tim Batu Kunci.</p></div></div>
    <nav class="demo-workspace-tabs" aria-label="Navigasi Meja Kerja Demo">
      ${[['overview','Ringkasan','layout-dashboard'],['projects','Projects','folder-kanban'],['assets','Gallery','images'],['ideas','Ruang Gagasan','lightbulb'],['schedule','Agenda','calendar-days'],['portfolio','Karya Tim','briefcase-business']].map(([key,label,icon]) => `<button type="button" class="${tab===key?'is-active':''}" onclick="BKDemoWorkspace.setTab('${key}')"><i data-lucide="${icon}"></i><span>${label}</span></button>`).join('')}
    </nav>`;
  }

  async function render() {
    if (!started || !root || !db) return;
    const [projects, assets, ideas, schedule] = await Promise.all([all('projects'),all('assets'),all('ideas'),all('schedule')]);
    projects.sort((a,b) => String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')));
    assets.sort((a,b) => String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
    ideas.sort((a,b) => String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
    schedule.sort((a,b) => String(a.date||'').localeCompare(String(b.date||'')));
    let content = '';
    if (tab === 'overview') content = overviewMarkup(projects, assets, ideas, schedule);
    if (tab === 'projects') content = projectsMarkup(projects, assets);
    if (tab === 'assets') content = assetsMarkup(assets, projects);
    if (tab === 'ideas') content = ideasMarkup(ideas);
    if (tab === 'schedule') content = scheduleMarkup(schedule);
    if (tab === 'portfolio') content = portfolioMarkup();
    root.innerHTML = headerMarkup() + `<main class="demo-workspace-content">${content}</main>`;
    window.lucide?.createIcons?.();
  }

  function overviewMarkup(projects, assets, ideas, schedule) {
    const running = projects.filter(p => p.status !== 'Selesai').length;
    return `<section class="demo-welcome-card"><div><span class="demo-section-kicker">YOUR PRIVATE WORKSPACE</span><h2>Mulai dari ide, akhiri dengan karya.</h2><p>Semua yang kamu coba di sini terpisah dari data tim. Buat project, kumpulkan aset, dan susun gagasanmu sendiri.</p><button type="button" class="demo-primary-btn" onclick="BKDemoWorkspace.setTab('projects')">Buka Projects <i data-lucide="arrow-up-right"></i></button></div><div class="demo-welcome-art"><span class="demo-art-shape demo-art-shape-a"></span><span class="demo-art-shape demo-art-shape-b"></span><span class="demo-art-shape demo-art-shape-c"></span><b>BK</b></div></section>
    <div class="demo-stat-grid"><article><span>PROJECTS</span><strong>${projects.length}</strong><small>${running} masih berjalan</small></article><article><span>MEDIA ASSETS</span><strong>${assets.length}</strong><small>Tersimpan lokal</small></article><article><span>GAGASAN</span><strong>${ideas.length}</strong><small>Catatan pribadi</small></article><article><span>AGENDA</span><strong>${schedule.length}</strong><small>Jadwal pribadi</small></article></div>
    <section class="demo-block"><div class="demo-block-head"><div><span class="demo-section-kicker">QUICK ACCESS</span><h3>Jelajahi Meja Kerja</h3></div></div><div class="demo-quick-grid"><button onclick="BKDemoWorkspace.setTab('projects')"><i data-lucide="folder-kanban"></i><b>Kelola Projects</b><small>Buat dan pantau proyek.</small></button><button onclick="BKDemoWorkspace.setTab('assets')"><i data-lucide="images"></i><b>Tambah Gallery</b><small>Simpan media lokal.</small></button><button onclick="BKDemoWorkspace.setTab('ideas')"><i data-lucide="lightbulb"></i><b>Tulis Gagasan</b><small>Catat dan tanggapi ide.</small></button><button onclick="BKDemoWorkspace.setTab('schedule')"><i data-lucide="calendar-days"></i><b>Atur Agenda</b><small>Susun jadwal sendiri.</small></button><button onclick="BKDemoWorkspace.setTab('portfolio')"><i data-lucide="briefcase-business"></i><b>Lihat Karya Tim</b><small>Jelajahi konten publik.</small></button></div></section>
    <section class="demo-block"><div class="demo-block-head"><div><span class="demo-section-kicker">RECENT PROJECTS</span><h3>Project terbaru</h3></div><button class="demo-text-btn" onclick="BKDemoWorkspace.setTab('projects')">Lihat semua</button></div>${projects.length ? `<div class="demo-project-grid">${projects.slice(0,3).map(projectCard).join('')}</div>` : emptyState('Belum ada project','Buat project pertamamu.')}</section>`;
  }

  function projectCard(project) {
    const assetsCountLabel = project.assetCount || '';
    const statusClass = project.status === 'Selesai' ? 'is-done' : project.status === 'Berjalan' ? 'is-running' : '';
    return `<article class="demo-project-card"><div class="demo-project-icon"><i data-lucide="folder-kanban"></i></div><div class="demo-project-meta"><span>${esc(project.type || 'Project')} · ${humanDate(project.createdAt)}</span><h4>${esc(project.name)}</h4><p>${esc(project.brief || 'Belum ada deskripsi.')}</p><div class="demo-project-foot"><span class="demo-project-status ${statusClass}">${esc(project.status || 'Draft')}</span><span>${assetsCountLabel ? `${assetsCountLabel} aset` : 'Sandbox lokal'}</span></div></div><div class="demo-project-card-actions"><select aria-label="Status project" onchange="BKDemoWorkspace.updateProjectStatus('${esc(project.id)}',this.value)"><option ${project.status==='Draft'?'selected':''}>Draft</option><option ${project.status==='Berjalan'?'selected':''}>Berjalan</option><option ${project.status==='Selesai'?'selected':''}>Selesai</option></select><button type="button" class="demo-icon-danger" title="Hapus project" onclick="BKDemoWorkspace.deleteProject('${esc(project.id)}')"><i data-lucide="trash-2"></i></button></div></article>`;
  }

  function projectsMarkup(projects, assets) {
    return `<section class="demo-block"><div class="demo-block-head"><div><span class="demo-section-kicker">PROJECT MANAGEMENT</span><h2>Projects</h2><p>Susun brief dan pantau progres proyek percobaanmu.</p></div><button class="demo-primary-btn" onclick="BKDemoWorkspace.toggleProjectForm()"><i data-lucide="plus"></i> Project baru</button></div>
      <form class="demo-form-card ${window.demoShowProjectForm?'':'hidden'}" id="demo-project-form" onsubmit="BKDemoWorkspace.createProject(event)"><div class="demo-form-grid"><label>Nama project<input name="name" maxlength="90" required placeholder="Contoh: Video profil komunitas"></label><label>Jenis project<select name="type"><option>Video</option><option>Desain</option><option>Kampanye</option><option>Konten Sosial Media</option><option>Lainnya</option></select></label><label class="demo-field-wide">Brief singkat<textarea name="brief" maxlength="700" rows="3" placeholder="Ceritakan tujuan project..."></textarea></label><label>Deadline<input type="date" name="deadline"></label></div><div class="demo-form-actions"><button type="button" class="demo-secondary-btn" onclick="BKDemoWorkspace.toggleProjectForm(false)">Batal</button><button type="submit" class="demo-primary-btn">Simpan project</button></div></form>
      ${projects.length ? `<div class="demo-project-grid">${projects.map(projectCard).join('')}</div>` : emptyState('Belum ada project','Buat project pertama di sandbox ini.')}</section>`;
  }

  function assetCard(asset) {
    let preview = '<div class="demo-asset-placeholder"><i data-lucide="file"></i><span>File</span></div>';
    const url = objectUrl(asset);
    if (String(asset.mime || '').startsWith('image/')) preview = `<img src="${url}" alt="${esc(asset.name)}" loading="lazy">`;
    else if (String(asset.mime || '').startsWith('video/')) preview = `<video src="${url}" controls preload="metadata"></video>`;
    else if (String(asset.mime || '').startsWith('audio/')) preview = `<div class="demo-audio-preview"><i data-lucide="audio-lines"></i><audio src="${url}" controls preload="metadata"></audio></div>`;
    return `<article class="demo-asset-card"><div class="demo-asset-preview">${preview}</div><div class="demo-asset-info"><strong>${esc(asset.name)}</strong><small>${esc(asset.mime || 'File')} · ${humanBytes(asset.size)}</small><small>${humanDate(asset.createdAt)}</small></div><button type="button" class="demo-icon-danger" onclick="BKDemoWorkspace.deleteAsset('${esc(asset.id)}')" aria-label="Hapus aset"><i data-lucide="trash-2"></i></button></article>`;
  }
  function objectUrl(asset) {
    if (!objects.has(asset.id)) objects.set(asset.id, URL.createObjectURL(asset.blob));
    return objects.get(asset.id);
  }
  function assetsMarkup(assets, projects) {
    return `<section class="demo-block"><div class="demo-block-head"><div><span class="demo-section-kicker">LOCAL ASSET LIBRARY</span><h2>Gallery</h2><p>Upload gambar, video, audio, atau dokumen. File tetap berada di browser perangkat ini.</p></div><label class="demo-primary-btn demo-file-pick"><i data-lucide="upload"></i> Tambah media<input type="file" accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx,.zip" multiple onchange="BKDemoWorkspace.uploadAssets(event)"></label></div>
      <div class="demo-storage-note"><i data-lucide="hard-drive"></i> Penyimpanan lokal browser · Maks. ${humanBytes(MAX_FILE_BYTES)} per file · Tidak menggunakan Google Drive tim.</div>
      ${assets.length ? `<div class="demo-asset-grid">${assets.map(assetCard).join('')}</div>` : emptyState('Gallery masih kosong','Tambahkan media pertama untuk mencoba Asset Library.')}</section>`;
  }

  function ideasMarkup(ideas) {
    return `<section class="demo-block"><div class="demo-block-head"><div><span class="demo-section-kicker">PERSONAL IDEA BOARD</span><h2>Ruang Gagasan</h2><p>Tempat menyimpan ide dan membuat diskusi simulasi secara pribadi.</p></div></div>
      <form class="demo-form-card" onsubmit="BKDemoWorkspace.createIdea(event)"><div class="demo-form-grid"><label>Judul<input name="title" maxlength="100" required placeholder="Judul ide atau agenda"></label><label>Kategori<select name="category"><option>Ide</option><option>Agenda</option><option>Rencana</option><option>Notulen</option></select></label><label class="demo-field-wide">Isi gagasan<textarea name="body" rows="3" maxlength="2500" placeholder="Tulis detail gagasan..." required></textarea></label></div><div class="demo-form-actions"><button type="submit" class="demo-primary-btn">＋ Simpan gagasan</button></div></form>
      ${ideas.length ? `<div class="demo-idea-list">${ideas.map(idea => `<article class="demo-idea-card"><div class="demo-idea-top"><span>${esc(idea.category || 'Ide')} · ${humanDate(idea.createdAt)}</span><button class="demo-icon-danger" onclick="BKDemoWorkspace.deleteIdea('${esc(idea.id)}')" aria-label="Hapus gagasan"><i data-lucide="trash-2"></i></button></div><h3>${esc(idea.title)}</h3><p>${esc(idea.body)}</p><div class="demo-local-comments">${(idea.comments||[]).map(comment => `<div class="demo-local-comment"><b>${esc(comment.name || 'Demo Guest')}</b><span>${esc(comment.text)}</span><small>${humanDate(comment.createdAt)}</small></div>`).join('')}</div><form class="demo-comment-form" onsubmit="BKDemoWorkspace.addIdeaComment(event,'${esc(idea.id)}')"><input name="comment" maxlength="500" required placeholder="Tambahkan komentar simulasi..."><button type="submit" aria-label="Kirim komentar"><i data-lucide="send"></i></button></form></article>`).join('')}</div>` : emptyState('Belum ada gagasan','Tambahkan ide untuk mencoba ruang diskusi.')}</section>`;
  }

  function scheduleMarkup(items) {
    return `<section class="demo-block"><div class="demo-block-head"><div><span class="demo-section-kicker">PERSONAL SCHEDULE</span><h2>Agenda</h2><p>Agenda ini hanya milik akun demo dan tidak tersambung ke jadwal pengurus.</p></div></div>
      <form class="demo-form-card" onsubmit="BKDemoWorkspace.createSchedule(event)"><div class="demo-form-grid"><label>Nama agenda<input name="title" required maxlength="100" placeholder="Contoh: Review konsep"></label><label>Tanggal<input name="date" type="date" required></label><label>Waktu<input name="time" type="time"></label><label>Catatan<input name="note" maxlength="250" placeholder="Opsional"></label></div><div class="demo-form-actions"><button type="submit" class="demo-primary-btn">＋ Tambah agenda</button></div></form>
      ${items.length ? `<div class="demo-schedule-list">${items.map(item => `<article><div class="demo-schedule-date"><b>${esc((item.date||'').slice(8,10) || '--')}</b><small>${esc((item.date||'').slice(5,7) || '--')}</small></div><div class="demo-schedule-info"><strong>${esc(item.title)}</strong><span>${humanDate(item.date)}${item.time ? ` · ${esc(item.time)}` : ''}</span>${item.note ? `<small>${esc(item.note)}</small>` : ''}</div><button class="demo-icon-danger" onclick="BKDemoWorkspace.deleteSchedule('${esc(item.id)}')"><i data-lucide="trash-2"></i></button></article>`).join('')}</div>` : emptyState('Belum ada agenda','Tambahkan jadwal percobaan.')}</section>`;
  }

  function emptyState(title, detail) { return `<div class="demo-empty-state"><span><i data-lucide="inbox"></i></span><strong>${esc(title)}</strong><p>${esc(detail)}</p></div>`; }

  function toggleProjectForm(show) {
    window.demoShowProjectForm = show === undefined ? !window.demoShowProjectForm : !!show;
    render();
  }
  async function createProject(event) {
    event.preventDefault();
    const form = event.currentTarget; const data = new FormData(form);
    const name = String(data.get('name')||'').trim();
    if (!name) return;
    await put('projects', { id:id('project'), name, type:String(data.get('type')||'Project'), brief:String(data.get('brief')||'').trim(), deadline:String(data.get('deadline')||''), status:'Draft', createdAt:nowIso(), updatedAt:nowIso() });
    window.demoShowProjectForm = false; await render(); toast('Project demo disimpan di perangkat ini.');
  }
  async function updateProjectStatus(projectId, status) {
    const projects = await all('projects'); const project = projects.find(item => item.id === projectId); if (!project) return;
    project.status = ['Draft','Berjalan','Selesai'].includes(status) ? status : 'Draft'; project.updatedAt = nowIso();
    await put('projects', project); await render();
  }
  async function deleteProject(projectId) {
    if (!confirm('Hapus project dari sandbox lokal ini? Aset Gallery tidak ikut terhapus.')) return;
    await remove('projects', projectId); await render(); toast('Project demo dihapus.');
  }
  async function uploadAssets(event) {
    const files = [...(event.target.files || [])]; event.target.value = '';
    if (!files.length) return;
    for (const file of files) {
      if (file.size <= 0 || file.size > MAX_FILE_BYTES) { toast(`${file.name}: ukuran maksimal ${humanBytes(MAX_FILE_BYTES)}.`); continue; }
      try {
        const estimate = await navigator.storage?.estimate?.();
        if (estimate?.quota && estimate.quota - estimate.usage < file.size * 1.15) { toast('Ruang penyimpanan browser tidak cukup untuk file ini.'); continue; }
        await put('assets', { id:id('asset'), name:file.name, mime:file.type || 'application/octet-stream', size:file.size, blob:file, createdAt:nowIso() });
      } catch (error) { toast(`Gagal menyimpan ${file.name}: ${error.message || 'penyimpanan lokal penuh'}`); }
    }
    await render();
  }
  async function deleteAsset(assetId) {
    if (!confirm('Hapus file ini dari Gallery lokal?')) return;
    const url = objects.get(assetId); if (url) { URL.revokeObjectURL(url); objects.delete(assetId); }
    await remove('assets', assetId); await render();
  }
  async function createIdea(event) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    const title = String(data.get('title')||'').trim(); const body = String(data.get('body')||'').trim();
    if (!title || !body) return;
    await put('ideas', { id:id('idea'), title, body, category:String(data.get('category')||'Ide'), comments:[], createdAt:nowIso() });
    await render(); toast('Gagasan demo disimpan secara lokal.');
  }
  async function addIdeaComment(event, ideaId) {
    event.preventDefault(); const text = String(new FormData(event.currentTarget).get('comment')||'').trim(); if (!text) return;
    const ideas = await all('ideas'); const idea = ideas.find(item => item.id === ideaId); if (!idea) return;
    idea.comments = Array.isArray(idea.comments) ? idea.comments : [];
    idea.comments.push({ id:id('comment'), name:window.BK_CURRENT_USER?.name || 'Demo Guest', text:text.slice(0,500), createdAt:nowIso() });
    await put('ideas', idea); await render();
  }
  async function deleteIdea(ideaId) {
    if (!confirm('Hapus gagasan dan komentar lokal ini?')) return;
    await remove('ideas', ideaId); await render();
  }
  async function createSchedule(event) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    const title = String(data.get('title')||'').trim(); const date = String(data.get('date')||''); if (!title || !date) return;
    await put('schedule', { id:id('event'), title, date, time:String(data.get('time')||''), note:String(data.get('note')||''), createdAt:nowIso() });
    await render(); toast('Agenda demo ditambahkan.');
  }
  async function deleteSchedule(eventId) { await remove('schedule', eventId); await render(); }

  function renderSettings() {
    if (!settingsRoot || !window.BK_CURRENT_USER?.isDemo) return;
    const expiry = window.BK_CURRENT_USER.demoExpiresAt;
    const expires = expiry ? expiry.toLocaleString('id-ID', {dateStyle:'medium',timeStyle:'short'}) : 'Tidak diketahui';
    settingsRoot.classList.remove('hidden');
    document.getElementById('view-settings')?.classList.add('demo-settings-only');
    settingsRoot.innerHTML = `<div class="demo-settings-shell"><div class="demo-settings-head"><div><span class="demo-section-kicker">PORTFOLIO ACCESS</span><h1>Pengaturan Demo</h1><p>Akun ini hanya memiliki ruang percobaan pribadi.</p></div><button type="button" class="demo-secondary-btn" onclick="showView('home')">Kembali ke Meja Kerja</button></div>
      <section class="demo-settings-card"><span class="demo-local-pill"><i></i> ACTIVE DEMO</span><h2>${esc(window.BK_CURRENT_USER.name || 'Demo Guest')}</h2><p>ID: <code>${esc(window.BK_CURRENT_USER.id || '')}</code></p><p>Masa akses berakhir: <strong>${esc(expires)}</strong></p><p class="demo-settings-note">Project, file, gagasan, komentar, dan agenda tersimpan di browser perangkat ini. Akun demo tidak memiliki akses ke Chat Tim, Japri, data Operator Only, Drive internal, atau pengaturan workspace.</p></section>
      <section class="demo-settings-card"><h3>Ganti password</h3><div class="field"><label for="profile-newpass">Password baru</label><input type="password" id="profile-newpass" autocomplete="new-password"></div><div class="field"><label for="profile-newpass-confirm">Konfirmasi password</label><input type="password" id="profile-newpass-confirm" autocomplete="new-password"></div><button class="demo-primary-btn" type="button" onclick="changePassword()">Simpan password baru</button></section>
      <section class="demo-settings-card demo-danger-zone"><h3>Data lokal perangkat ini</h3><p>Menghapus data sandbox hanya menghapus percobaan pada browser ini. Tidak memengaruhi workspace tim.</p><button type="button" class="demo-danger-btn" onclick="BKDemoWorkspace.clearLocalData()">Hapus seluruh data sandbox lokal</button></section>
      <button type="button" class="btn btn-danger" onclick="doLogout()">Keluar dari akun demo</button></div>`;
  }

  async function clearLocalData() {
    if (!confirm('Hapus semua project, aset, gagasan, komentar, dan agenda yang tersimpan di perangkat ini? Tindakan ini tidak bisa dibatalkan.')) return;
    for (const store of ['projects','assets','ideas','schedule']) await clearStore(store);
    objects.forEach(url => URL.revokeObjectURL(url)); objects.clear();
    await render(); toast('Seluruh data sandbox lokal sudah dihapus.');
  }

  function toast(message) { if (typeof window.showToast === 'function') window.showToast(message); else console.info(message); }

  window.BKDemoWorkspace = {
    start, stop, render, renderSettings, setTab, toggleProjectForm, createProject,
    updateProjectStatus, deleteProject, uploadAssets, deleteAsset, createIdea,
    addIdeaComment, deleteIdea, createSchedule, deleteSchedule, clearLocalData, refreshPortfolio
  };
})();
