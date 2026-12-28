/* Batu Kunci — Ruang Gagasan. Uses the existing authenticated Firebase workspace. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const utils = () => window.BKIdeaUtils;
  const CATEGORY_LABELS = { idea: 'Ide', agenda: 'Agenda', plan: 'Rencana', minutes: 'Notulen' };
  let ideas = [];
  let votesByIdea = {};
  let voteUnsubs = {};
  let commentsByIdea = {};
  let commentUnsubs = {};
  const expandedCommentIds = new Set();
  const commentDrafts = {};
  const sendingCommentIds = new Set();
  let unsubscribe = null;
  let activeFilter = 'all';
  let editingId = null;
  let conversionId = null;
  let saving = false;

  function ensureUser() {
    if (!currentUser || !currentUser.id) { showToast('Masuk ke workspace terlebih dahulu.'); return false; }
    return true;
  }
  function canEdit(idea) {
    return !!currentUser && (isWorkspaceAdmin() || idea.createdBy === currentUser.id);
  }
  function currentDivision() {
    const raw = String(currentUser?.divisi || currentUser?.division || '').toLowerCase();
    if (raw.includes('humas')) return 'Humas';
    if (raw.includes('manaj')) return 'Manajerial';
    if (raw.includes('media')) return 'Media';
    return 'Lintas Divisi';
  }
  function closeComposer() {
    $('idea-composer')?.classList.add('hidden');
    editingId = null;
    $('idea-form')?.reset();
    const editor = $('idea-editor');
    if (editor) editor.innerHTML = '';
    $('idea-poll-options')?.replaceChildren();
    $('idea-poll-fields')?.classList.add('hidden');
    $('idea-poll-enabled').checked = false;
    setPollFieldsEnabled(true);
    addPollOptionRow(); addPollOptionRow();
    $('idea-save-btn').textContent = 'Simpan gagasan';
  }
  function setPollFieldsEnabled(enabled) {
    $('idea-poll-fields')?.querySelectorAll('input,button').forEach(el => { el.disabled = !enabled; });
  }
  function addPollOptionRow(text = '', image = '') {
    const container = $('idea-poll-options');
    if (!container || container.children.length >= 6) return;
    const row = document.createElement('div');
    row.className = 'idea-option-editor';
    row.innerHTML = `<input type="text" maxlength="90" placeholder="Pilihan jawaban" data-poll-option-text><input type="url" placeholder="URL gambar (opsional)" data-poll-option-image aria-label="URL gambar pilihan"><button type="button" class="idea-remove-option" title="Hapus pilihan" aria-label="Hapus pilihan">×</button>`;
    row.querySelector('[data-poll-option-text]').value = text;
    row.querySelector('[data-poll-option-image]').value = image;
    row.querySelector('button').addEventListener('click', () => {
      if (container.children.length <= 2) return showToast('Polling perlu minimal dua pilihan.');
      row.remove();
    });
    container.appendChild(row);
  }
  function pollFromForm() {
    if (!$('idea-poll-enabled').checked) return null;
    const options = [...$('idea-poll-options').querySelectorAll('.idea-option-editor')].map((row, index) => ({
      id: `option-${index + 1}`,
      text: row.querySelector('[data-poll-option-text]').value.trim(),
      imageUrl: row.querySelector('[data-poll-option-image]').value.trim()
    })).filter(option => option.text || option.imageUrl);
    if (!$('idea-poll-question').value.trim()) throw new Error('Pertanyaan polling wajib diisi.');
    if (options.length < 2) throw new Error('Polling harus punya minimal dua pilihan.');
    if (options.length > 6) throw new Error('Polling maksimal enam pilihan.');
    for (const option of options) {
      if (option.imageUrl && !/^https:\/\//i.test(option.imageUrl)) throw new Error('URL gambar polling harus diawali https://.');
    }
    const endDate = $('idea-poll-end').value;
    const poll = { enabled: true, question: $('idea-poll-question').value.trim(), options, optionIds: options.map(o => o.id), allowMultiple: false };
    if (endDate) poll.closesAt = firebase.firestore.Timestamp.fromDate(new Date(`${endDate}T23:59:59`));
    return poll;
  }
  function bindComposer() {
    if ($('idea-form')?.dataset.bound === '1') return;
    const form = $('idea-form');
    if (!form) return;
    form.dataset.bound = '1';
    form.addEventListener('submit', saveIdea);
    $('idea-poll-enabled').addEventListener('change', event => {
      $('idea-poll-fields').classList.toggle('hidden', !event.target.checked);
      setPollFieldsEnabled(event.target.checked);
    });
    $('idea-add-option').addEventListener('click', () => addPollOptionRow());
    $('idea-cancel-btn').addEventListener('click', closeComposer);
    $('idea-editor-toolbar').addEventListener('click', event => {
      const button = event.target.closest('[data-editor-command]');
      if (!button) return;
      event.preventDefault();
      const command = button.dataset.editorCommand;
      $('idea-editor').focus();
      if (command === 'createLink') {
        const url = prompt('Masukkan URL (https://...)');
        if (url && /^https:\/\//i.test(url)) document.execCommand('createLink', false, url);
        else if (url) showToast('Link harus menggunakan https://.');
      } else if (command === 'formatBlock') {
        document.execCommand('formatBlock', false, button.dataset.editorValue || 'p');
      } else if (command === 'checklist') {
        document.execCommand('insertText', false, '☐ ');
      } else {
        document.execCommand(command, false, null);
      }
    });
  }
  function openComposer(idea = null) {
    if (!ensureUser()) return;
    bindComposer();
    closeComposer();
    editingId = idea?.id || null;
    $('idea-composer').classList.remove('hidden');
    $('idea-form-title').textContent = idea ? 'Edit gagasan' : 'Buat gagasan baru';
    $('idea-title-input').value = idea?.title || '';
    $('idea-category-input').value = idea?.category || 'idea';
    $('idea-division-input').value = idea?.division || currentDivision();
    $('idea-visibility-input').value = idea?.visibility === 'public' ? 'public' : 'operator';
    $('idea-editor').innerHTML = utils().sanitizeHtml(idea?.contentHtml || '');
    if (idea?.poll?.enabled) {
      $('idea-poll-enabled').checked = true;
      $('idea-poll-fields').classList.remove('hidden');
      $('idea-poll-question').value = idea.poll.question || '';
      $('idea-poll-options').replaceChildren();
      (idea.poll.options || []).forEach(option => addPollOptionRow(option.text || '', option.imageUrl || ''));
      while ($('idea-poll-options').children.length < 2) addPollOptionRow();
      const expiry = idea.poll.closesAt?.toDate ? idea.poll.closesAt.toDate() : (idea.poll.closesAt ? new Date(idea.poll.closesAt) : null);
      $('idea-poll-end').value = expiry && Number.isFinite(expiry.getTime()) ? `${expiry.getFullYear()}-${String(expiry.getMonth()+1).padStart(2,'0')}-${String(expiry.getDate()).padStart(2,'0')}` : '';
      const voteCount = (votesByIdea[idea.id] || []).length;
      if (voteCount > 0) {
        $('idea-poll-fields').querySelectorAll('input,button').forEach(el => { el.disabled = true; });
        $('idea-poll-locked-note').classList.remove('hidden');
      } else $('idea-poll-locked-note').classList.add('hidden');
    } else {
      $('idea-poll-enabled').checked = false;
      $('idea-poll-fields').classList.add('hidden');
      $('idea-poll-locked-note').classList.add('hidden');
    }
    $('idea-save-btn').textContent = idea ? 'Simpan perubahan' : 'Simpan gagasan';
    $('idea-composer').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function saveIdea(event) {
    event.preventDefault();
    if (saving || !ensureUser()) return;
    const title = $('idea-title-input').value.trim();
    const html = utils().sanitizeHtml($('idea-editor').innerHTML);
    const plain = utils().plainText(html);
    if (!title) return showToast('Judul gagasan wajib diisi.');
    if (!plain) return showToast('Isi gagasan belum ditulis.');
    if (title.length > 120 || plain.length > 12000) return showToast('Judul maksimal 120 karakter dan isi maksimal 12.000 karakter.');
    let poll;
    try { poll = pollFromForm(); } catch (error) { return showToast(error.message); }
    const visibility = $('idea-visibility-input').value === 'public' ? 'public' : 'operator';
    const payload = {
      title, category: $('idea-category-input').value,
      division: $('idea-division-input').value,
      visibility, contentHtml: html, contentText: plain,
      poll: poll || null,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    saving = true;
    $('idea-save-btn').disabled = true;
    try {
      if (editingId) {
        const old = ideas.find(item => item.id === editingId);
        if (!old || !canEdit(old)) throw new Error('Akses edit tidak tersedia.');
        if ((votesByIdea[editingId] || []).length && old.poll?.enabled) payload.poll = old.poll;
        await db.collection('ideas').doc(editingId).update(payload);
        showToast('Gagasan diperbarui ✓');
      } else {
        await db.collection('ideas').add({
          ...payload, createdBy: currentUser.id,
          createdByName: currentUser.name || currentUser.id,
          createdByDivision: currentUser.divisi || currentUser.division || currentDivision(),
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          convertedProjectId: ''
        });
        showToast('Gagasan disimpan ✓');
      }
      closeComposer();
    } catch (error) {
      console.error('save idea', error);
      showToast('Gagal menyimpan gagasan: ' + (error.message || 'Periksa koneksi dan aturan Firestore.'));
    } finally {
      saving = false;
      $('idea-save-btn').disabled = false;
    }
  }
  function start() {
    if (!currentUser || unsubscribe) return;
    unsubscribe = db.collection('ideas').orderBy('createdAt', 'desc').onSnapshot(snapshot => {
      ideas = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      syncVoteListeners();
      syncCommentListeners();
      render();
    }, error => {
      console.error('ideas listener', error);
      const list = $('ideas-list');
      if (list) list.innerHTML = `<div class="idea-empty"><strong>Ruang Gagasan belum bisa dimuat</strong><p>${utils().escapeHtml(error.message || 'Periksa aturan Firestore.')}</p></div>`;
    });
  }
  function stop() {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    Object.values(voteUnsubs).forEach(unsub => { try { unsub(); } catch (_) {} });
    Object.values(commentUnsubs).forEach(unsub => { try { unsub(); } catch (_) {} });
    voteUnsubs = {}; commentsByIdea = {}; commentUnsubs = {}; votesByIdea = {}; ideas = [];
    expandedCommentIds.clear(); sendingCommentIds.clear(); Object.keys(commentDrafts).forEach(id => delete commentDrafts[id]);
  }
  function open() {
    if (!ensureUser()) return;
    bindComposer();
    start();
    render();
  }
  function syncVoteListeners() {
    const ids = new Set(ideas.filter(idea => idea.poll?.enabled).map(idea => idea.id));
    Object.keys(voteUnsubs).forEach(id => {
      if (!ids.has(id)) { voteUnsubs[id](); delete voteUnsubs[id]; delete votesByIdea[id]; }
    });
    ids.forEach(id => {
      if (voteUnsubs[id]) return;
      voteUnsubs[id] = db.collection('ideas').doc(id).collection('votes').onSnapshot(snapshot => {
        votesByIdea[id] = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        render();
      }, error => console.warn('idea poll votes', error));
    });
  }
  function syncCommentListeners() {
    const validIds = new Set(ideas.filter(idea => activeFilter === 'all' || idea.category === activeFilter).map(idea => idea.id));
    const wantedIds = new Set([...expandedCommentIds].filter(id => validIds.has(id)));
    Object.keys(commentUnsubs).forEach(id => {
      if (!wantedIds.has(id)) {
        try { commentUnsubs[id](); } catch (_) {}
        delete commentUnsubs[id];
      }
    });
    Object.keys(commentsByIdea).forEach(id => {
      if (!validIds.has(id)) delete commentsByIdea[id];
    });
    wantedIds.forEach(id => {
      if (commentUnsubs[id]) return;
      if (!commentsByIdea[id]) commentsByIdea[id] = { items: null, error: '' };
      commentUnsubs[id] = db.collection('ideas').doc(id).collection('comments')
        .orderBy('createdAt', 'desc').limit(50).onSnapshot(snapshot => {
          commentsByIdea[id] = {
            items: snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).reverse(),
            error: ''
          };
          render();
        }, error => {
          console.warn('idea comments', id, error);
          commentsByIdea[id] = { items: [], error: error.message || 'Komentar belum bisa dimuat.' };
          render();
        });
    });
  }
  function commentTime(value) {
    if (!value) return 'Baru saja';
    const date = value.toDate ? value.toDate() : new Date(value);
    if (!Number.isFinite(date.getTime())) return 'Baru saja';
    return date.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function canDeleteComment(comment, idea) {
    return !!currentUser && (isWorkspaceAdmin() || comment.createdBy === currentUser.id || idea?.createdBy === currentUser.id);
  }
  function commentsHtml(idea) {
    const id = utils().escapeHtml(idea.id);
    const expanded = expandedCommentIds.has(idea.id);
    const state = commentsByIdea[idea.id];
    const count = Array.isArray(state?.items) ? state.items.length : null;
    const comments = Array.isArray(state?.items) ? state.items : [];
    const thread = state?.error
      ? `<div class="idea-comments-state is-error">${utils().escapeHtml(state.error)}</div>`
      : !state || state.items === null
        ? '<div class="idea-comments-state">Memuat komentar…</div>'
        : !comments.length
          ? '<div class="idea-comments-state">Belum ada komentar. Mulai diskusinya.</div>'
          : comments.map(comment => `<article class="idea-comment"><div class="idea-comment-main"><div class="idea-comment-meta"><strong>${utils().escapeHtml(comment.createdByName || 'Anggota')}${comment.createdByDivision ? ` <span>· ${utils().escapeHtml(comment.createdByDivision)}</span>` : ''}</strong><time>${utils().escapeHtml(commentTime(comment.createdAt))}</time></div><p>${utils().escapeHtml(comment.body || '')}</p></div>${canDeleteComment(comment, idea) ? `<button type="button" class="idea-comment-delete" data-idea-comment-delete="${utils().escapeHtml(comment.id)}" data-idea-comment-id="${id}" aria-label="Hapus komentar" title="Hapus komentar">×</button>` : ''}</article>`).join('');
    const draft = utils().escapeHtml(commentDrafts[idea.id] || '');
    const sending = sendingCommentIds.has(idea.id);
    return `<section class="idea-comments"><button type="button" class="idea-comments-toggle" data-idea-comments-toggle="${id}" aria-expanded="${expanded}"><span><i data-lucide="message-circle"></i> Komentar${count !== null ? ` (${count === 50 ? '50+' : count})` : ''}</span><i data-lucide="${expanded ? 'chevron-up' : 'chevron-down'}"></i></button>${expanded ? `<div class="idea-comments-panel"><div class="idea-comments-thread">${thread}</div><form class="idea-comment-form" data-idea-comment-form="${id}"><textarea data-idea-comment-input="${id}" maxlength="1000" rows="2" placeholder="Tulis tanggapan untuk catatan ini…">${draft}</textarea><div class="idea-comment-form-foot"><small>Maksimal 1.000 karakter</small><button type="submit" class="btn btn-primary btn-sm" ${sending ? 'disabled' : ''}>${sending ? 'Mengirim…' : 'Kirim komentar'}</button></div></form></div>` : ''}</section>`;
  }
  function pollClosed(poll) {
    if (!poll?.closesAt) return false;
    const date = poll.closesAt.toDate ? poll.closesAt.toDate() : new Date(poll.closesAt);
    return Number.isFinite(date.getTime()) && Date.now() > date.getTime();
  }
  function pollHtml(idea) {
    const poll = idea.poll;
    if (!poll?.enabled) return '';
    const votes = votesByIdea[idea.id] || [];
    const total = votes.length;
    const myVote = votes.find(vote => vote.id === currentUser.id || vote.voterId === currentUser.id);
    const closed = pollClosed(poll);
    const counts = (poll.options || []).map(option => ({ ...option, count: votes.filter(vote => vote.optionId === option.id).length }));
    const showResults = !!myVote || closed;
    return `<section class="idea-poll" aria-label="Polling">
      <div class="idea-poll-head"><span><i data-lucide="chart-column"></i> Polling</span><small>${closed ? 'Polling ditutup' : poll.closesAt ? `Berakhir ${utils().formatDate(poll.closesAt)}` : 'Tanpa batas waktu'}</small></div>
      <h4>${utils().escapeHtml(poll.question || 'Pendapat tim?')}</h4>
      <div class="idea-poll-options">${counts.map(option => {
        const pct = total ? Math.round(option.count / total * 100) : 0;
        const selected = myVote?.optionId === option.id;
        return `<button type="button" class="idea-poll-option ${selected ? 'is-selected' : ''} ${showResults ? 'show-result' : ''}" data-idea-vote="${utils().escapeHtml(idea.id)}" data-option-id="${utils().escapeHtml(option.id)}" ${showResults || closed || myVote || option.disabled ? 'disabled' : ''}>
          ${option.imageUrl ? `<img src="${utils().escapeHtml(option.imageUrl)}" alt="" loading="lazy">` : ''}
          <span class="idea-poll-option-text">${utils().escapeHtml(option.text || 'Pilihan')}</span>
          ${showResults ? `<span class="idea-poll-bar" style="--vote-pct:${pct}%"></span><strong>${option.count} · ${pct}%</strong>` : '<span class="idea-poll-choice">Pilih</span>'}
        </button>`;
      }).join('')}</div>
      <div class="idea-poll-foot"><span>${total} suara${total === 1 ? '' : ''}</span><span>${myVote ? '✓ Kamu sudah memilih' : closed ? 'Voting selesai' : 'Satu akun · satu suara'}</span></div>
    </section>`;
  }
  function render() {
    const list = $('ideas-list');
    if (!list) return;
    const visible = ideas.filter(idea => activeFilter === 'all' || idea.category === activeFilter);
    if (!visible.length) {
      list.innerHTML = `<div class="idea-empty"><span class="idea-empty-icon">✦</span><strong>${ideas.length ? 'Belum ada catatan di kategori ini' : 'Ruang Gagasan masih kosong'}</strong><p>${ideas.length ? 'Pilih kategori lain untuk melihat catatan.' : 'Mulai kumpulkan ide, agenda, rencana, atau notulen tim di sini.'}</p></div>`;
      window.BKUI?.refreshIcons?.();
      return;
    }
    list.innerHTML = visible.map(idea => {
      const author = idea.createdByName || idea.createdBy || 'Anggota';
      const editable = canEdit(idea);
      const converted = !!idea.convertedProjectId;
      return `<article class="idea-card" data-idea-card="${utils().escapeHtml(idea.id)}">
        <div class="idea-card-head"><div class="idea-card-tags"><span class="idea-category-tag category-${utils().escapeHtml(idea.category)}">${utils().escapeHtml(CATEGORY_LABELS[idea.category] || 'Catatan')}</span><span class="idea-division-tag">${utils().escapeHtml(idea.division || 'Lintas Divisi')}</span></div><span class="idea-visibility-tag ${idea.visibility === 'public' ? 'is-public' : ''}"><i data-lucide="${idea.visibility === 'public' ? 'globe' : 'lock'}"></i>${idea.visibility === 'public' ? 'Public' : 'Operator Only'}</span></div>
        <h3>${utils().escapeHtml(idea.title || 'Tanpa judul')}</h3>
        <div class="idea-author-line">${utils().escapeHtml(author)}${idea.createdByDivision ? ` · ${utils().escapeHtml(idea.createdByDivision)}` : ''}${idea.createdAt ? ` · ${utils().formatDate(idea.createdAt)}` : ''}</div>
        <div class="idea-content">${utils().sanitizeHtml(idea.contentHtml || utils().escapeHtml(idea.contentText || ''))}</div>
        ${pollHtml(idea)}
        ${commentsHtml(idea)}
        ${converted ? '<div class="idea-converted-note"><i data-lucide="check-circle-2"></i> Sudah dikembangkan menjadi Project</div>' : ''}
        ${editable ? `<div class="idea-card-actions"><button type="button" class="btn btn-ghost btn-sm" data-idea-edit="${utils().escapeHtml(idea.id)}"><i data-lucide="pencil"></i> Edit</button>${!converted ? `<button type="button" class="btn btn-primary btn-sm" data-idea-convert="${utils().escapeHtml(idea.id)}"><i data-lucide="folder-plus"></i> Jadikan Project</button>` : ''}<button type="button" class="btn btn-danger btn-sm" data-idea-delete="${utils().escapeHtml(idea.id)}"><i data-lucide="trash-2"></i></button></div>` : ''}
      </article>`;
    }).join('');
    window.BKUI?.refreshIcons?.();
  }
  async function castVote(ideaId, optionId) {
    if (!ensureUser()) return;
    const idea = ideas.find(item => item.id === ideaId);
    if (!idea?.poll?.enabled || pollClosed(idea.poll)) return showToast('Polling sudah ditutup atau tidak tersedia.');
    const optionIds = (idea.poll.options || []).map(option => option.id);
    if (!optionIds.includes(optionId)) return showToast('Pilihan polling tidak valid.');
    const ref = db.collection('ideas').doc(ideaId).collection('votes').doc(currentUser.id);
    try {
      const existing = await ref.get();
      if (existing.exists) return showToast('Akun ini sudah memberikan suara.');
      await ref.set({ voterId: currentUser.id, optionId, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      showToast('Suara berhasil dikirim ✓');
    } catch (error) {
      showToast('Gagal mengirim suara: ' + (error.message || 'Periksa koneksi.'));
    }
  }
  function beginConversion(ideaId) {
    const idea = ideas.find(item => item.id === ideaId);
    if (!idea || !canEdit(idea)) return;
    conversionId = ideaId;
    showView('upload');
    $('upload-nama').value = idea.title || '';
    $('upload-brief').value = `${idea.contentText || utils().plainText(idea.contentHtml || '')}\n\nSumber: Ruang Gagasan`;
    $('upload-visibility').value = idea.visibility === 'public' ? 'public' : 'operator';
    showToast('Isi deadline wajib terlebih dahulu, lalu simpan sebagai Project.');
  }
  async function afterProjectCreated(projectId) {
    if (!conversionId) return;
    const ideaId = conversionId;
    conversionId = null;
    try {
      await db.collection('ideas').doc(ideaId).update({ convertedProjectId: projectId, convertedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    } catch (error) { console.warn('mark converted idea', error); }
  }
  function getConversionSourceId() { return conversionId || ''; }
  function cancelConversion() { conversionId = null; }
  async function deleteComment(ideaId, commentId) {
    const idea = ideas.find(item => item.id === ideaId);
    const comment = (commentsByIdea[ideaId]?.items || []).find(item => item.id === commentId);
    if (!idea || !comment || !canDeleteComment(comment, idea)) return;
    if (!confirm('Hapus komentar ini?')) return;
    try {
      await db.collection('ideas').doc(ideaId).collection('comments').doc(commentId).delete();
      showToast('Komentar dihapus.');
    } catch (error) { showToast('Gagal menghapus komentar: ' + (error.message || 'Periksa akses.')); }
  }
  async function sendComment(event) {
    event.preventDefault();
    if (!ensureUser()) return;
    const form = event.target.closest('form[data-idea-comment-form]');
    if (!form) return;
    const ideaId = form.dataset.ideaCommentForm;
    const idea = ideas.find(item => item.id === ideaId);
    const input = form.querySelector('[data-idea-comment-input]');
    const body = (input?.value || '').trim();
    if (!idea) return showToast('Catatan ini sudah tidak tersedia.');
    if (!body) return showToast('Komentar tidak boleh kosong.');
    if (body.length > 1000) return showToast('Komentar maksimal 1.000 karakter.');
    if (sendingCommentIds.has(ideaId)) return;
    commentDrafts[ideaId] = body;
    sendingCommentIds.add(ideaId);
    render();
    try {
      await db.collection('ideas').doc(ideaId).collection('comments').add({
        createdBy: currentUser.id,
        createdByName: String(currentUser.name || currentUser.id).slice(0, 80),
        createdByDivision: String(currentUser.divisi || currentUser.division || currentDivision()).slice(0, 50),
        body,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      commentDrafts[ideaId] = '';
      showToast('Komentar terkirim ✓');
    } catch (error) {
      console.error('send idea comment', error);
      showToast('Gagal mengirim komentar: ' + (error.message || 'Periksa koneksi dan aturan Firestore.'));
    } finally {
      sendingCommentIds.delete(ideaId);
      render();
    }
  }
  async function deleteIdea(id) {
    const idea = ideas.find(item => item.id === id);
    if (!idea || !canEdit(idea)) return;
    if (!confirm(`Hapus gagasan “${idea.title}”? Komentar pada catatan ini juga akan dihapus.`)) return;
    try {
      const ideaRef = db.collection('ideas').doc(id);
      const commentSnap = await ideaRef.collection('comments').get();
      for (let offset = 0; offset < commentSnap.docs.length; offset += 400) {
        const batch = db.batch();
        commentSnap.docs.slice(offset, offset + 400).forEach(doc => batch.delete(doc.ref));
        await batch.commit();
      }
      await ideaRef.delete();
      showToast('Gagasan dan komentarnya dihapus.');
    } catch (error) { showToast('Gagal menghapus: ' + error.message); }
  }
  function onClick(event) {
    const commentToggle = event.target.closest('[data-idea-comments-toggle]');
    if (commentToggle) {
      const id = commentToggle.dataset.ideaCommentsToggle;
      if (expandedCommentIds.has(id)) expandedCommentIds.delete(id); else expandedCommentIds.add(id);
      syncCommentListeners();
      render();
      return;
    }
    const commentDelete = event.target.closest('[data-idea-comment-delete]');
    if (commentDelete) return deleteComment(commentDelete.dataset.ideaCommentId, commentDelete.dataset.ideaCommentDelete);
    const vote = event.target.closest('[data-idea-vote]');
    if (vote) return castVote(vote.dataset.ideaVote, vote.dataset.optionId);
    const edit = event.target.closest('[data-idea-edit]');
    if (edit) return openComposer(ideas.find(item => item.id === edit.dataset.ideaEdit));
    const convert = event.target.closest('[data-idea-convert]');
    if (convert) return beginConversion(convert.dataset.ideaConvert);
    const remove = event.target.closest('[data-idea-delete]');
    if (remove) return deleteIdea(remove.dataset.ideaDelete);
  }
  function bindList() {
    const list = $('ideas-list');
    if (list && list.dataset.bound !== '1') {
      list.dataset.bound = '1';
      list.addEventListener('click', onClick);
      list.addEventListener('submit', sendComment);
      list.addEventListener('input', event => {
        const input = event.target.closest('[data-idea-comment-input]');
        if (input) commentDrafts[input.dataset.ideaCommentInput] = input.value;
      });
    }
    $('ideas-filter')?.querySelectorAll('[data-idea-filter]').forEach(button => {
      if (button.dataset.bound === '1') return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        activeFilter = button.dataset.ideaFilter;
        $('ideas-filter').querySelectorAll('button').forEach(item => item.classList.toggle('is-active', item === button));
        syncCommentListeners();
        render();
      });
    });
  }
  document.addEventListener('DOMContentLoaded', bindList);
  window.BKIdeas = {
    open, start, stop,
    create: () => openComposer(),
    getSourceIdeaId: getConversionSourceId,
    cancelConversion,
    afterProjectCreated
  };
})();
