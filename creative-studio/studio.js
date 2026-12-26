/* Creative Studio page bootstrap. Does not import or execute app.js. */
(() => {
  'use strict';

  function showFatal(message) {
    const boot = document.getElementById('boot-screen');
    if (boot) {
      const safeMessage = window.BKStudioCore?.escapeHTML ? window.BKStudioCore.escapeHTML(message) : String(message).replace(/[&<>"']/g, '');
      boot.innerHTML = `<div class="boot-mark is-error"><i data-lucide="alert-triangle"></i></div><p class="eyebrow">CREATIVE STUDIO</p><h1>Tidak dapat membuka project</h1><p class="boot-error">${safeMessage}</p><a class="button-primary boot-back" href="../app.html">Kembali ke Batu Kunci</a>`;
      window.lucide?.createIcons?.();
    }
  }

  async function boot() {
    try {
      const projectId = new URLSearchParams(window.location.search).get('project');
      if (!projectId) throw new Error('ID project tidak ditemukan pada alamat halaman. Buka Creative Studio dari detail project di Batu Kunci.');

      const session = await window.BKStudioCore.establishSession();
      const db = window.BKStudioCore.db;
      const projectSnap = await db.collection('projects').doc(projectId).get();
      if (!projectSnap.exists) throw new Error('Project tidak ditemukan atau sudah dihapus.');
      const project = { id: projectSnap.id, ...projectSnap.data() };

      const driveSnapshot = await db.collection('driveAccounts').get();
      const driveAccounts = driveSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      const title = project.nama || 'Untitled Project';
      document.getElementById('project-title').textContent = title;
      document.getElementById('project-heading-title').textContent = title;
      document.getElementById('project-brief').textContent = project.brief || 'Belum ada brief untuk project ini.';
      document.getElementById('project-deadline').textContent = project.deadline
        ? `DEADLINE · ${new Date(`${project.deadline}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}`
        : 'DEADLINE · BELUM DIATUR';
      document.getElementById('project-meta').textContent = [
        project.tag ? `#${project.tag}` : '',
        project.visibility === 'operator' ? 'Project internal' : 'Project workspace',
        project.status ? `Status: ${project.status}` : ''
      ].filter(Boolean).join(' · ');
      document.getElementById('user-name').textContent = session.profile.name;
      document.getElementById('user-avatar').textContent = (session.profile.name || 'BK').split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
      if (session.profile.photo) {
        const avatar = document.getElementById('user-avatar');
        avatar.innerHTML = `<img src="${window.BKStudioCore.escapeHTML(session.profile.photo)}" alt="" referrerpolicy="no-referrer">`;
      }

      const context = { projectId, project, profile: session.profile, driveAccounts };
      window.BKStudioAssets.init(context);
      window.BKStudioTimeline.init(context);
      document.getElementById('studio-app').hidden = false;
      document.getElementById('boot-screen').remove();
      window.lucide?.createIcons?.();
    } catch (error) {
      console.error('Creative Studio boot:', error);
      showFatal(error.message || 'Kesalahan tidak diketahui.');
    }
  }

  window.addEventListener('beforeunload', () => {
    window.BKStudioAssets?.destroy?.();
    window.BKStudioTimeline?.destroy?.();
  });
  document.addEventListener('DOMContentLoaded', () => {
    const message = document.getElementById('boot-message');
    if (message) message.textContent = 'Memeriksa sesi Batu Kunci dan menghubungkan project…';
    boot();
  });
})();
