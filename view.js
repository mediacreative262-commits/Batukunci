/* BATU-KUNCI-VIEW-4 */
/* Public/read-only UI. Workspace logic stays in app.html/app.js. */

const firebaseConfig = {
  apiKey: "AIzaSyBoAiVpGp_QBa_FQYOQefflFwqKv8Pbry0",
  authDomain: "mediacreativeut262b.firebaseapp.com",
  projectId: "mediacreativeut262b",
  storageBucket: "mediacreativeut262b.firebasestorage.app",
  messagingSenderId: "263094318099",
  appId: "1:263094318099:web:363c0cd981b82060cebbe6",
};
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

let viewExpandedId = null;
let projectsFirstLoadDone = false;
let activeAlbumId = null;
let projectFilter = 'all';
let projectSearch = '';
let PUBLIC_IDEAS = [];
let publicIdeasLoaded = false;
const PUBLIC_IDEA_COMMENTS = {};
const PUBLIC_IDEA_COMMENT_UNSUBS = {};
const PUBLIC_IDEA_COMMENT_OPEN = new Set();

/* ---------- Theme ---------- */
function initTheme() {
  let saved = null, savedSkin = null;
  try {
    saved = localStorage.getItem('bk-theme');
    savedSkin = localStorage.getItem('bk-skin');
  } catch (e) {}
  const theme = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const skin = ['original','horror','cool','rich','genz','futuristic','limepurple'].includes(savedSkin) ? savedSkin : 'original';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-skin', skin);
}
function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('bk-theme', next); } catch (e) {}
}
initTheme();

// Theme skin is workspace-wide. Color mode remains a local preference.
db.collection('workspaceSettings').doc('appearance').onSnapshot(doc => {
  const skin = doc.exists ? (doc.data()?.skin || 'original') : 'original';
  const valid = ['original','cool','rich','limepurple'];
  const next = valid.includes(skin) ? skin : 'original';
  document.documentElement.setAttribute('data-skin', next);
  try { localStorage.setItem('bk-skin', next); } catch (_) {}
}, error => console.warn('Public workspace appearance unavailable:', error));

function projectAuthorLine(project) {
  const author = TEAM.find(user => user.id === project.createdBy);
  const name = project.createdByName || author?.name || '';
  const division = project.createdByDivision || author?.divisi || '';
  if (!name) return '';
  return `<div class="view-project-author">CC: ${esc(name)}${division ? ` · ${esc(division)}` : ''}</div>`;
}

/* ---------- Live data ---------- */
db.collection('users').get().then(snap => {
  TEAM = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  renderViewHome();
}).catch(e => console.error('load users', e));

db.collection('albums').get().then(snap => {
  ALBUMS = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  renderViewGallery();
}).catch(e => console.error('load albums', e));

db.collection('projects').where('visibility', '==', 'public').onSnapshot(snap => {
  PROJECTS = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  projectsFirstLoadDone = true;
  const update = document.getElementById('view-last-update');
  if (update) update.textContent = 'Baru diperbarui';
  renderViewHome();
}, e => {
  console.error('projects listener', e);
  projectsFirstLoadDone = true;
  const list = document.getElementById('view-project-list');
  if (list) list.innerHTML = `<div class="empty-state"><p>Project belum bisa dimuat. Coba refresh halaman.</p></div>`;
});

db.collection('ideas').where('visibility', '==', 'public').onSnapshot(snap => {
  PUBLIC_IDEAS = snap.docs.map(doc => ({ id: doc.id, ...doc.data() })).sort((a, b) => {
    const ta = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0;
    const tb = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0;
    return tb - ta;
  });
  publicIdeasLoaded = true;
  renderPublicIdeas();
}, error => {
  console.warn('public ideas listener', error);
  const list = document.getElementById('view-ideas-list');
  if (list) list.innerHTML = '<div class="view-empty-card"><strong>Gagasan belum bisa dimuat</strong><p>Konten publik akan muncul setelah izin Firestore tersedia.</p></div>';
});

