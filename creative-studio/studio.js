/* Creative Studio page bootstrap. Keeps the main Batu Kunci app unloaded. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  function showFatal(message) {
    const boot = $('boot-screen');
    if (!boot) return;
    boot.innerHTML = `<div class="boot-mark is-error"><i data-lucide="alert-triangle"></i></div><p class="eyebrow">CREATIVE STUDIO</p><h1>Tidak dapat membuka workspace</h1><p class="boot-error">${window.BKStudioCore?.escapeHTML ? window.BKStudioCore.escapeHTML(message) : String(message).replace(/[&<>"']/g, '')}</p><a class="button-primary boot-back" href="../app.html">Kembali ke Batu Kunci</a>`;
    window.lucide?.createIcons?.();
  }
  function projectDate(project) {
    const stamp = project.updatedAt?.toDate?.() || project.createdAt?.toDate?.();
    return stamp ? stamp.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Project workspace';
  }
  function showProjectPicker(projects) {
    const picker = $('project-picker'); const grid = $('project-picker-grid');
    if (!picker || !grid) throw new Error('Komponen pemilih project tidak ditemukan. Perbarui file studio.html.');
    $('boot-screen')?.remove();
    picker.hidden = false;
    if (!projects.length) {
      grid.innerHTML = '<div class="empty-state"><strong>Belum ada project</strong><span>Buat project melalui menu Project di Batu Kunci, lalu buka kembali Creative Studio.</span></div>';
      return;
    }
    grid.innerHTML = projects.map(project => {
      const name = window.BKStudioCore.escapeHTML(project.nama || 'Untitled Project');
      const brief = window.BKStudioCore.escapeHTML(project.brief || 'Belum ada brief untuk project ini.');
      const status = window.BKStudioCore.escapeHTML(project.status || 'baru');
      const visibility = project.visibility === 'operator' ? 'Internal' : 'Workspace';
      return `<a class="project-picker-card" href="?project=${encodeURIComponent(project.id)}"><span class="picker-card-icon"><i data-lucide="clapperboard"></i></span><span class="picker-card-meta"><b>${name}</b><small>${brief}</small><em>${visibility} · ${status} · ${projectDate(project)}</em></span><i class="picker-card-arrow" data-lucide="arrow-up-right"></i></a>`;
    }).join('');
    window.lucide?.createIcons?.();
  }
  async function openProject(projectId, session) {
    const db = window.BKStudioCore.db;
    const projectSnap = await db.collection('projects').doc(projectId).get();
    if (!projectSnap.exists) throw new Error('Project tidak ditemukan atau sudah dihapus.');
    const project = { id: projectSnap.id, ...projectSnap.data() };
    const driveSnapshot = await db.collection('driveAccounts').get();
    const driveAccounts = driveSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    const title = project.nama || 'Untitled Project';
    $('project-title').textContent = title;
    $('project-heading-title').textContent = title;
    $('project-brief').textContent = project.brief || 'Belum ada brief untuk project ini.';
    $('project-deadline').textContent = project.deadline
      ? `DEADLINE · ${new Date(`${project.deadline}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}`
      : 'DEADLINE · BELUM DIATUR';
    $('project-meta').textContent = [project.tag ? `#${project.tag}` : '', project.visibility === 'operator' ? 'Project internal' : 'Project workspace', project.status ? `Status: ${project.status}` : ''].filter(Boolean).join(' · ');
    $('user-name').textContent = session.profile.name;
    $('user-avatar').textContent = (session.profile.name || 'BK').split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
    if (session.profile.photo) $('user-avatar').innerHTML = `<img src="${window.BKStudioCore.escapeHTML(session.profile.photo)}" alt="" referrerpolicy="no-referrer">`;
    const context = { projectId, project, profile: session.profile, driveAccounts };
    window.BKStudioAssets.init(context);
    window.BKStudioTimeline.init(context);
    window.BKStudioCollaboration.init(context);
    $('studio-app').hidden = false;
    $('boot-screen')?.remove();
    window.lucide?.createIcons?.();
  }
  async function boot() {
    try {
      const session = await window.BKStudioCore.establishSession();
      const projectId = new URLSearchParams(window.location.search).get('project');
      if (projectId) { await openProject(projectId, session); return; }
      const snapshot = await window.BKStudioCore.db.collection('projects').get();
      const projects = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      projects.sort((a, b) => {
        const at = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
        const bt = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
        return bt - at;
      });
      showProjectPicker(projects);
    } catch (error) {
      console.error('Creative Studio boot:', error);
      showFatal(error.message || 'Kesalahan tidak diketahui.');
    }
  }
  window.addEventListener('beforeunload', () => {
    window.BKStudioAssets?.destroy?.();
    window.BKStudioTimeline?.destroy?.();
    window.BKStudioCollaboration?.destroy?.();
    window.BKStudioEngine?.destroy?.();
  });
  document.addEventListener('DOMContentLoaded', () => {
    const message = $('boot-message'); if (message) message.textContent = 'Memeriksa sesi Batu Kunci dan project…';
    boot();
  });
})();