db.collection('gallery').onSnapshot(snap => {
  GALLERY = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  renderViewGallery();
}, e => {
  console.error('gallery listener', e);
  const wrap = document.getElementById('album-carousel');
  const emptyEl = document.getElementById('view-gallery-empty');
  document.getElementById('album-carousel-view')?.classList.remove('hidden');
  emptyEl?.classList.add('hidden');
  if (wrap) wrap.innerHTML = `<div class="view-empty-card"><strong>Gallery belum bisa dimuat</strong><p>Periksa koneksi lalu muat ulang halaman. Daftar proyek tetap bisa diakses.</p></div>`;
});

/* ---------- Projects ---------- */
function renderViewHome() {
  const statProjects = document.getElementById('view-stat-projects');
  const statProcess = document.getElementById('view-stat-process');
  if (statProjects) statProjects.textContent = PROJECTS.filter(p => p.status !== 'selesai').length;
  if (statProcess) statProcess.textContent = PROJECTS.filter(p => p.status === 'proses').length;

  const list = document.getElementById('view-project-list');
  if (!list) return;

  if (!projectsFirstLoadDone) {
    list.innerHTML = Array.from({ length: 4 }).map(() => `
      <div class="view-project-card skeleton-card">
        <div class="skeleton-line w-35"></div><div class="skeleton-line w-80"></div><div class="skeleton-line w-55"></div>
      </div>`).join('');
    return;
  }

  const labels = { belum: 'Belum mulai', proses: 'Sedang proses', selesai: 'Selesai' };
  const statusProgress = { belum: 12, proses: 58, selesai: 100 };
  const active = PROJECTS.filter(p => p.status !== 'selesai');
  const filtered = active.filter(p => {
    const statusOk = projectFilter === 'all' || p.status === projectFilter;
    const haystack = `${p.nama || ''} ${p.brief || ''} ${p.tag || ''}`.toLowerCase();
    return statusOk && (!projectSearch || haystack.includes(projectSearch));
  });

  if (active.length === 0) {
    list.innerHTML = `<div class="view-empty-card"><div class="empty-icon">✓</div><strong>Belum ada project aktif</strong><p>Ruang ini akan otomatis menampilkan project baru saat tim mulai bekerja.</p></div>`;
    return;
  }
  if (filtered.length === 0) {
    list.innerHTML = `<div class="view-empty-card"><div class="empty-icon">⌕</div><strong>Project tidak ditemukan</strong><p>Coba ubah kata pencarian atau filter status.</p><button class="view-clear-filter" onclick="clearProjectFilter()">Reset filter</button></div>`;
    return;
  }

  list.innerHTML = filtered.map((p, index) => {
    const assignedUsers = (p.assignedTo || []).map(id => findUser(id)).filter(Boolean);
    const names = assignedUsers.map(u => u.name).filter(Boolean);
    const isExpanded = viewExpandedId === p.id;
    const progress = statusProgress[p.status] ?? 20;
    const dLeft = p.deadline ? daysUntil(p.deadline) : null;
    const urgent = p.deadline && p.status !== 'selesai' && dLeft <= 3;

    let detail = '';
    if (isExpanded) {
      const asetList = p.aset || [];
      const asetHtml = asetList.length === 0
        ? `<div class="aset-empty">Belum ada aset yang dipublikasikan.</div>`
        : asetList.map(a => {
            const url = driveEmbedUrl(a.link);
            const video = mediaKind(a) === 'video';
            const ratio = mediaAspectRatio(a);
            const imageUrl = drivePreviewImageUrl(a.link, 1600) || (/^https?:\/\//i.test(String(a.link || '')) ? a.link : '');
            const preview = video ? (isDirectVideoUrl(a.link) ? `<video class="bk-video-player" data-video-autoplay="1" autoplay muted loop controls playsinline webkit-playsinline preload="metadata" src="${esc(a.link)}"></video>` : `<div class="bk-video-shell ${mediaIsPortrait(a) ? 'is-portrait' : ''}" style="--bk-media-ratio:${esc(ratio)}"><iframe data-video-preview="1" data-src="${esc(driveVideoPreviewUrl(a.link) || url || '')}" loading="lazy" allow="autoplay; fullscreen" title="${esc(a.label || 'Video preview')}"></iframe><button class="bk-video-full" type="button" onclick="window.open('${escJs(a.link)}','_blank','noopener')">▶ Tonton penuh</button></div>`) : (imageUrl ? `<img class="aset-preview-media" src="${esc(imageUrl)}" alt="${esc(a.label || 'Preview aset')}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<div class="aset-missing">Preview tidak tersedia.</div>');
            return `<div class="aset-preview ${video ? 'aset-preview-video' : ''}"><div class="aset-preview-label">${esc(a.label || 'Aset')}${video ? ' · VIDEO' : ''}</div>${preview}</div>`;
          }).join('');
      detail = `<div class="project-detail" onclick="event.stopPropagation()">
        <div class="project-detail-grid">
          <div>
            <span class="detail-label">Brief</span>
            <div class="project-brief">${esc(p.brief || 'Belum ada brief.')}</div>
          </div>
          <div>
            <span class="detail-label">Tim</span>
            <div class="detail-team">${names.length ? names.map(esc).join('<span>·</span>') : 'Belum ditentukan'}</div>
          </div>
        </div>
        ${asetList.length ? `<div class="detail-assets"><span class="detail-label">Aset</span>${asetHtml}</div>` : ''}
      </div>`;
    }

    return `<article class="view-project-card ${isExpanded ? 'is-open' : ''}" data-project-id="${esc(p.id)}" style="--delay:${Math.min(index * 45, 180)}ms">
      <button class="project-card-button" type="button" onclick="toggleViewExpand('${escJs(p.id)}')" aria-expanded="${isExpanded}">
        <div class="project-card-main">
          <div class="project-card-kicker"><span>${String(index + 1).padStart(2,'0')}</span>${p.tag ? `<b>#${esc(p.tag)}</b>` : '<b>MEDIA KREATIF</b>'}</div>
          <h3 class="project-name">${esc(p.nama || 'Untitled project')}</h3>
          <div class="project-card-meta">
            <span class="status-chip status-${esc(p.status)}"><i></i>${labels[p.status] || esc(p.status || 'Status')}</span>
            <span class="deadline-tag ${urgent ? 'urgent' : ''}">${p.deadline ? `${esc(formatTanggal(p.deadline))}${urgent ? ` · ${dLeft <= 0 ? 'deadline' : dLeft + ' hari'}` : ''}` : 'Tanpa deadline'}</span>
          </div>
        </div>
        <div class="project-card-side">
          <div class="view-avatars">${assignedUsers.slice(0,3).map(u => avatarHtml(u)).join('')}${assignedUsers.length > 3 ? `<span class="avatar avatar-more">+${assignedUsers.length - 3}</span>` : ''}</div>
          <span class="expand-icon" aria-hidden="true">${isExpanded ? '−' : '+'}</span>
        </div>
      </button>
      <div class="progress-line"><span style="width:${progress}%"></span></div>
      <div class="progress-caption"><span>${progress}% progress indikatif</span><span>${names.length ? names.length + ' anggota' : 'Belum ada anggota'}</span></div>
      ${projectAuthorLine(p)}
      ${detail}
    </article>`;
  }).join('');
  window.BKVideoPreview?.mount?.(list);
}

function toggleViewExpand(id) {
  viewExpandedId = viewExpandedId === id ? null : id;
  renderViewHome();
  if (viewExpandedId) {
    requestAnimationFrame(() => document.querySelector(`[data-project-id="${cssEscape(viewExpandedId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }
}

function clearProjectFilter() {
  projectSearch = '';
  projectFilter = 'all';
  const input = document.getElementById('view-project-search');
  if (input) input.value = '';
  document.querySelectorAll('.view-filter button').forEach(b => b.classList.toggle('is-active', b.dataset.filter === 'all'));
  renderViewHome();
}

/* ---------- Public ideas and public comment threads (read-only) ---------- */
function publicIdeaCommentTime(value) {
  if (!value) return 'Baru saja';
  const date = value.toDate ? value.toDate() : new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Baru saja';
  return date.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function publicIdeaCommentsHtml(idea) {
  const id = window.BKIdeaUtils.escapeHtml(idea.id);
  const expanded = PUBLIC_IDEA_COMMENT_OPEN.has(idea.id);
  const state = PUBLIC_IDEA_COMMENTS[idea.id];
  const count = Array.isArray(state?.items) ? state.items.length : null;
  const comments = Array.isArray(state?.items) ? state.items : [];
  const thread = state?.error
    ? `<div class="idea-comments-state is-error">${window.BKIdeaUtils.escapeHtml(state.error)}</div>`
    : !state || state.items === null
      ? '<div class="idea-comments-state">Buka untuk melihat diskusi.</div>'
      : !comments.length
        ? '<div class="idea-comments-state">Belum ada komentar.</div>'
        : comments.map(comment => `<article class="idea-comment"><div class="idea-comment-main"><div class="idea-comment-meta"><strong>${window.BKIdeaUtils.escapeHtml(comment.createdByName || 'Anggota')}${comment.createdByDivision ? ` <span>· ${window.BKIdeaUtils.escapeHtml(comment.createdByDivision)}</span>` : ''}</strong><time>${window.BKIdeaUtils.escapeHtml(publicIdeaCommentTime(comment.createdAt))}</time></div><p>${window.BKIdeaUtils.escapeHtml(comment.body || '')}</p></div></article>`).join('');
  return `<section class="idea-comments is-public-comments"><button type="button" class="idea-comments-toggle" data-public-idea-comments-toggle="${id}" aria-expanded="${expanded}"><span>💬 Komentar${count !== null ? ` (${count === 50 ? '50+' : count})` : ''}</span><span aria-hidden="true">${expanded ? '⌃' : '⌄'}</span></button>${expanded ? `<div class="idea-comments-panel"><div class="idea-comments-thread">${thread}</div><p class="view-idea-poll-note">Diskusi ini berasal dari anggota tim Batu Kunci.</p></div>` : ''}</section>`;
}
function watchPublicIdeaComments(ideaId) {
  if (PUBLIC_IDEA_COMMENT_UNSUBS[ideaId]) return;
  if (!PUBLIC_IDEA_COMMENTS[ideaId]) PUBLIC_IDEA_COMMENTS[ideaId] = { items: null, error: '' };
  PUBLIC_IDEA_COMMENT_UNSUBS[ideaId] = db.collection('ideas').doc(ideaId).collection('comments')
    .orderBy('createdAt', 'desc').limit(50).onSnapshot(snapshot => {
      PUBLIC_IDEA_COMMENTS[ideaId] = {
        items: snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).reverse(),
        error: ''
      };
      renderPublicIdeas();
    }, error => {
      console.warn('public idea comments', ideaId, error);
      PUBLIC_IDEA_COMMENTS[ideaId] = { items: [], error: 'Komentar belum bisa dimuat.' };
      renderPublicIdeas();
    });
}
function stopPublicIdeaCommentWatch(ideaId) {
  if (PUBLIC_IDEA_COMMENT_UNSUBS[ideaId]) {
    try { PUBLIC_IDEA_COMMENT_UNSUBS[ideaId](); } catch (_) {}
    delete PUBLIC_IDEA_COMMENT_UNSUBS[ideaId];
  }
}
function renderPublicIdeas() {
  const list = document.getElementById('view-ideas-list');
  if (!list) return;
  if (!publicIdeasLoaded) return;
  const validIds = new Set(PUBLIC_IDEAS.map(idea => idea.id));
  Object.keys(PUBLIC_IDEA_COMMENT_UNSUBS).forEach(id => {
    if (!validIds.has(id)) stopPublicIdeaCommentWatch(id);
  });
  [...PUBLIC_IDEA_COMMENT_OPEN].forEach(id => {
    if (!validIds.has(id)) PUBLIC_IDEA_COMMENT_OPEN.delete(id);
  });
  if (!PUBLIC_IDEAS.length) {
    list.innerHTML = '<div class="view-empty-card"><strong>Belum ada gagasan yang dipublikasikan</strong><p>Gagasan publik akan tampil di sini saat tim membagikannya.</p></div>';
    return;
  }
  const labels = { idea: 'Ide', agenda: 'Agenda', plan: 'Rencana', minutes: 'Notulen' };
  list.innerHTML = PUBLIC_IDEAS.map(idea => {
    const author = idea.createdByName || idea.createdBy || 'Tim Media Creative';
    const poll = idea.poll?.enabled ? `<section class="idea-poll"><div class="idea-poll-head"><span>▥ Polling</span><small>Voting melalui workspace operator</small></div><h4>${window.BKIdeaUtils.escapeHtml(idea.poll.question || 'Pendapat tim?')}</h4><div class="idea-poll-options">${(idea.poll.options || []).map(option => `<div class="idea-poll-option">${option.imageUrl ? `<img src="${window.BKIdeaUtils.escapeHtml(option.imageUrl)}" alt="" loading="lazy">` : ''}<span class="idea-poll-option-text">${window.BKIdeaUtils.escapeHtml(option.text || 'Pilihan')}</span></div>`).join('')}</div><p class="view-idea-poll-note">Polling ini tersedia untuk anggota aktif melalui Operator View.</p></section>` : '';
    return `<article class="view-idea-card"><div class="idea-card-head"><div class="idea-card-tags"><span class="idea-category-tag">${window.BKIdeaUtils.escapeHtml(labels[idea.category] || 'Catatan')}</span><span class="idea-division-tag">${window.BKIdeaUtils.escapeHtml(idea.division || 'Lintas Divisi')}</span></div><span class="idea-visibility-tag is-public">◎ Public</span></div><h3>${window.BKIdeaUtils.escapeHtml(idea.title || 'Tanpa judul')}</h3><div class="idea-author-line">${window.BKIdeaUtils.escapeHtml(author)}${idea.createdByDivision ? ` · ${window.BKIdeaUtils.escapeHtml(idea.createdByDivision)}` : ''}${idea.createdAt ? ` · ${window.BKIdeaUtils.formatDate(idea.createdAt)}` : ''}</div><div class="idea-content">${window.BKIdeaUtils.sanitizeHtml(idea.contentHtml || window.BKIdeaUtils.escapeHtml(idea.contentText || ''))}</div>${poll}${publicIdeaCommentsHtml(idea)}</article>`;
  }).join('');
  window.BKUI?.refreshIcons?.();
}
const publicIdeasList = document.getElementById('view-ideas-list');
if (publicIdeasList) {
  publicIdeasList.addEventListener('click', event => {
    const button = event.target.closest('[data-public-idea-comments-toggle]');
    if (!button) return;
    const ideaId = button.dataset.publicIdeaCommentsToggle;
    if (PUBLIC_IDEA_COMMENT_OPEN.has(ideaId)) {
      PUBLIC_IDEA_COMMENT_OPEN.delete(ideaId);
      stopPublicIdeaCommentWatch(ideaId);
    } else {
      PUBLIC_IDEA_COMMENT_OPEN.add(ideaId);
      watchPublicIdeaComments(ideaId);
    }
    renderPublicIdeas();
  });
}

/* ---------- Gallery ---------- */
function renderViewGallery() {
  const statAlbums = document.getElementById('view-stat-albums');
  if (statAlbums) statAlbums.textContent = ALBUMS.length;
  if (activeAlbumId !== null) { renderAlbumDetail(); return; }

  const wrap = document.getElementById('album-carousel');
  const emptyEl = document.getElementById('view-gallery-empty');
  if (!wrap || !emptyEl) return;

  try {
    const groups = [...ALBUMS.map(a => ({ id: a.id, nama: a.nama })), { id: '', nama: 'Lainnya' }]
      .map(g => ({ ...g, items: GALLERY.filter(it => (it.albumId || '') === g.id) }))
      .filter(g => g.items.length > 0);

    document.getElementById('album-carousel-view').classList.toggle('hidden', groups.length === 0);
    emptyEl.classList.toggle('hidden', groups.length !== 0);
    if (groups.length === 0) { wrap.innerHTML = ''; return; }

    wrap.innerHTML = groups.map((g, index) => {
      const cover = driveImageUrl(g.items[0].link, 700);
      const date = g.items.map(x => x.createdAt?.toDate ? x.createdAt.toDate() : null).filter(Boolean).sort((a,b) => b-a)[0];
      return `<button class="album-card" type="button" onclick="openAlbum('${escJs(g.id)}')" style="--delay:${Math.min(index * 55, 220)}ms">
        <span class="album-cover">${cover ? `<img src="${cover}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="album-placeholder">▧</span>'}<span class="album-open">Buka album <b>↗</b></span></span>
        <span class="album-card-copy"><strong>${esc(g.nama)}</strong><small>${g.items.length} item${date ? ` · ${date.toLocaleDateString('id-ID',{month:'short',year:'numeric'})}` : ''}</small></span>
      </button>`;
    }).join('');
  } catch (err) {
    console.error('renderViewGallery error:', err);
    emptyEl.classList.add('hidden');
    document.getElementById('album-carousel-view').classList.remove('hidden');
    wrap.innerHTML = `<div class="view-empty-card"><strong>Gallery belum bisa ditampilkan</strong><p>${esc(err.message)}</p></div>`;
  }
}

function openAlbum(id) {
  const carouselView = document.getElementById('album-carousel-view');
  const emptyView = document.getElementById('view-gallery-empty');
  const detailView = document.getElementById('album-detail-view');
  const grid = document.getElementById('album-detail-grid');
  if (!carouselView || !detailView || !grid) {
    console.error('Gallery detail container is incomplete.');
    return;
  }

  activeAlbumId = String(id ?? '');
  carouselView.classList.add('hidden');
  emptyView?.classList.add('hidden');
  detailView.classList.remove('hidden');

  try {
    renderAlbumDetail();
  } catch (err) {
    console.error('openAlbum render failed:', err);
    grid.innerHTML = `<div class="view-empty-card"><strong>Album belum bisa ditampilkan</strong><p>Terjadi kendala saat membuka album. Coba kembali ke daftar album.</p><button class="view-clear-filter" type="button" onclick="closeAlbum()">Kembali ke semua album</button></div>`;
  }

  // Scroll only after the detail panel has been painted. scroll-padding-top
  // in device-responsive.css keeps the sticky header from covering its title.
  requestAnimationFrame(() => {
    const target = document.getElementById('album-detail-view');
    if (!target) return;
    try {
      target.scrollIntoView({
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start'
      });
    } catch (_) {
      window.scrollTo(0, Math.max(0, target.getBoundingClientRect().top + window.scrollY - 84));
    }
  });
}

function closeAlbum() {
  activeAlbumId = null;
  document.getElementById('album-detail-view')?.classList.add('hidden');
  renderViewGallery();
}

function renderAlbumDetail() {
  const title = document.getElementById('album-detail-title');
  const grid = document.getElementById('album-detail-grid');
  if (!grid) return;

  try {
    const albums = Array.isArray(ALBUMS) ? ALBUMS : [];
    const gallery = Array.isArray(GALLERY) ? GALLERY : [];
    const normalizedId = String(activeAlbumId ?? '');
    const album = albums.find(a => String(a.id ?? '') === normalizedId) || { nama: normalizedId ? 'Album' : 'Lainnya' };
    const items = gallery.filter(item => String(item?.albumId ?? '') === normalizedId);
    if (title) title.textContent = album.nama || 'Album';

    if (!items.length) {
      grid.innerHTML = `<div class="view-empty-card"><strong>Belum ada dokumentasi di album ini</strong><p>Konten album mungkin baru saja dipindahkan atau belum dipublikasikan.</p><button class="view-clear-filter" type="button" onclick="closeAlbum()">Kembali ke semua album</button></div>`;
      return;
    }

    grid.innerHTML = items.map((g, index) => {
      const image = driveImageUrl(g.link, 1000);
      const embed = driveEmbedUrl(g.link);
      const video = mediaKind(g) === 'video';
      if (video) return `<div class="gallery-item gallery-item-video" style="--delay:${Math.min(index * 35, 200)}ms">
        ${isDirectVideoUrl(g.link) ? `<video class="bk-video-player" data-video-autoplay="1" autoplay muted loop controls playsinline webkit-playsinline preload="metadata" src="${esc(g.link)}"></video>` : `<div class="bk-video-shell ${mediaIsPortrait(g) ? 'is-portrait' : ''}" style="--bk-media-ratio:${esc(mediaAspectRatio(g))}"><iframe data-video-preview="1" data-src="${esc(driveVideoPreviewUrl(g.link) || embed || '')}" loading="lazy" allow="autoplay; fullscreen" title="${esc(g.label || 'Video dokumentasi')}"></iframe><button class="bk-video-full" type="button" onclick="window.open('${esc(g.link)}','_blank','noopener')">▶ Tonton penuh</button></div>`}
        <span class="gallery-item-label"><b>${esc(g.label || 'Video')}</b><i>▶</i></span></div>`;
      return `<button class="gallery-item" type="button" onclick="openLightbox('${escJs(image || '')}','${escJs(g.label || album.nama || 'Foto')}')" style="--delay:${Math.min(index * 35, 200)}ms">
        ${image ? `<img src="${image}" alt="${esc(g.label || 'Foto')}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.closest('.gallery-item').classList.add('image-failed');this.remove()">` : (embed ? `<iframe src="${embed}" loading="lazy" title="${esc(g.label || 'Preview')}" allowfullscreen></iframe>` : '<div class="gallery-placeholder">Preview tidak tersedia</div>')}
        <span class="gallery-item-label"><b>${esc(g.label || 'Tanpa judul')}</b><i>↗</i></span>
      </button>`;
    }).join('');

    try { window.BKVideoPreview?.mount?.(grid); } catch (previewError) { console.warn('video preview unavailable', previewError); }
  } catch (err) {
    console.error('renderAlbumDetail error:', err);
    grid.innerHTML = `<div class="view-empty-card"><strong>Album belum bisa ditampilkan</strong><p>Terjadi kendala saat memuat dokumentasi. Coba kembali ke semua album lalu buka lagi.</p><button class="view-clear-filter" type="button" onclick="closeAlbum()">Kembali ke semua album</button></div>`;
  }
}

/* ---------- Lightbox ---------- */
function openLightbox(src, label) {
  if (!src) return;
  const box = document.getElementById('view-lightbox');
  const img = document.getElementById('view-lightbox-img');
  const text = document.getElementById('view-lightbox-label');
  if (!box || !img) return;
  img.src = src;
  img.alt = label || 'Preview';
  if (text) text.textContent = label || '';
  box.classList.remove('hidden');
  box.setAttribute('aria-hidden','false');
  document.body.classList.add('lightbox-open');
}
function closeLightbox() {
  const box = document.getElementById('view-lightbox');
  const img = document.getElementById('view-lightbox-img');
  if (!box) return;
  box.classList.add('hidden');
  box.setAttribute('aria-hidden','true');
  if (img) img.removeAttribute('src');
  document.body.classList.remove('lightbox-open');
}

/* ---------- UI events ---------- */
document.addEventListener('DOMContentLoaded', () => {
  const search = document.getElementById('view-project-search');
  search?.addEventListener('input', e => {
    projectSearch = e.target.value.trim().toLowerCase();
    renderViewHome();
  });
  document.querySelectorAll('.view-filter button').forEach(btn => btn.addEventListener('click', () => {
    projectFilter = btn.dataset.filter || 'all';
    document.querySelectorAll('.view-filter button').forEach(b => b.classList.toggle('is-active', b === btn));
    renderViewHome();
  }));
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeLightbox();
    if (activeAlbumId !== null) closeAlbum();
  }
});

function esc(s) {
  const d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML;
}
function escJs(s) {
  return String(s == null ? '' : s).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\n/g,'\\n').replace(/\r/g,'\\r');
}
function cssEscape(s) {
  if (window.CSS?.escape) return CSS.escape(String(s));
  return String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}
