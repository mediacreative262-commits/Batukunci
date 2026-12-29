/* BATU-KUNCI-BUILD-30 */
/* ============================================================
   BATU KUNCI — app.js
   Login + seluruh tampilan anggota, nyambung ke Firebase
   (Auth + Firestore, real-time). Ditambah layer UI/UX: dark
   mode, skeleton loading, animasi, confetti pas nandain selesai.
   Logic Firebase-nya SAMA kayak sebelumnya, gak ada yang diubah.

   WAJIB DIISI SEBELUM DIPAKAI: 6 baris firebaseConfig di bawah.
   ============================================================ */

const firebaseConfig = {
  apiKey: "AIzaSyBoAiVpGp_QBa_FQYOQefflFwqKv8Pbry0",
  authDomain: "mediacreativeut262b.firebaseapp.com",
  projectId: "mediacreativeut262b",
  storageBucket: "mediacreativeut262b.firebasestorage.app",
  messagingSenderId: "263094318099",
  appId: "1:263094318099:web:2ac146e842a16035cebbe6",
};
window.BK_FIREBASE_CONFIG = firebaseConfig;
firebase.initializeApp(firebaseConfig);

// App Check untuk Firebase AI Logic diinisialisasi di ai.js pada modular Firebase app.
const auth = firebase.auth();
const db = firebase.firestore();
const storage = firebase.storage();
let activeVoiceRecorder = null;
let activeVoiceChunks = [];
let activeVoiceMode = null;

/* Link Web App Google Apps Script yang dipasang di akun Drive tim —
   dipakai fitur "Upload Langsung ke Drive" & "Ganti Foto" biar upload
   jalan TANPA login Google sama sekali (baca PANDUAN-SETUP-UPLOAD.md
   buat cara masangnya). Kosongin ("") kalau belum di-setup — tombolnya
   otomatis kasih tau minta pake cara manual dulu, gak bikin error. */
// Firebase Cloud Messaging Web Push. Isi VAPID key dari Firebase Console > Project settings > Cloud Messaging > Web configuration.
// Tanpa VAPID key, prompt browser tetap bisa dipakai untuk notifikasi saat web aktif, tetapi push saat web ditutup belum bisa didaftarkan.
const FCM_VAPID_KEY = "BOM08VK7FrQVnFnW0_pKt4ctyA38QX0clPn3ss4GOKkP_rHLPXKV_i7cYGBStvVAgBeNHYohu8YzuNo1b9SprLg"; // Isi dari Firebase Console > Cloud Messaging > Web Push certificates jika getToken meminta VAPID key.
let bkMessaging = null;
let bkMessagingRegistration = null;

const UPLOAD_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzs7uwNHRDkNYboBhfv-rBvJa2yEenNPZivKN8YpXyfAaWkR9sjLR1iwJqsKF65tZhalg/exec";
const UPLOAD_SECRET = "mdc262"; // HARUS SAMA PERSIS kayak SHARED_SECRET di Apps Script
const CHAT_MEDIA_FOLDER_ID = "1WBro6pIrdW_eVRrmT5bSdHt_7VP9n4Nb"; // servermdc2 — khusus media chat
const BK_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB per file untuk Project/Gallery
const BK_PROFILE_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // foto profil tetap dibatasi 10 MiB
const BK_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024; // kelipatan 256 KiB, dikirim bertahap
const BK_UPLOAD_SESSIONS = new Map();

// servermdc2 storage monitor — usage is fetched from the existing Apps Script bridge.
const CHAT_MEDIA_ACCOUNT_KEY = 'servermdc2';
const CHAT_MEDIA_STORAGE_LIMIT_BYTES = 5 * 1024 * 1024 * 1024;
let serverMdc2UsageRequest = null;

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB','MB','GB','TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 10 ? 1 : 2)} ${units[i]}`;
}

async function refreshServerMdc2Usage() {
  if (!UPLOAD_SCRIPT_URL || serverMdc2UsageRequest) return serverMdc2UsageRequest;
  serverMdc2UsageRequest = (async () => {
    try {
      if (!auth.currentUser || isDemoAccount()) throw new Error('Akses storage hanya tersedia untuk anggota aktif.');
      const res = await fetch(UPLOAD_SCRIPT_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'storageInfo', secret: UPLOAD_SECRET, folderId: CHAT_MEDIA_FOLDER_ID, idToken: await auth.currentUser.getIdToken() })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Gagal membaca storage');
      const used = Number(data.usedBytes) || 0;
      const limit = Number(data.limitBytes) || CHAT_MEDIA_STORAGE_LIMIT_BYTES;
      const pct = Math.max(0, Math.min(100, (used / limit) * 100));
      const acc = DRIVE_ACCOUNTS.find(a => String(a.email || '').toLowerCase().includes(CHAT_MEDIA_ACCOUNT_KEY));
      if (acc) {
        acc.persen = pct;
        acc.usedBytes = used;
        acc.limitBytes = limit;
        acc.storageAuto = true;
      }
      updateServerMdc2UsageUI({used, limit, pct});
      return {used, limit, pct};
    } catch (e) {
      console.warn('servermdc2 storage monitor:', e);
      updateServerMdc2UsageUI(null);
      return null;
    } finally {
      serverMdc2UsageRequest = null;
    }
  })();
  return serverMdc2UsageRequest;
}

function updateServerMdc2UsageUI(info) {
  const row = document.querySelector('[data-drive-account="servermdc2"]');
  if (!row) return;
  const bar = row.querySelector('.drive-bar-fill');
  const text = row.querySelector('.drive-auto-storage');
  if (!info) {
    if (text) text.textContent = 'Storage otomatis belum tersedia';
    return;
  }
  const pct = Math.round(info.pct * 10) / 10;
  if (bar) { bar.style.width = `${pct}%`; bar.classList.toggle('warn', pct >= 85); }
  if (text) text.textContent = `${formatBytes(info.used)} / ${formatBytes(info.limit)} · ${pct}% terpakai · otomatis`;
}
let pendingUploadRowId = null;
let pendingAkunEmail = null;

function emailFor(id) { return id + '@batukunci.app'; }
function idFromEmail(email) { return (email || '').split('@')[0]; }

const GROUP_OWNER_ID = 'muhammadfadlimustafidin-mdc.26.2';
const WORKSPACE_OWNER_EMAIL = GROUP_OWNER_ID + '@batukunci.app';

function isDemoAccount(user = currentUser) { return !!user && (user.isDemo === true || user.accountType === 'demo' || user.accessRole === 'demo'); }
function isMemberActive(user) { return !!user && user.active !== false && String(user.status || '').toLowerCase() !== 'nonaktif'; }
function activeTeam() { return TEAM.filter(isMemberActive); }
function isWorkspaceAdmin() { return !!currentUser && (currentUser.id === GROUP_OWNER_ID || currentUser.accessRole === 'admin' || currentUser.role === 'admin'); }
function canDeleteGallery() { return !!currentUser && isMemberActive(currentUser); }
function canManageAlbums() { return isWorkspaceAdmin(); }
function canManageMembers() { return isWorkspaceAdmin(); }
function canAssignWorkspaceAdmins() { return !!currentUser && currentUser.id === GROUP_OWNER_ID; }
function driveFileIdFromLink(link) {
  const raw = String(link || '');
  return (raw.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/) || raw.match(/[?&]id=([a-zA-Z0-9_-]{10,})/) || raw.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]{10,})/))?.[1] || '';
}

async function migrateLegacyProjectVisibility(docs) {
  if (!currentUser || legacyProjectMigrationPromise) return;
  const legacy = docs.filter(doc => !['public','operator'].includes(String(doc.data()?.visibility || '').toLowerCase()));
  if (!legacy.length) return;
  legacyProjectMigrationPromise = (async () => {
    for (let i = 0; i < legacy.length; i += 450) {
      const batch = db.batch();
      legacy.slice(i, i + 450).forEach(doc => {
        const data = doc.data() || {};
        const creator = findUser(data.createdBy);
        const patch = { visibility: 'public' };
        if (!data.createdByName && creator?.name) patch.createdByName = creator.name;
        if (!data.createdByDivision && creator?.divisi) patch.createdByDivision = creator.divisi;
        batch.update(doc.ref, patch);
      });
      await batch.commit();
    }
    console.info(`Migrated ${legacy.length} legacy projects to public visibility.`);
  })().catch(error => console.warn('Legacy project migration could not complete:', error)).finally(() => { legacyProjectMigrationPromise = null; });
  return legacyProjectMigrationPromise;
}

// Jadwal default yang disepakati. Media/Humas satu siklus 4 minggu; Manajerial siklus 3 minggu sendiri.
const DUTY_DEFAULTS = {
  media: [
    { names: ['Chiko', 'Nistari', 'Fadli'], pic: '' },
    { names: ['Risa', 'Videl', 'Yola'], pic: 'Risa' },
    { names: ['Chiko', 'Risa', 'Nistari'], pic: 'Nistari' },
    { names: ['Fadli', 'Videl', 'Yola'], pic: 'Videl' }
  ],
  humas: [
    { names: ['Riri', 'Pina', 'Fachry'], pic: '' },
    { names: ['Sendi', 'Bilqis', 'Dea'], pic: '' },
    { names: ['Riri', 'Pina', 'Sendi'], pic: '' },
    { names: ['Fachry', 'Bilqis', 'Dea'], pic: '' }
  ],
  managerial: [
    { names: ['Wandi', 'Steve'], pic: '' },
    { names: ['Icha', 'Fardhan'], pic: '' },
    { names: ['Ryani', 'Nanda'], pic: '' }
  ],
  mediaAnchorMonday: '2026-11-09',
  managerialAnchorMonday: '2026-11-09'
};
let DUTY_SCHEDULE = JSON.parse(JSON.stringify(DUTY_DEFAULTS));
let currentUser = null;
Object.defineProperty(window, 'BK_CURRENT_USER', { configurable: true, get: () => currentUser });
let workspaceRoleCache = {};
let workspaceRoleCacheLoaded = false;
let activeTab = 'belum';
let projectSort = 'oldest';
let expandedProjectId = null;
let uploadAssignees = [];
let uploadStatus = 'belum';
let uploadAsetRows = [];
let asetRowSeq = 0;
let unsubProjects = null, unsubDrive = null, unsubGallery = null, unsubAlbums = null, unsubUsers = null, unsubNotifications = null, unsubChatMessages = null, unsubDutySchedule = null;
let unsubDemoAccounts = null, unsubDemoAccess = null, unsubDemoProfile = null;
let demoAccountsCache = [];
let loginMode = 'member';
let lastDemoCredentials = null;
let demoExpiryTimer = null;
const SCHEDULE_SPINNER_DOC = 'scheduleSpinner';
const SCHEDULE_SPINNER_PEOPLE = Object.freeze(['Riri', 'Sendi', 'Pina', 'Dei', 'Fachry']);
let SCHEDULE_SPINNER_STATE = { items: [], assignments: [], nextPersonIndex: 0 };
let unsubScheduleSpinner = null;
let scheduleSpinnerBusy = false;
let projectsFirstLoadDone = false;
let legacyProjectMigrationPromise = null;
let teamLoadPromise = null;
let chatTab = 'comments';
let selectedCommentProjectId = null;
let selectedGroupId = null;
let selectedDmUserId = null;
let notificationCache = [];
const projectCommentCache = {};
const projectCommentUnsubs = {};

const BG_THEMES = { default: null, dusk: '#EDF1F5', sage: '#EEF3EE', brass: '#F8F1E2', rose: '#F7ECE9' };

const BK_THEMES = {
  original: { label: 'Batu Kunci Original', desc: 'Ivory · navy · collegiate', glyph: '◆' },
  cool: { label: 'Fjord', desc: 'Slate · biru tenang · bersih', glyph: '✦' },
  rich: { label: 'Atelier', desc: 'Graphite · champagne · hangat', glyph: '◇' },
  limepurple: { label: 'Kepengurusan 2026', desc: 'Electric Purple · Neon Lime', glyph: '✳' }
};
let workspaceSkin = 'original';
let workspacePreviewSkin = null;
let unsubWorkspaceAppearance = null;

function applyWorkspaceSkin(skin) {
  workspaceSkin = BK_THEMES[skin] ? skin : 'original';
  document.documentElement.setAttribute('data-skin', workspaceSkin);
  try { localStorage.setItem('bk-skin', workspaceSkin); } catch (e) {}
}

function initTheme() {
  let saved = null, savedSkin = null;
  try {
    saved = localStorage.getItem('bk-theme');
    savedSkin = localStorage.getItem('bk-skin');
  } catch (e) {}
  const theme = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', theme);
  applyWorkspaceSkin(BK_THEMES[savedSkin] ? savedSkin : 'original');
}

function previewWorkspaceTheme(skin) {
  if (!isWorkspaceAdmin() || !BK_THEMES[skin]) return;
  workspacePreviewSkin = skin;
  document.documentElement.setAttribute('data-skin', skin);
  renderThemePicker();
}

function cancelWorkspaceThemePreview() {
  workspacePreviewSkin = null;
  applyWorkspaceSkin(workspaceSkin);
  renderThemePicker();
}

async function applyWorkspaceThemePreview() {
  if (!workspacePreviewSkin) return;
  await setWorkspaceTheme(workspacePreviewSkin);
}

async function setWorkspaceTheme(skin) {
  if (!isWorkspaceAdmin()) return showToast('Hanya admin workspace yang bisa mengganti tema bersama.');
  if (!BK_THEMES[skin]) skin = 'original';
  const previous = workspaceSkin;
  applyWorkspaceSkin(skin);
  workspacePreviewSkin = null;
  renderThemePicker();
  try {
    await db.collection('workspaceSettings').doc('appearance').set({
      skin, updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    showToast(`Tema workspace diubah: ${BK_THEMES[skin].label}.`);
  } catch (error) {
    console.error('save workspace appearance', error);
    applyWorkspaceSkin(previous);
    renderThemePicker();
    showToast('Tema gagal disimpan. Periksa koneksi dan izin Firestore.');
  }
}

function renderThemePicker() {
  const wrap = document.getElementById('theme-picker');
  const section = document.getElementById('workspace-theme-setting');
  if (section) section.classList.toggle('hidden', !isWorkspaceAdmin());
  if (!wrap || !isWorkspaceAdmin()) return;
  const current = workspaceSkin;
  const preview = workspacePreviewSkin;
  wrap.innerHTML = Object.entries(BK_THEMES).map(([key, t]) =>
    `<button type="button" class="theme-card theme-card-${key} ${key === current ? 'selected' : ''} ${key === preview ? 'previewing' : ''}" onclick="previewWorkspaceTheme('${key}')" aria-pressed="${key === preview}">
      <span class="theme-card-preview"><i></i><b>${t.glyph}</b></span>
      <span class="theme-card-copy"><strong>${t.label}</strong><small>${t.desc}</small><span class="theme-card-action">Pratinjau</span></span>
      <span class="theme-card-check">✓ Aktif</span>
    </button>`
  ).join('');
  const status = document.getElementById('workspace-theme-status');
  const applyBtn = document.getElementById('workspace-theme-apply-btn');
  const cancelBtn = document.getElementById('workspace-theme-cancel-btn');
  if (status) status.textContent = preview ? `Pratinjau: ${BK_THEMES[preview].label}. Belum diterapkan ke workspace.` : `Tema aktif: ${BK_THEMES[current].label}.`;
  applyBtn?.classList.toggle('hidden', !preview);
  cancelBtn?.classList.toggle('hidden', !preview);
}

function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('bk-theme', next); } catch (e) {}
  applyUserBg();
}

function applyUserBg() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const key = currentUser?.bg;
  const color = !isDark && key ? BG_THEMES[key] : null;
  if (color) document.documentElement.style.setProperty('--stone', color);
  else document.documentElement.style.removeProperty('--stone');
}

let musicBlobUrl = null;

async function setupMusic() {
  const btn = document.getElementById('music-toggle');
  const link = currentUser?.music;
  const m = (link || '').match(/\/d\/([a-zA-Z0-9_-]{10,})/) || (link || '').match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  const fileId = m ? m[1] : null;

  if (musicBlobUrl) { URL.revokeObjectURL(musicBlobUrl); musicBlobUrl = null; }
  const audio = document.getElementById('music-audio');
  audio.pause();
  document.getElementById('music-play-btn').textContent = '▶';

  if (!fileId) {
    btn.classList.add('hidden');
    document.getElementById('music-panel').classList.add('hidden');
    return;
  }
  btn.classList.remove('hidden');

  // Coba player custom (fetch langsung pake Drive API resmi) — kalau API key
  // masih dibatasin "Firebase-only", ini bakal gagal & OTOMATIS jatuh ke
  // player embed sederhana yang udah kebukti jalan, gak sampe blank/rusak.
  try {
    const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${firebaseConfig.apiKey}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('status ' + res.status);
    const blob = await res.blob();
    musicBlobUrl = URL.createObjectURL(blob);
    audio.src = musicBlobUrl;
    audio.volume = 0.4;
    document.getElementById('music-player-custom').classList.remove('hidden');
    document.getElementById('music-frame').classList.add('hidden');
    document.getElementById('music-frame').src = '';
  } catch (e) {
    console.warn('Player custom gagal, fallback ke embed Drive:', e);
    document.getElementById('music-frame').src = driveEmbedUrl(link) || '';
    document.getElementById('music-frame').classList.remove('hidden');
    document.getElementById('music-player-custom').classList.add('hidden');
  }
}

function toggleMusicPanel() {
  document.getElementById('music-panel').classList.toggle('hidden');
}

function toggleMusicPlay() {
  const audio = document.getElementById('music-audio');
  const btn = document.getElementById('music-play-btn');
  if (audio.paused) { audio.play().catch(() => showToast('Gagal muter — coba lagi')); btn.textContent = '⏸'; }
  else { audio.pause(); btn.textContent = '▶'; }
}

/* ---------- Login (Firebase Auth) ---------- */

async function loadTeamForLogin() {
  try {
    const snap = await db.collection('users').get();
    TEAM = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderLoginUserOptions();

    // Tetap sinkronkan nama/foto/daftar anggota setelah login.
    if (!unsubUsers) {
      unsubUsers = db.collection('users').onSnapshot(s => {
        TEAM = s.docs.map(d => ({ id: d.id, ...d.data() }));
        renderLoginUserOptions();
        if (currentUser) {
          const fresh = findUser(currentUser.id);
          if (fresh && !isMemberActive(fresh)) {
            const err = document.getElementById('login-error');
            if (err) err.textContent = 'Akun ini sudah dinonaktifkan. Hubungi pengurus.';
            auth.signOut();
            return;
          }
          if (fresh) currentUser = { ...fresh, authEmail: currentUser.authEmail, authUid: currentUser.authUid, accessRole: currentUser.accessRole };
          applyUserBg();
          if (chatTab === 'dm') renderDms();
          if (chatTab === 'groups') renderGroups();
          if (chatTab === 'comments') renderCommentPicker();
          if (!document.getElementById('view-settings')?.classList.contains('hidden')) renderSettings();
          if (!document.getElementById('view-home')?.classList.contains('hidden')) renderHome();
        }
      }, e => console.error('Daftar anggota listener', e));
    }
  } catch (e) {
    console.error('Gagal load daftar anggota', e);
    renderLoginUserOptions();
  }
}

function renderLoginUserOptions() {
  const el = document.getElementById('login-name');
  if (!el) return;
  el.innerHTML = activeTeam().map(u => `<option value="${escapeAttr(u.id)}">${escapeHtml(u.name || u.id)}</option>`).join('')
    || `<option value="">(belum ada data — seed dulu lewat seed.html)</option>`;
}

function setLoginMode(mode) {
  loginMode = mode === 'demo' ? 'demo' : 'member';
  document.getElementById('login-member-field')?.classList.toggle('hidden', loginMode !== 'member');
  document.getElementById('login-demo-field')?.classList.toggle('hidden', loginMode !== 'demo');
  document.querySelectorAll('[data-login-mode]').forEach(button => button.classList.toggle('is-active', button.dataset.loginMode === loginMode));
  const note = document.getElementById('login-note');
  if (note) note.textContent = loginMode === 'demo' ? 'Masukkan ID dan password demo dari admin. Akun ini berjalan di sandbox lokal.' : 'Pilih nama anggota dan isi password untuk masuk ke workspace tim.';
  const pass = document.getElementById('login-password');
  if (pass) pass.setAttribute('autocomplete', loginMode === 'demo' ? 'current-password' : 'current-password');
}

async function doLogin() {
  const id = loginMode === 'demo'
    ? String(document.getElementById('login-demo-id')?.value || '').trim().toLowerCase()
    : document.getElementById('login-name').value;
  const pass = document.getElementById('login-password').value;
  const errEl = document.getElementById('login-error');
  errEl.textContent = '';
  if (!id || !pass) { errEl.textContent = loginMode === 'demo' ? 'Masukkan ID demo dan password.' : 'Pilih nama & isi password dulu.'; return; }
  if (loginMode === 'demo' && !/^demo-[a-z0-9-]{3,55}$/.test(id)) { errEl.textContent = 'Format ID demo tidak valid. Gunakan ID lengkap dari admin.'; return; }
  try {
    await auth.signInWithEmailAndPassword(emailFor(id), pass);
  } catch (e) {
    errEl.textContent = 'Login gagal, periksa ID/nama dan password (' + e.code + ')';
  }
}

function doLogout() {
  closeMenu();
  auth.signOut();
}

auth.onAuthStateChanged(async user => {
  if (user) {
    if (teamLoadPromise) await teamLoadPromise;
    try {
      const accessRef = db.collection('accountAccess').doc(user.email);
      const accessSnap = await accessRef.get();
      if (!accessSnap.exists) {
        // Preserve the existing self-registration path for normal workspace members only.
        if (String(user.email || '').toLowerCase().startsWith('demo-')) throw new Error('Registry akun demo tidak ditemukan. Minta admin membuat ulang akun.');
        await accessRef.set({ email: user.email, userId: idFromEmail(user.email), active: true, role: 'member', accountType: 'member', createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      }
      const access = accessSnap.exists ? (accessSnap.data() || {}) : { active: true, role: 'member', accountType: 'member', userId: idFromEmail(user.email) };
      if (access.active === false) throw new Error('Akun ini sudah dinonaktifkan. Hubungi admin.');
      const userId = String(access.userId || idFromEmail(user.email));
      if (access.accountType === 'demo' || access.role === 'demo') {
        const demoSnap = await db.collection('demoAccounts').doc(user.uid).get();
        if (!demoSnap.exists) throw new Error('Profil akun demo tidak ditemukan. Minta admin memeriksa akun.');
        const demo = demoSnap.data() || {};
        const expiresAt = demo.expiresAt?.toDate ? demo.expiresAt.toDate() : new Date(demo.expiresAt || 0);
        if (demo.active !== true || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) throw new Error('Akun demo sudah kedaluwarsa atau dicabut. Hubungi admin.');
        currentUser = { id: userId, name: demo.name || 'Demo Guest', divisi: 'Demo', jabatan: 'Tamu Portofolio', active: true, status: 'aktif', accountType: 'demo', isDemo: true, accessRole: 'demo', demoUid: user.uid, demoExpiresAt: expiresAt, authEmail: user.email, authUid: user.uid };
        window.BK_AI_ALLOWED = false;
        document.body.classList.add('bk-demo-session');
        document.getElementById('login-screen').classList.add('hidden');
        document.getElementById('app-shell').classList.remove('hidden');
        projectsFirstLoadDone = true;
        stopNotifications();
        startLiveData();
        bindDemoRevocationListeners();
        showView('home');
        return;
      }

      const profile = findUser(userId) || { id: userId, name: userId };
      if (!isMemberActive(profile)) throw new Error('Profil akun ini nonaktif. Hubungi pengurus.');
      currentUser = { ...profile, accessRole: access.role || 'member', accountType: 'member' };
      currentUser.authEmail = user.email;
      currentUser.authUid = user.uid;
      window.BK_AI_ALLOWED = true;
      document.body.classList.remove('bk-demo-session');
      document.getElementById('login-screen').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      projectsFirstLoadDone = false;
      applyUserBg();
      setupMusic();
      await ensureDefaultGroup();
      startLiveData();
      showView('home');
      startNotifications();
      initNotificationSystem();
      handleProjectHash();
    } catch (error) {
      console.warn('Login ditolak:', error);
      const err = document.getElementById('login-error');
      if (err) err.textContent = error?.message || 'Akses akun tidak dapat diverifikasi.';
      await auth.signOut();
    }
  } else {
    if (unsubDemoAccess) { unsubDemoAccess(); unsubDemoAccess = null; }
    if (unsubDemoProfile) { unsubDemoProfile(); unsubDemoProfile = null; }
    if (demoExpiryTimer) { window.clearTimeout(demoExpiryTimer); demoExpiryTimer = null; }
    document.body.classList.remove('bk-demo-session');
    window.BKDemoWorkspace?.stop?.();
    window.BKIdeas?.stop?.();
    stopLiveData();
    stopChatMessages();
    stopNotifications();
    currentUser = null;
    window.BK_AI_ALLOWED = false;
    window.closeBatuKunciAI?.();
    window.resetBatuKunciAI?.();
    expandedProjectId = null;
    document.documentElement.style.removeProperty('--stone');
    if (musicBlobUrl) { URL.revokeObjectURL(musicBlobUrl); musicBlobUrl = null; }
    document.getElementById('music-audio').pause();
    document.getElementById('music-audio').removeAttribute('src');
    document.getElementById('music-frame').src = '';
    document.getElementById('music-panel').classList.add('hidden');
    document.getElementById('music-toggle').classList.add('hidden');
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('login-password').value = '';
    if (document.getElementById('login-demo-id')) document.getElementById('login-demo-id').value = '';
  }
});

function bindDemoRevocationListeners() {
  if (!isDemoAccount() || !currentUser?.authEmail || !currentUser?.demoUid) return;
  if (unsubDemoAccess) unsubDemoAccess();
  if (unsubDemoProfile) unsubDemoProfile();
  unsubDemoAccess = db.collection('accountAccess').doc(currentUser.authEmail).onSnapshot(snapshot => {
    if (!snapshot.exists || snapshot.data()?.active !== true) {
      showToast('Akses demo sudah dicabut oleh admin.');
      auth.signOut();
    }
  }, error => console.warn('Demo access listener:', error));
  unsubDemoProfile = db.collection('demoAccounts').doc(currentUser.demoUid).onSnapshot(snapshot => {
    const data = snapshot.exists ? snapshot.data() || {} : {};
    const expiry = data.expiresAt?.toDate ? data.expiresAt.toDate() : new Date(data.expiresAt || 0);
    if (data.active !== true || !Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      showToast('Masa akses demo sudah berakhir.');
      auth.signOut();
    }
  }, error => console.warn('Demo profile listener:', error));
  scheduleDemoExpiryCheck();
}

function scheduleDemoExpiryCheck() {
  if (demoExpiryTimer) window.clearTimeout(demoExpiryTimer);
  if (!isDemoAccount() || !currentUser?.demoExpiresAt) return;
  const remaining = currentUser.demoExpiresAt.getTime() - Date.now();
  if (remaining <= 0) {
    showToast('Masa akses demo sudah berakhir.');
    auth.signOut();
    return;
  }
  // Check in bounded intervals so a 30-day demo does not log out early at the browser timeout limit.
  demoExpiryTimer = window.setTimeout(scheduleDemoExpiryCheck, Math.min(remaining, 12 * 60 * 60 * 1000));
}

/* ---------- Live data (Firestore real-time) ---------- */

function startLiveData() {
  if (isDemoAccount()) {
    PROJECTS = []; GALLERY = []; ALBUMS = []; DRIVE_ACCOUNTS = [];
    projectsFirstLoadDone = true;
    window.BKDemoWorkspace?.start?.(currentUser, db);
    return;
  }
  if (unsubWorkspaceAppearance) unsubWorkspaceAppearance();
  unsubWorkspaceAppearance = db.collection('workspaceSettings').doc('appearance').onSnapshot(doc => {
    const data = doc.exists ? (doc.data() || {}) : {};
    workspacePreviewSkin = null;
    applyWorkspaceSkin(BK_THEMES[data.skin] ? data.skin : 'original');
    renderThemePicker();
  }, error => console.warn('workspace appearance listener:', error));
  startDutyScheduleListener();
  startScheduleSpinnerListener();
  unsubProjects = db.collection('projects').onSnapshot(snap => {
    PROJECTS = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    migrateLegacyProjectVisibility(snap.docs);
    const validIds = new Set(PROJECTS.map(p => p.id));
    Object.keys(projectCommentUnsubs).forEach(id => {
      if (!validIds.has(id)) { try { projectCommentUnsubs[id](); } catch(e) {} delete projectCommentUnsubs[id]; delete projectCommentCache[id]; }
    });
    projectsFirstLoadDone = true;
    renderHome();
  }, e => {
    console.error('projects listener', e);
    projectsFirstLoadDone = true;
    const list = document.getElementById('project-list');
    if (list) list.innerHTML = `<div class="empty-state project-load-error"><p>Project belum bisa dimuat.</p><small>${escapeHtml(e && e.code ? e.code : 'Periksa koneksi dan izin Firestore, lalu muat ulang.')}</small><button class="btn btn-ghost btn-sm" onclick="location.reload()">Coba lagi</button></div>`;
  });

  unsubDrive = db.collection('driveAccounts').onSnapshot(snap => {
    DRIVE_ACCOUNTS = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderSettings();
  }, e => console.error('driveAccounts listener', e));

  unsubGallery = db.collection('gallery').onSnapshot(snap => {
    GALLERY = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderGallery();
  }, e => console.error('gallery listener', e));

  unsubAlbums = db.collection('albums').onSnapshot(snap => {
    ALBUMS = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderGallery();
  }, e => console.error('albums listener', e));


}

function stopLiveData() {
  if (unsubDemoAccounts) { unsubDemoAccounts(); unsubDemoAccounts = null; }
  if (isDemoAccount()) window.BKDemoWorkspace?.stop?.();
  if (unsubWorkspaceAppearance) { unsubWorkspaceAppearance(); unsubWorkspaceAppearance = null; }
  Object.keys(projectCommentUnsubs).forEach(id => { try { projectCommentUnsubs[id](); } catch(e) {} delete projectCommentUnsubs[id]; });
  Object.keys(projectCommentCache).forEach(id => delete projectCommentCache[id]);
  unsubProjects && unsubProjects();
  unsubDrive && unsubDrive();
  unsubGallery && unsubGallery();
  unsubAlbums && unsubAlbums();
  unsubDutySchedule && unsubDutySchedule();
  unsubDutySchedule = null;
  unsubScheduleSpinner && unsubScheduleSpinner();
  unsubScheduleSpinner = null;
}

/* ---------- Menu & navigasi ---------- */

function toggleMenu() {
  const menu = document.getElementById('dropdown-menu');
  const btn = document.getElementById('menu-btn');
  if (!menu || !btn) return;
  const willOpen = menu.classList.contains('hidden');
  menu.classList.toggle('hidden', !willOpen);
  btn.setAttribute('aria-expanded', String(willOpen));
  btn.setAttribute('aria-label', willOpen ? 'Tutup menu' : 'Buka menu');
}
function closeMenu() {
  const menu = document.getElementById('dropdown-menu');
  const btn = document.getElementById('menu-btn');
  if (menu) menu.classList.add('hidden');
  if (btn) {
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Buka menu');
  }
}

function toggleMobileNav() {
  const nav = document.querySelector('.mobile-bottom-nav');
  const btn = document.querySelector('.mobile-nav-collapse');
  if (!nav || !btn) return;
  const collapsed = !nav.classList.contains('is-collapsed');
  nav.classList.toggle('is-collapsed', collapsed);
  document.body.classList.toggle('mobile-nav-collapsed', collapsed);
  btn.textContent = collapsed ? '⌃' : '⌄';
  btn.setAttribute('aria-expanded', String(!collapsed));
  btn.setAttribute('aria-label', collapsed ? 'Tampilkan navigasi bawah' : 'Sembunyikan navigasi bawah');
}

function showView(view) {
  closeMenu();
  if (isDemoAccount()) {
    if (view === 'settings') {
      ['home','upload','gallery','ideas','chat','schedule','ai','settings'].forEach(v => document.getElementById('view-' + v)?.classList.toggle('hidden', v !== 'settings'));
      renderSettings();
      document.querySelectorAll('[data-nav]').forEach(btn => btn.classList.toggle('active', btn.dataset.nav === 'settings'));
    } else {
      ['home','upload','gallery','ideas','chat','schedule','ai','settings'].forEach(v => document.getElementById('view-' + v)?.classList.toggle('hidden', v !== 'home'));
      const tabMap = { upload: 'projects', gallery: 'assets', ideas: 'ideas', schedule: 'schedule', chat: 'overview', ai: 'overview' };
      window.BKDemoWorkspace?.setTab?.(tabMap[view] || 'overview');
      document.querySelectorAll('[data-nav]').forEach(btn => btn.classList.toggle('active', btn.dataset.nav === 'home'));
    }
    window.scrollTo(0, 0);
    return;
  }
  if (view !== 'upload') window.BKIdeas?.cancelConversion?.();
  ['home', 'upload', 'gallery', 'ideas', 'chat', 'schedule', 'ai', 'settings'].forEach(v =>
    document.getElementById('view-' + v).classList.toggle('hidden', v !== view)
  );
  if (view === 'home') renderHome();
  if (view === 'upload') renderUploadForm();
  if (view === 'gallery') renderGallery();
  if (view === 'ideas') window.BKIdeas?.open?.();
  if (view === 'settings') renderSettings();
  if (view === 'chat') renderChat();
  if (view === 'schedule') { renderDutyEditor(); renderScheduleSpinner(); }

  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.nav === view);
  });

  const el = document.getElementById('view-' + view);
  el.classList.remove('view-enter');
  void el.offsetWidth; // restart animasi
  el.classList.add('view-enter');
  window.BKUI?.animatePage?.(el);
  window.BKUI?.refreshIcons?.();
  // Switching workspace sections should start at their heading, not restore a stale mid-page scroll.
  window.scrollTo(0, 0);
}

function openViewMode() {
  closeMenu();
  window.open('view.html', '_blank');
}

/* ---------- Home ---------- */

function handleProjectHash() {
  const match = String(location.hash || '').match(/project=([^&]+)/);
  if (!match) return;
  const id = decodeURIComponent(match[1]);
  if (!PROJECTS.some(p => p.id === id)) { setTimeout(handleProjectHash, 700); return; }
  expandedProjectId = id;
  activeTab = 'belum';
  setProjectSort(projectSort);
  history.replaceState(null, '', location.pathname + location.search);
}

function setTab(tab) {
  activeTab = tab;
  document.getElementById('tab-belum').classList.toggle('active', tab === 'belum');
  document.getElementById('tab-arsip').classList.toggle('active', tab === 'arsip');
  const indicator = document.getElementById('tab-indicator');
  if (indicator) indicator.style.transform = tab === 'arsip' ? 'translateX(100%)' : 'translateX(0)';
  renderHome();
}

function setProjectSort(value) {
  projectSort = value === 'newest' ? 'newest' : 'oldest';
  const select = document.getElementById('project-sort');
  if (select) select.value = projectSort;
  renderHome();
}

function projectDeadlineValue(p) {
  const t = Date.parse(String(p?.deadline || '') + 'T00:00:00');
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
}

function loadProjectDetailComments(projectId) {
  if (!projectId || projectCommentUnsubs[projectId]) return;
  projectCommentUnsubs[projectId] = db.collection('projects').doc(projectId).collection('comments')
    .orderBy('createdAt', 'asc')
    .limitToLast(8)
    .onSnapshot(snap => {
      projectCommentCache[projectId] = snap.docs.map(d => ({ id:d.id, ...d.data() }));
      if (expandedProjectId === projectId) renderHome();
    }, err => {
      console.warn('project detail comments', err);
      projectCommentCache[projectId] = [];
      if (expandedProjectId === projectId) renderHome();
    });
}

function projectDetailCommentsHtml(projectId) {
  const comments = projectCommentCache[projectId];
  if (!comments) return '<div class="project-comments-state">Memuat komentar…</div>';
  if (!comments.length) return '<div class="project-comments-state">Belum ada komentar. Mulai obrolannya lewat tombol Komentar.</div>';
  return `<div class="project-comments-list">${comments.map(c => messageHtml(c)).join('')}</div>`;
}

function localDateOnly(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function mondayOf(date) {
  const d = localDateOnly(date);
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return d;
}
function dateLabel(d) { return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }); }
function getDutyPeriod(now = new Date()) {
  const start = mondayOf(now);
  const end = new Date(start); end.setDate(end.getDate() + 6);
  return { start, end, label: `${dateLabel(start)}–${dateLabel(end)} ${end.getFullYear()}` };
}
function getDutyWeek(cycleLength, anchorMonday, anchorWeek = 1) {
  const anchor = new Date(`${anchorMonday}T00:00:00`);
  const currentMonday = mondayOf(new Date());
  const weeks = Math.floor((currentMonday - anchor) / 604800000);
  return ((anchorWeek - 1 + weeks) % cycleLength + cycleLength) % cycleLength + 1;
}

function normalizeDutySchedule(raw = {}) {
  const copyRoster = (list, fallback, count) => Array.from({ length: count }, (_, i) => {
    const item = Array.isArray(list) ? list[i] : null;
    const names = Array.isArray(item?.names) ? item.names.map(x => String(x || '').trim()).filter(Boolean) : fallback[i].names;
    const pic = String(item?.pic || '').trim();
    return { names: names.length ? names : fallback[i].names.slice(), pic: names.includes(pic) ? pic : '' };
  });
  return {
    mediaAnchorMonday: /^\d{4}-\d{2}-\d{2}$/.test(raw.mediaAnchorMonday || '') ? raw.mediaAnchorMonday : DUTY_DEFAULTS.mediaAnchorMonday,
    managerialAnchorMonday: /^\d{4}-\d{2}-\d{2}$/.test(raw.managerialAnchorMonday || '') ? raw.managerialAnchorMonday : DUTY_DEFAULTS.managerialAnchorMonday,
    media: copyRoster(raw.media, DUTY_DEFAULTS.media, 4),
    humas: copyRoster(raw.humas, DUTY_DEFAULTS.humas, 4),
    managerial: copyRoster(raw.managerial, DUTY_DEFAULTS.managerial, 3)
  };
}

function startDutyScheduleListener() {
  if (unsubDutySchedule) unsubDutySchedule();
  unsubDutySchedule = db.collection('workspaceSettings').doc('dutySchedule').onSnapshot(doc => {
    DUTY_SCHEDULE = normalizeDutySchedule(doc.exists ? doc.data() : DUTY_DEFAULTS);
    if (!document.getElementById('view-home')?.classList.contains('hidden')) renderHome();
  }, err => console.error('duty schedule listener', err));
}

function dutyRosterEditor(teamKey, teamLabel, count, hasPic = false) {
  const rows = DUTY_SCHEDULE[teamKey] || DUTY_DEFAULTS[teamKey];
  return `<section class="duty-editor-team"><div class="duty-editor-team-head"><strong>${teamLabel}</strong><small>${count} minggu · ${hasPic ? 'PIC dapat diatur per minggu' : 'daftar anggota per minggu'}</small></div>
    <div class="duty-editor-grid">${rows.map((r, i) => `<article class="duty-editor-row"><div class="duty-editor-row-title">MG ${i + 1}</div>
      <label>Anggota <input id="duty-${teamKey}-${i + 1}-names" type="text" value="${escapeAttr(r.names.join(', '))}" placeholder="Pisahkan nama dengan koma"></label>
      ${hasPic ? `<label>PIC <input id="duty-${teamKey}-${i + 1}-pic" type="text" value="${escapeAttr(r.pic || '')}" placeholder="Nama PIC (opsional)"></label>` : ''}
    </article>`).join('')}</div></section>`;
}

function renderDutyEditor() {
  const wrap = document.getElementById('duty-editor-content');
  if (!wrap) return;
  wrap.innerHTML = `
    <div class="duty-anchor-grid">
      <label>Awal siklus Media & Humas<input id="duty-media-anchor" type="date" value="${DUTY_SCHEDULE.mediaAnchorMonday}"><small>Harus hari Senin. Siklus keduanya berjalan bersama.</small></label>
      <label>Awal siklus Manajerial<input id="duty-managerial-anchor" type="date" value="${DUTY_SCHEDULE.managerialAnchorMonday}"><small>Harus hari Senin. Siklus 3 minggu mandiri.</small></label>
    </div>
    ${dutyRosterEditor('media', 'Tim Media', 4, true)}
    ${dutyRosterEditor('humas', 'Tim Humas', 4, false)}
    ${dutyRosterEditor('managerial', 'Tim Manajerial', 3, false)}
    <div class="duty-editor-actions"><p>Semua anggota aktif dapat mengubah jadwal. Perubahan langsung tersinkron ke Home seluruh anggota.</p><button type="button" class="btn btn-primary" onclick="saveDutySchedule()"><i data-lucide="save"></i> Simpan Jadwal</button></div>`;
  window.BKUI?.renderDutyCalendar?.(DUTY_SCHEDULE);
  window.BKUI?.refreshIcons?.();
}

async function saveDutySchedule() {
  if (!currentUser || !isMemberActive(currentUser)) return showToast('Hanya anggota aktif yang bisa mengubah jadwal.');
  const mediaAnchorMonday = document.getElementById('duty-media-anchor')?.value || '';
  const managerialAnchorMonday = document.getElementById('duty-managerial-anchor')?.value || '';
  for (const [label, value] of [['Media & Humas', mediaAnchorMonday], ['Manajerial', managerialAnchorMonday]]) {
    if (!value || new Date(`${value}T00:00:00`).getDay() !== 1) return showToast(`Tanggal awal siklus ${label} harus hari Senin.`);
  }
  const collect = (team, count, withPic = false) => Array.from({ length: count }, (_, i) => {
    const names = String(document.getElementById(`duty-${team}-${i + 1}-names`)?.value || '').split(',').map(x => x.trim()).filter(Boolean);
    const pic = withPic ? String(document.getElementById(`duty-${team}-${i + 1}-pic`)?.value || '').trim() : '';
    if (!names.length) throw new Error(`${team} MG ${i + 1} belum memiliki anggota.`);
    if (pic && !names.some(n => n.toLowerCase() === pic.toLowerCase())) throw new Error(`PIC ${pic} harus termasuk anggota ${team} MG ${i + 1}.`);
    return { names, pic };
  });
  try {
    const next = {
      mediaAnchorMonday, managerialAnchorMonday,
      media: collect('media', 4, true),
      humas: collect('humas', 4, false),
      managerial: collect('managerial', 3, false),
      updatedBy: currentUser.id,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    await db.collection('workspaceSettings').doc('dutySchedule').set(next);
    DUTY_SCHEDULE = normalizeDutySchedule(next);
    renderWeeklyDutyBoard();
    window.BKUI?.renderDutyCalendar?.(DUTY_SCHEDULE);
    showToast('Jadwal berhasil disimpan dan disinkronkan.');
  } catch (e) { showToast('Jadwal belum tersimpan: ' + (e?.message || e)); }
}

/* ---------- Schedule Spinner: random period draw + fixed recipient rotation ---------- */
function normalizeScheduleSpinner(raw = {}) {
  const items = Array.isArray(raw.items) ? raw.items.map(item => ({
    id: String(item?.id || ''),
    text: String(item?.text || '').trim()
  })).filter(item => item.id && item.text).slice(0, 250) : [];
  const assignments = Array.isArray(raw.assignments) ? raw.assignments.map((item, index) => {
    const personIndex = Number.isInteger(Number(item?.personIndex))
      ? ((Number(item.personIndex) % SCHEDULE_SPINNER_PEOPLE.length) + SCHEDULE_SPINNER_PEOPLE.length) % SCHEDULE_SPINNER_PEOPLE.length
      : Math.max(0, SCHEDULE_SPINNER_PEOPLE.indexOf(String(item?.person || '')));
    return {
      id: String(item?.id || `legacy-${index}`),
      itemId: String(item?.itemId || ''),
      text: String(item?.text || '').trim(),
      personIndex,
      person: SCHEDULE_SPINNER_PEOPLE[personIndex],
      spinNumber: Number(item?.spinNumber) || index + 1,
      assignedAt: item?.assignedAt || null
    };
  }).filter(item => item.text).slice(-500) : [];
  const rawNext = Number(raw.nextPersonIndex);
  const nextPersonIndex = Number.isFinite(rawNext)
    ? ((Math.trunc(rawNext) % SCHEDULE_SPINNER_PEOPLE.length) + SCHEDULE_SPINNER_PEOPLE.length) % SCHEDULE_SPINNER_PEOPLE.length
    : assignments.length % SCHEDULE_SPINNER_PEOPLE.length;
  return { items, assignments, nextPersonIndex };
}

function scheduleSpinnerRef() {
  return db.collection('workspaceSettings').doc(SCHEDULE_SPINNER_DOC);
}

function startScheduleSpinnerListener() {
  if (unsubScheduleSpinner) unsubScheduleSpinner();
  unsubScheduleSpinner = scheduleSpinnerRef().onSnapshot(doc => {
    SCHEDULE_SPINNER_STATE = normalizeScheduleSpinner(doc.exists ? doc.data() : {});
    renderScheduleSpinner();
  }, error => {
    console.error('schedule spinner listener', error);
    const display = document.getElementById('schedule-spinner-display');
    if (display) display.textContent = 'Spinner belum bisa dimuat';
    showToast('Data Spinner belum bisa dimuat. Periksa koneksi dan aturan Firestore.');
  });
}

function scheduleSpinnerId() {
  return `spin_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

function renderScheduleSpinner() {
  const queue = document.getElementById('schedule-spinner-queue');
  const peopleWrap = document.getElementById('schedule-spinner-people');
  if (!queue || !peopleWrap) return;
  const state = normalizeScheduleSpinner(SCHEDULE_SPINNER_STATE);
  const nextPerson = SCHEDULE_SPINNER_PEOPLE[state.nextPersonIndex];
  const display = document.getElementById('schedule-spinner-display');
  const stageState = document.getElementById('schedule-spinner-state');
  const nextLabel = document.getElementById('schedule-spinner-next');
  const remainingLabel = document.getElementById('schedule-spinner-remaining');
  const queueCount = document.getElementById('schedule-spinner-queue-count');
  const turnLabel = document.getElementById('schedule-spinner-turn');
  const spinButton = document.getElementById('schedule-spinner-trigger');
  const undoButton = document.getElementById('schedule-spinner-undo');

  const lastAssignment = state.assignments[state.assignments.length - 1];
  if (display && !scheduleSpinnerBusy) display.textContent = lastAssignment?.text || (state.items.length ? 'Siap untuk diundi' : 'Belum ada periode');
  if (stageState && !scheduleSpinnerBusy) stageState.textContent = lastAssignment ? `HASIL SPIN #${lastAssignment.spinNumber}` : (state.items.length ? 'SIAP DIUNDI' : 'SPINNER KOSONG');
  if (nextLabel) nextLabel.textContent = state.items.length ? `Hasil berikutnya akan masuk ke ${nextPerson}.` : 'Tambahkan daftar tanggal untuk memulai.';
  if (remainingLabel) remainingLabel.textContent = `${state.items.length} periode tersedia`;
  if (queueCount) queueCount.textContent = `${state.items.length} item`;
  if (turnLabel) turnLabel.textContent = `Giliran berikutnya: ${nextPerson}`;
  if (spinButton) spinButton.disabled = scheduleSpinnerBusy || state.items.length === 0;
  if (undoButton) { undoButton.hidden = !lastAssignment; undoButton.disabled = scheduleSpinnerBusy || !lastAssignment; }

  queue.innerHTML = state.items.length ? state.items.map((item, index) => `
    <div class="schedule-spinner-queue-item"><span class="schedule-spinner-queue-index">${String(index + 1).padStart(2, '0')}</span><span class="schedule-spinner-queue-text">${escapeHtml(item.text)}</span><button type="button" class="schedule-spinner-remove" onclick="removeScheduleSpinnerItem('${escapeAttr(item.id)}')" aria-label="Hapus ${escapeAttr(item.text)} dari antrean" ${scheduleSpinnerBusy ? 'disabled' : ''}>Hapus</button></div>`).join('')
    : '<div class="schedule-spinner-empty">Belum ada item yang dimasukkan.</div>';

  peopleWrap.innerHTML = SCHEDULE_SPINNER_PEOPLE.map((name, personIndex) => {
    const assigned = state.assignments.filter(item => item.personIndex === personIndex);
    return `<article class="schedule-spinner-person${assigned.length ? ' has-result' : ''}">
      <div class="schedule-spinner-person-name"><span>${String(personIndex + 1).padStart(2, '0')}</span><strong>${escapeHtml(name)}</strong><small>${assigned.length} hasil</small></div>
      <div class="schedule-spinner-person-items">${assigned.length ? assigned.map(item => `<div class="schedule-spinner-assignment"><span class="schedule-spinner-assignment-no">#${item.spinNumber}</span><span class="schedule-spinner-assignment-text">${escapeHtml(item.text)}</span><button type="button" class="schedule-spinner-assignment-remove" onclick="returnScheduleSpinnerAssignment('${escapeAttr(item.id)}')" aria-label="Kembalikan ${escapeAttr(item.text)} ke antrean untuk diundi ulang" ${scheduleSpinnerBusy ? 'disabled' : ''}>Ulangi</button><button type="button" class="schedule-spinner-assignment-delete" onclick="deleteScheduleSpinnerAssignment('${escapeAttr(item.id)}')" aria-label="Hapus permanen hasil ${escapeAttr(item.text)}" ${scheduleSpinnerBusy ? 'disabled' : ''}>Hapus</button></div>`).join('') : '<span class="schedule-spinner-no-result">Belum mendapat giliran</span>'}</div>
    </article>`;
  }).join('');
  window.BKUI?.refreshIcons?.();
}

async function addScheduleSpinnerItems() {
  if (!currentUser || !isMemberActive(currentUser)) return showToast('Login sebagai anggota aktif untuk menggunakan Spinner.');
  const input = document.getElementById('schedule-spinner-input');
  const lines = String(input?.value || '').split(/\r?\n/).map(text => text.trim()).filter(Boolean);
  if (!lines.length) return showToast('Isi minimal satu periode tanggal terlebih dahulu.');
  if (lines.length > 100) return showToast('Maksimal 100 periode bisa ditambahkan sekaligus.');
  if (lines.some(text => text.length > 120)) return showToast('Setiap periode maksimal 120 karakter.');
  try {
    const ref = scheduleSpinnerRef();
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const current = normalizeScheduleSpinner(snapshot.exists ? snapshot.data() : {});
      const known = new Set([...current.items, ...current.assignments].map(item => item.text.toLocaleLowerCase()));
      const fresh = lines.filter(text => {
        const key = text.toLocaleLowerCase();
        if (known.has(key)) return false;
        known.add(key);
        return true;
      });
      if (!fresh.length) throw new Error('Semua periode tersebut sudah ada di antrean atau sudah pernah diundi.');
      if (current.items.length + fresh.length > 250) throw new Error('Antrean maksimal 250 periode.');
      const next = {
        items: [...current.items, ...fresh.map(text => ({ id: scheduleSpinnerId(), text }))],
        assignments: current.assignments,
        nextPersonIndex: current.nextPersonIndex,
        updatedBy: currentUser.id,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      transaction.set(ref, next);
      return { state: normalizeScheduleSpinner(next), added: fresh.length };
    });
    SCHEDULE_SPINNER_STATE = result.state;
    if (input) input.value = '';
    renderScheduleSpinner();
    showToast(`${result.added} periode berhasil ditambahkan ke Spinner.`);
  } catch (error) {
    showToast('Periode belum ditambahkan: ' + (error?.message || error));
  }
}

async function removeScheduleSpinnerItem(itemId) {
  if (!currentUser || !isMemberActive(currentUser) || scheduleSpinnerBusy) return;
  try {
    const ref = scheduleSpinnerRef();
    const next = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const current = normalizeScheduleSpinner(snapshot.exists ? snapshot.data() : {});
      const items = current.items.filter(item => item.id !== itemId);
      if (items.length === current.items.length) throw new Error('Item sudah tidak ada di antrean.');
      const value = {
        items,
        assignments: current.assignments,
        nextPersonIndex: current.nextPersonIndex,
        updatedBy: currentUser.id,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      transaction.set(ref, value);
      return normalizeScheduleSpinner(value);
    });
    SCHEDULE_SPINNER_STATE = next;
    renderScheduleSpinner();
    showToast('Periode dihapus dari antrean.');
  } catch (error) {
    showToast('Item belum bisa dihapus: ' + (error?.message || error));
  }
}

async function returnScheduleSpinnerAssignment(assignmentId) {
  if (!currentUser || !isMemberActive(currentUser) || scheduleSpinnerBusy) return;
  const assignment = SCHEDULE_SPINNER_STATE.assignments.find(item => item.id === assignmentId);
  if (!assignment) return showToast('Hasil undian sudah tidak ditemukan.');
  const confirmed = window.confirm(`Kembalikan periode "${assignment.text}" ke antrean? Periode ini bisa diundi kembali.`);
  if (!confirmed) return;
  try {
    const ref = scheduleSpinnerRef();
    const next = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const current = normalizeScheduleSpinner(snapshot.exists ? snapshot.data() : {});
      const target = current.assignments.find(item => item.id === assignmentId);
      if (!target) throw new Error('Hasil undian sudah tidak ditemukan.');
      if (current.items.some(item => item.id === target.itemId)) throw new Error('Periode tersebut sudah berada di antrean.');
      const isLatest = current.assignments[current.assignments.length - 1]?.id === target.id;
      const value = {
        items: [...current.items, { id: target.itemId || scheduleSpinnerId(), text: target.text }],
        assignments: current.assignments.filter(item => item.id !== assignmentId),
        nextPersonIndex: isLatest ? target.personIndex : current.nextPersonIndex,
        updatedBy: currentUser.id,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      transaction.set(ref, value);
      return normalizeScheduleSpinner(value);
    });
    SCHEDULE_SPINNER_STATE = next;
    renderScheduleSpinner();
    showToast('Periode dikembalikan ke antrean untuk diundi ulang.');
  } catch (error) {
    showToast('Periode belum bisa dikembalikan: ' + (error?.message || error));
  }
}

async function deleteScheduleSpinnerAssignment(assignmentId) {
  if (!currentUser || !isMemberActive(currentUser) || scheduleSpinnerBusy) return;
  const existing = SCHEDULE_SPINNER_STATE.assignments.find(item => item.id === assignmentId);
  if (!existing) return showToast('Hasil undian sudah tidak ditemukan.');
  const confirmed = window.confirm(`Hapus permanen hasil "${existing.text}"? Periode tidak dikembalikan ke antrean. Kamu bisa memasukkan tanggal yang sudah diperbaiki sebagai item baru.`);
  if (!confirmed) return;
  try {
    const ref = scheduleSpinnerRef();
    const next = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const current = normalizeScheduleSpinner(snapshot.exists ? snapshot.data() : {});
      const targetIndex = current.assignments.findIndex(item => item.id === assignmentId);
      if (targetIndex < 0) throw new Error('Hasil undian sudah tidak ditemukan.');
      const target = current.assignments[targetIndex];
      const isLatest = targetIndex === current.assignments.length - 1;
      const value = {
        items: current.items,
        assignments: current.assignments.filter(item => item.id !== assignmentId),
        nextPersonIndex: isLatest ? target.personIndex : current.nextPersonIndex,
        updatedBy: currentUser.id,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      transaction.set(ref, value);
      return normalizeScheduleSpinner(value);
    });
    SCHEDULE_SPINNER_STATE = next;
    renderScheduleSpinner();
    showToast('Hasil undian dihapus. Periode bisa dimasukkan ulang dengan tanggal yang benar.');
  } catch (error) {
    showToast('Hasil belum bisa dihapus: ' + (error?.message || error));
  }
}

async function undoLastScheduleSpinnerSpin() {
  if (!currentUser || !isMemberActive(currentUser) || scheduleSpinnerBusy) return;
  const latest = SCHEDULE_SPINNER_STATE.assignments[SCHEDULE_SPINNER_STATE.assignments.length - 1];
  if (!latest) return showToast('Belum ada hasil yang bisa dibatalkan.');
  const confirmed = window.confirm(`Batalkan hasil terakhir "${latest.text}" dari ${latest.person} dan masukkan kembali ke antrean? Giliran ${latest.person} akan diulang.`);
  if (!confirmed) return;
  try {
    const ref = scheduleSpinnerRef();
    const next = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const current = normalizeScheduleSpinner(snapshot.exists ? snapshot.data() : {});
      const last = current.assignments[current.assignments.length - 1];
      if (!last || last.id !== latest.id) throw new Error('Hasil terbaru berubah. Muat ulang sebelum mencoba lagi.');
      const value = {
        items: [...current.items, { id: last.itemId || scheduleSpinnerId(), text: last.text }],
        assignments: current.assignments.slice(0, -1),
        nextPersonIndex: last.personIndex,
        updatedBy: currentUser.id,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      transaction.set(ref, value);
      return normalizeScheduleSpinner(value);
    });
    SCHEDULE_SPINNER_STATE = next;
    renderScheduleSpinner();
    showToast(`Spin terakhir dibatalkan. Giliran ${latest.person} dipulihkan.`);
  } catch (error) {
    showToast('Spin terakhir belum bisa dibatalkan: ' + (error?.message || error));
  }
}

async function spinScheduleSpinner() {
  if (!currentUser || !isMemberActive(currentUser) || scheduleSpinnerBusy) return;
  if (!SCHEDULE_SPINNER_STATE.items.length) return showToast('Antrean Spinner masih kosong.');
  scheduleSpinnerBusy = true;
  const stage = document.getElementById('schedule-spinner-stage');
  const display = document.getElementById('schedule-spinner-display');
  const stageState = document.getElementById('schedule-spinner-state');
  const startedAt = Date.now();
  let previewIndex = 0;
  if (stage) stage.classList.add('is-spinning');
  if (stageState) stageState.textContent = 'SEDANG MENGUNDI';
  if (display) display.textContent = 'Mengacak periode…';
  renderScheduleSpinner();
  const previewTimer = setInterval(() => {
    const items = SCHEDULE_SPINNER_STATE.items;
    if (display && items.length) {
      display.textContent = items[previewIndex % items.length].text;
      previewIndex += 1;
    }
  }, 85);

  try {
    const ref = scheduleSpinnerRef();
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const current = normalizeScheduleSpinner(snapshot.exists ? snapshot.data() : {});
      if (!current.items.length) throw new Error('Tidak ada periode tersisa untuk diundi.');
      const pickedIndex = Math.floor(Math.random() * current.items.length);
      const picked = current.items[pickedIndex];
      const personIndex = current.nextPersonIndex;
      const assignment = {
        id: scheduleSpinnerId(),
        itemId: picked.id,
        text: picked.text,
        personIndex,
        person: SCHEDULE_SPINNER_PEOPLE[personIndex],
        spinNumber: (current.assignments[current.assignments.length - 1]?.spinNumber || 0) + 1,
        assignedAt: new Date().toISOString()
      };
      const value = {
        items: current.items.filter(item => item.id !== picked.id),
        assignments: [...current.assignments, assignment],
        nextPersonIndex: (personIndex + 1) % SCHEDULE_SPINNER_PEOPLE.length,
        updatedBy: currentUser.id,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      transaction.set(ref, value);
      return { state: normalizeScheduleSpinner(value), assignment };
    });

    const animationWait = Math.max(0, 1500 - (Date.now() - startedAt));
    if (animationWait) await new Promise(resolve => setTimeout(resolve, animationWait));
    SCHEDULE_SPINNER_STATE = result.state;
    renderScheduleSpinner();
    if (display) display.textContent = result.assignment.text;
    if (stageState) stageState.textContent = `HASIL SPIN #${result.assignment.spinNumber}`;
    showToast(`${result.assignment.text} masuk ke ${result.assignment.person}.`);
  } catch (error) {
    showToast('Spinner gagal dijalankan: ' + (error?.message || error));
  } finally {
    clearInterval(previewTimer);
    if (stage) stage.classList.remove('is-spinning');
    scheduleSpinnerBusy = false;
    renderScheduleSpinner();
  }
}

function dutyMemberMarkup(name, pic) {
  const user = TEAM.find(u => {
    const n = String(u.name || '').toLowerCase();
    const target = name.toLowerCase();
    return n === target || n.split(' ').some(part => part === target || part.startsWith(target));
  });
  const initialsText = (user?.name || name).split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
  return `<div class="duty-member">${user?.photo ? avatarHtml(user, 'avatar-sm') : `<span class="duty-avatar">${escapeHtml(initialsText)}</span>`}<span class="duty-member-name">${escapeHtml(name)}${String(pic || '').toLowerCase() === String(name || '').toLowerCase() ? '<small>PIC</small>' : ''}</span></div>`;
}
function dutyTeamCard(title, icon, week, roster, meta = '') {
  return `<article class="duty-team-card"><div class="duty-team-top"><span class="duty-team-icon">${icon}</span><div><strong>${title}</strong><small>${meta || `Minggu ${week}`}</small></div><span class="duty-week-tag">${week ? `MG ${week}` : 'ROTASI'}</span></div><div class="duty-members">${roster.names.map(n => dutyMemberMarkup(n, roster.pic)).join('')}</div></article>`;
}
function renderWeeklyDutyBoard() {
  const wrap = document.getElementById('weekly-duty-cards');
  if (!wrap) return;
  const period = getDutyPeriod();
  const mediaWeek = getDutyWeek(4, DUTY_SCHEDULE.mediaAnchorMonday, 4);
  const humasWeek = mediaWeek;
  const managerialWeek = getDutyWeek(3, DUTY_SCHEDULE.managerialAnchorMonday, 1);
  const mediaRoster = DUTY_SCHEDULE.media[mediaWeek - 1];
  const humasRoster = DUTY_SCHEDULE.humas[humasWeek - 1];
  const managerialRoster = DUTY_SCHEDULE.managerial[managerialWeek - 1];
  const periodEl = document.getElementById('weekly-duty-period');
  const weekEl = document.getElementById('weekly-duty-week');
  if (periodEl) periodEl.textContent = period.label;
  if (weekEl) { weekEl.textContent = `MEDIA/HUMAS ${mediaWeek} · MAN ${managerialWeek}`; weekEl.title = `Media/Humas MG ${mediaWeek}; Manajerial MG ${managerialWeek}`; }
  wrap.innerHTML = dutyTeamCard('Tim Media', '✦', mediaWeek, mediaRoster, 'Rotasi 4 minggu') +
    dutyTeamCard('Tim Humas', '✧', humasWeek, humasRoster, 'Rotasi 4 minggu') +
    dutyTeamCard('Tim Manajerial', '⌘', managerialWeek, managerialRoster, 'Rotasi 3 minggu');
  window.BKUI?.mountDutySwiper?.(wrap);
  const note = document.getElementById('weekly-duty-note');
  if (note) note.textContent = 'Media dan Humas berjalan bersama dalam siklus 4 minggu. Manajerial berjalan mandiri dalam siklus 3 minggu.';
}

function renderHome() {
  if (isDemoAccount()) { window.BKDemoWorkspace?.render?.(); return; }
  renderWeeklyDutyBoard();
  const greet = document.getElementById('home-greeting');
  if (greet) greet.textContent = currentUser ? `Halo, ${currentUser.name}` : '';

  const activeProjects = PROJECTS.filter(p => p.status !== 'selesai').length;
  const processProjects = PROJECTS.filter(p => p.status === 'proses').length;
  const albumTotal = ALBUMS.length;
  const activeEl = document.getElementById('stat-active-projects');
  const processEl = document.getElementById('stat-process-projects');
  const albumEl = document.getElementById('stat-albums');
  if (activeEl) activeEl.textContent = activeProjects;
  if (processEl) processEl.textContent = processProjects;
  if (albumEl) albumEl.textContent = albumTotal;
  window.BKUI?.renderProjectChart?.(PROJECTS);
  window.BKUI?.refreshIcons?.();

  const list = document.getElementById('project-list');
  if (!list) return;

  if (!projectsFirstLoadDone) {
    list.innerHTML = Array.from({ length: 3 }).map(() =>
      `<div class="project-card skeleton"><div class="skeleton-line w-60"></div><div class="skeleton-line w-40"></div></div>`
    ).join('');
    return;
  }

  const items = PROJECTS
    .filter(p => activeTab === 'arsip' ? p.status === 'selesai' : p.status !== 'selesai')
    .sort((a,b) => projectSort === 'newest' ? projectDeadlineValue(b) - projectDeadlineValue(a) : projectDeadlineValue(a) - projectDeadlineValue(b));

  if (items.length === 0) {
    list.innerHTML = `<div class="empty-state">${archMarkSvg()}<p>${
      activeTab === 'arsip' ? 'Belum ada project yang selesai.' : 'Belum ada project. Tambah lewat menu titik tiga.'
    }</p></div>`;
    return;
  }
  try {
    list.innerHTML = items.map(projectCardHtml).join('');
    window.BKVideoPreview?.mount?.(list);
  } catch (renderError) {
    console.error('project list render failed', renderError, items);
    list.innerHTML = `<div class="empty-state project-load-error"><p>Project ditemukan, tetapi gagal ditampilkan.</p><small>${escapeHtml(renderError && renderError.message ? renderError.message : 'Kesalahan render')}</small></div>`;
  }
}

function projectCardHtml(p) {
  p = p && typeof p === 'object' ? p : {};
  const isExpanded = expandedProjectId === p.id;
  const assignedIds = Array.isArray(p.assignedTo) ? p.assignedTo : [];
  const assignedUsers = assignedIds.map(id => findUser(id)).filter(Boolean);
  const names = assignedUsers.map(u => u.name);
  const dLeft = daysUntil(p.deadline);
  const urgent = p.status !== 'selesai' && dLeft <= 3;

  let detail = '';
  if (isExpanded) {
    const asetList = Array.isArray(p.aset) ? p.aset.filter(Boolean) : [];
    const asetHtml = asetList.length === 0
      ? `<div class="aset-empty">Belum ada aset ditambahkan.</div>`
      : asetList.map(a => {
          const url = driveEmbedUrl(a.link);
          const video = mediaKind(a) === 'video';
          const direct = video && isDirectVideoUrl(a.link);
          const ratio = mediaAspectRatio(a);
          const imageUrl = drivePreviewImageUrl(a.link, 1600) || (/^https?:\/\//i.test(String(a.link || '')) ? a.link : '');
          const preview = !url && !a.link ? '' : video
            ? (direct ? `<video class="bk-video-player" data-video-autoplay="1" autoplay muted loop controls playsinline webkit-playsinline preload="metadata" src="${escapeAttr(a.link)}"></video>` : `<div class="bk-video-shell ${mediaIsPortrait(a) ? 'is-portrait' : ''}" style="--bk-media-ratio:${escapeAttr(ratio)}"><iframe class="bk-video-frame" data-video-preview="1" data-src="${escapeAttr(driveVideoPreviewUrl(a.link) || url || '')}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture" title="${escapeAttr(a.label || 'Video preview')}"></iframe><button type="button" class="bk-video-full" onclick="window.open('${escapeAttr(a.link)}','_blank','noopener')">▶ Tonton penuh</button></div>`)
            : (imageUrl ? `<img class="aset-preview-media" src="${escapeAttr(imageUrl)}" alt="${escapeAttr(a.label || 'Preview aset')}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : `<div class="aset-empty">Link belum diisi / belum valid.</div>`);
          return `<div class="aset-preview ${video ? 'aset-preview-video' : ''}">
            <div class="aset-preview-label">${escapeHtml(a.label || 'Aset')}${a.akun ? ' · ' + escapeHtml(a.akun) : ''}${video ? ' · VIDEO' : ''}</div>
            ${preview || `<div class="aset-empty">Link belum diisi / belum valid.</div>`}
          </div>`;
        }).join('');

    detail = `<div class="project-detail" onclick="event.stopPropagation()">
      <div class="project-brief">${escapeHtml(p.brief || 'Belum ada brief.')}</div>
      <div class="project-gallery-quick-action"><a class="btn btn-primary btn-sm" href="creative-studio/studio.html?project=${encodeURIComponent(p.id)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()"><i data-lucide="clapperboard"></i> Buka Creative Studio</a><small>Asset Library dan timeline kolaboratif project. Studio terbuka di halaman terpisah.</small></div>
      <div class="project-gallery-quick-action"><button type="button" class="btn btn-primary btn-sm" onclick="event.stopPropagation();openGalleryUploadFromProject('${p.id}')"><i data-lucide="upload-cloud"></i> Alih ke Upload Gallery</button><small>Pilih dan publikasikan hasil edit final dari HP. Aset kerja project tidak ikut dipublikasikan.</small></div>
      ${asetHtml}
      <div class="project-comments-section">
        <div class="project-comments-head"><strong>Komentar</strong><button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();openProjectComments('${p.id}')">Buka Chat ↗</button></div>
        ${projectDetailCommentsHtml(p.id)}
      </div>
      <div class="detail-actions">
        ${p.status !== 'proses' ? `<button class="btn btn-ghost btn-sm" onclick="setStatus('${p.id}','proses',this)">Tandai Proses</button>` : ''}
        ${p.status !== 'selesai'
          ? `<button class="btn btn-primary btn-sm" onclick="setStatus('${p.id}','selesai',this)">Tandai Selesai</button>`
          : `<button class="btn btn-ghost btn-sm" onclick="setStatus('${p.id}','proses',this)">Buka Lagi</button>`}
        <button class="btn btn-danger btn-sm" onclick="deleteProject('${p.id}')">🗑 Hapus</button>
      </div>
    </div>`;
  }

  const projectAssets = Array.isArray(p.aset) ? p.aset.filter(Boolean) : [];
  const videoAsset = projectAssets.find(a => mediaKind(a) === 'video');
  const homeVideo = videoAsset ? (isDirectVideoUrl(videoAsset.link) ? `<video class="bk-home-video" data-video-autoplay="1" autoplay muted loop controls playsinline webkit-playsinline preload="metadata" src="${escapeAttr(videoAsset.link)}"></video>` : `<div class="bk-home-video-drive ${mediaIsPortrait(videoAsset) ? 'is-portrait' : ''}" style="--bk-media-ratio:${escapeAttr(mediaAspectRatio(videoAsset))}"><iframe class="bk-video-frame" data-video-preview="1" data-src="${escapeAttr(driveVideoPreviewUrl(videoAsset.link) || '')}" loading="lazy" allow="autoplay; fullscreen" title="Video preview"></iframe><span>VIDEO PREVIEW</span></div>`) : '';
  return `<div class="project-card" onclick="toggleExpand('${p.id}')">
    <div class="project-card-top">
      <div>
        <p class="project-name">${escapeHtml(p.nama)}</p>
        <div class="project-meta">
          ${p.visibility === 'operator' ? '<span class="project-visibility-chip is-private"><i data-lucide="lock"></i> Hanya Operator</span>' : ''}
          <span class="pill pill-${p.status}">${statusLabel(p.status)}</span>
          <span class="deadline-tag ${urgent ? 'urgent' : ''}">${formatTanggal(p.deadline)}${urgent ? ` · ${dLeft <= 0 ? 'lewat!' : dLeft + ' hari lagi'}` : ''}</span>
          ${p.tag ? `<span class="project-tag">#${escapeHtml(p.tag)}</span>` : ''}
        </div>
        <small class="project-author-line">CC: ${escapeHtml(p.createdByName || findUser(p.createdBy)?.name || 'Tim Batu Kunci')}${(p.createdByDivision || findUser(p.createdBy)?.divisi) ? ` · ${escapeHtml(p.createdByDivision || findUser(p.createdBy)?.divisi)}` : ''}</small>
      </div>
      <div class="avatars">${assignedUsers.slice(0, 3).map(u => avatarHtml(u)).join('')}</div>
    </div>
    <div class="assignee-names">${names.join(', ')}</div>
    ${homeVideo ? `<div class="bk-home-video-wrap" onclick="event.stopPropagation()">${homeVideo}</div>` : ''}
    ${detail}
  </div>`;
}

function toggleExpand(id) {
  expandedProjectId = expandedProjectId === id ? null : id;
  if (expandedProjectId) loadProjectDetailComments(expandedProjectId);
  renderHome();
}

async function setStatus(id, status, btnEl) {
  expandedProjectId = null;
  try {
    await db.collection('projects').doc(id).update({ status });
    const changedProject = PROJECTS.find(project => project.id === id);
    if (status === 'selesai') {
      // Private project assets stay internal unless a member explicitly publishes them to Gallery.
      if (changedProject?.visibility !== 'operator') await addProjectAsetsToGallery(id);
      if (btnEl) celebrate(btnEl);
      if (navigator.vibrate) { try { navigator.vibrate(15); } catch (e) {} }
      setTab('arsip');
    } else {
      renderHome();
    }
    showToast(status === 'selesai' ? 'Project dipindah ke Arsip + Gallery ✓' : 'Status diupdate');
  } catch (e) {
    showToast('Gagal update: ' + e.message);
  }
}

// Aset dari project yang baru "Selesai" otomatis nyusul ke Gallery — link yang
// udah pernah ada di Gallery dilewatin, biar gak dobel kalau ke-selesai-in 2x.
async function addProjectAsetsToGallery(projectId, albumId = '', askConfirmation = false) {
  const p = PROJECTS.find(x => x.id === projectId);
  const validAset = (p?.aset || []).filter(a => a.link);
  if (!p || !validAset.length) { if (askConfirmation) showToast('Belum ada aset yang bisa dimasukkan ke Gallery.'); return 0; }
  if (askConfirmation && !(await bkConfirm('Aset yang dipublikasikan ke Gallery akan terlihat di Public Web View, meskipun project ini disetel Hanya Operator. Lanjutkan?', 'Publikasikan hasil project?'))) return 0;
  let added = 0;
  for (const a of validAset) {
    try {
      const existing = await db.collection('gallery').where('link', '==', a.link).limit(1).get();
      if (existing.empty) {
        await db.collection('gallery').add({
          label: a.label || p.nama,
          link: a.link,
          akun: a.akun || '',
          albumId: albumId || '',
          projectId,
          source: 'project',
          type: a.type || (isDirectVideoUrl(a.link) ? 'video' : 'image'),
          fileId: driveFileIdFromLink(a.link),
          addedBy: currentUser?.id || '',
          addedByName: currentUser?.name || '',
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        added += 1;
      }
    } catch (e) {
      console.error('gagal auto-tambah gallery', e);
    }
  }
  if (askConfirmation) showToast(added ? `${added} aset berhasil dikirim ke Gallery ✓` : 'Semua aset tersebut sudah ada di Gallery.');
  return added;
}

function statusLabel(s) {
  return { belum: 'Belum Mulai', proses: 'Proses', selesai: 'Selesai' }[s] || s;
}

async function deleteProject(id) {
  if (!(await bkConfirm('Yakin mau hapus project ini? Aset & datanya ikut hilang, gak bisa dibalikin.', 'Hapus project?'))) return;
  try {
    await db.collection('projects').doc(id).delete();
    expandedProjectId = null;
    showToast('Project dihapus');
  } catch (e) {
    showToast('Gagal hapus: ' + e.message);
  }
}

/* ---------- Upload Project ---------- */

function renderUploadForm() {
  document.getElementById('upload-nama').value = '';
  document.getElementById('upload-deadline').value = '';
  document.getElementById('upload-brief').value = '';
  document.getElementById('upload-tag').value = '';
  document.getElementById('upload-tag-required').checked = false;
  const visibilitySelect = document.getElementById('upload-visibility');
  if (visibilitySelect) visibilitySelect.value = 'public';
  uploadAssignees = [];
  uploadStatus = 'belum';
  uploadAsetRows = [];
  asetRowSeq = 0;

  document.getElementById('assign-chips').innerHTML = TEAM.map(u =>
    `<button type="button" class="chip-option" data-id="${u.id}" onclick="toggleAssignee('${u.id}')">${u.name}</button>`
  ).join('');

  document.getElementById('status-select').innerHTML = ['belum', 'proses', 'selesai'].map(s =>
    `<button type="button" class="status-option ${s === 'belum' ? 'selected' : ''}" data-s="${s}" onclick="pickStatus('${s}')">${statusLabel(s)}</button>`
  ).join('');

  document.getElementById('aset-rows').innerHTML = '';
  addAsetRow();
}

function toggleAssignee(id) {
  const i = uploadAssignees.indexOf(id);
  if (i === -1) uploadAssignees.push(id); else uploadAssignees.splice(i, 1);
  document.querySelectorAll('#assign-chips .chip-option').forEach(b =>
    b.classList.toggle('selected', uploadAssignees.includes(b.dataset.id))
  );
}

function pickStatus(s) {
  uploadStatus = s;
  document.querySelectorAll('#status-select .status-option').forEach(b =>
    b.classList.toggle('selected', b.dataset.s === s)
  );
}

function addAsetRow() {
  const rowId = 'aset-' + (asetRowSeq++);
  uploadAsetRows.push(rowId);
  const div = document.createElement('div');
  div.className = 'aset-row';
  div.id = rowId;
  div.innerHTML = `
    <input type="text" placeholder="Label aset (mis. Poster final PNG)" class="aset-label">
    <select class="aset-akun">
      <option value="">Disimpen di akun mana?</option>
      ${DRIVE_ACCOUNTS.map(a => `<option value="${a.email}">${a.email} (${a.kelompok}${a.persen >= 85 ? ' · hampir penuh' : ''})</option>`).join('')}
      <option value="pribadi">Akun pribadi (bukan salah satu di atas)</option>
    </select>
    <button type="button" class="btn btn-primary btn-sm aset-upload-btn" onclick="startDirectUpload('${rowId}')">⬆ Upload Langsung ke Drive</button>
    <p class="aset-or">atau tempel link manual</p>
    <input type="text" placeholder="Link Google Drive (Anyone with the link)" class="aset-link" oninput="previewAsetRow('${rowId}')">
    <div class="aset-link-actions">
      <button type="button" class="btn btn-ghost btn-sm" onclick="openAsetDriveFolder('${rowId}')">Buka Drive ↗</button>
      <button type="button" class="btn btn-ghost btn-sm" onclick="pasteFromClipboard('${rowId}')">📋 Tempel Link</button>
    </div>
    <div class="aset-row-preview"></div>
    <button type="button" class="aset-row-remove" onclick="removeAsetRow('${rowId}')">Hapus baris ini</button>
  `;
  document.getElementById('aset-rows').appendChild(div);
}

function removeAsetRow(rowId) {
  document.getElementById(rowId)?.remove();
  uploadAsetRows = uploadAsetRows.filter(r => r !== rowId);
}

function previewAsetRow(rowId) {
  const row = document.getElementById(rowId);
  if (!row) return;
  const link = row.querySelector('.aset-link').value.trim();
  const embed = driveEmbedUrl(link);
  const video = row.dataset.mediaType === 'video' || isDirectVideoUrl(link);
  const imageUrl = drivePreviewImageUrl(link, 1000) || (/^https?:\/\//i.test(link) ? link : '');
  const ratio = mediaAspectRatio({ aspectRatio: row.dataset.aspectRatio || '' });
  const preview = !link ? '' : video
    ? (isDirectVideoUrl(link) ? `<video class="bk-video-player" controls playsinline preload="metadata" src="${escapeAttr(link)}"></video>` : (embed ? `<div class="bk-video-shell ${mediaIsPortrait({ aspectRatio: row.dataset.aspectRatio || '' }) ? 'is-portrait' : ''}" style="--bk-media-ratio:${escapeAttr(ratio)}"><iframe data-video-preview="1" data-src="${escapeAttr(embed)}" loading="lazy" allow="autoplay; fullscreen"></iframe></div>` : ''))
    : (imageUrl ? `<img class="aset-preview-media" src="${escapeAttr(imageUrl)}" alt="Preview aset" loading="lazy" referrerpolicy="no-referrer">` : (embed ? `<iframe src="${escapeAttr(embed)}" loading="lazy"></iframe>` : ''));
  row.querySelector('.aset-row-preview').innerHTML = preview;
  window.BKVideoPreview?.mount?.(row.querySelector('.aset-row-preview'));
}

async function pasteFromClipboard(rowId) {
  try {
    const text = await navigator.clipboard.readText();
    if (!text || !text.includes('drive.google.com')) {
      showToast('Clipboard bukan link Drive — copy link-nya dulu di Drive');
      return;
    }
    const row = document.getElementById(rowId);
    row.querySelector('.aset-link').value = text;
    previewAsetRow(rowId);
    showToast('Link ditempel ✓');
  } catch (e) {
    showToast('Gagal baca clipboard — tempel manual aja di field-nya');
  }
}

function startDirectUpload(rowId) {
  if (isDemoAccount()) return showToast('Upload Drive tim tidak tersedia di akun demo.');
  if (!UPLOAD_SCRIPT_URL) {
    showToast('Upload langsung belum aktif (UPLOAD_SCRIPT_URL belum diisi) — pake cara manual dulu');
    return;
  }
  const row = document.getElementById(rowId);
  const akunEmail = row.querySelector('.aset-akun').value;
  if (!akunEmail) { showToast('Pilih akun Drive-nya dulu di dropdown'); return; }
  if (akunEmail === 'pribadi') {
    showToast('Buat "Akun pribadi", upload otomatis belum bisa — pake "Buka Drive" + "Tempel Link" buat opsi ini');
    return;
  }
  pendingUploadRowId = rowId;
  pendingAkunEmail = akunEmail;
  const input = document.getElementById('drive-upload-input');
  input.accept = '';
  input.click();
}

function bkUploadFingerprint(file, folderId, publicAccess = false) {
  return [file.name, file.size, file.lastModified, folderId || 'profile', publicAccess ? 'public' : 'private'].join('|');
}

function bkUploadRequest(url, method, body, headers = {}, onProgress = null) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText || '', range: xhr.getResponseHeader('Range') || '' });
    xhr.onerror = () => reject(new Error('Koneksi terputus saat mengirim potongan video.'));
    xhr.onabort = () => reject(new Error('Upload dibatalkan.'));
    if (onProgress) xhr.upload.onprogress = onProgress;
    xhr.send(body);
  });
}

async function bkInitResumableUpload(file, folderId, publicAccess = false) {
  const response = await fetch(UPLOAD_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'initResumableUpload', secret: UPLOAD_SECRET,
      fileName: file.name, mimeType: file.type || 'application/octet-stream',
      fileSize: file.size, folderId: folderId || '', publicAccess: !!publicAccess, idToken: await auth.currentUser.getIdToken()
    })
  });
  const result = await response.json();
  if (!result.success || !result.sessionUri) throw new Error(result.error || 'Gagal memulai sesi upload Google Drive.');
  return result.sessionUri;
}

async function bkProbeResumableUpload(sessionUri, totalSize) {
  const response = await bkUploadRequest(sessionUri, 'PUT', new Blob([]), {
    'Content-Range': `bytes */${totalSize}`
  });
  if (response.status === 200 || response.status === 201) {
    const data = JSON.parse(response.text || '{}');
    return { complete: true, offset: totalSize, data };
  }
  if (response.status !== 308) throw new Error(`Sesi upload tidak bisa dilanjutkan (HTTP ${response.status}).`);
  const match = response.range.match(/bytes=0-(\d+)/i);
  return { complete: false, offset: match ? Number(match[1]) + 1 : 0 };
}

// Jika browser berhasil mengirim body tetapi gagal membaca respons Google Drive
// (mis. CORS/jaringan setelah progress 100%), minta Apps Script memeriksa sesi.
async function bkRecoverResumableUpload(sessionUri, totalSize) {
  const response = await fetch(UPLOAD_SCRIPT_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'recoverResumableUpload', secret: UPLOAD_SECRET,
      sessionUri, totalSize, idToken: await auth.currentUser.getIdToken()
    })
  });
  const result = await response.json();
  if (!result.success) throw new Error(result.error || 'Google Drive belum bisa mengonfirmasi status upload.');
  return result;
}

async function bkFinalizeResumableUpload(finalData, folderId, publicAccess) {
  if (!finalData?.id) throw new Error('ID file hasil upload tidak ditemukan.');
  const response = await fetch(UPLOAD_SCRIPT_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'finalizeResumableUpload', secret: UPLOAD_SECRET,
      fileId: finalData.id, folderId: folderId || '', publicAccess: !!publicAccess, idToken: await auth.currentUser.getIdToken()
    })
  });
  let finalized;
  try { finalized = await response.json(); }
  catch (_) { throw new Error(`Apps Script mengirim respons finalisasi yang tidak valid (HTTP ${response.status}).`); }
  if (!response.ok || !finalized.success) {
    throw new Error(finalized.error || `Finalisasi upload gagal (HTTP ${response.status}).`);
  }
  return {
    success: true,
    fileId: finalData.id,
    viewLink: finalized.viewLink || `https://drive.google.com/file/d/${finalData.id}/view`
  };
}

async function bkUploadFileResumable(file, folderId, onProgress, publicAccess = false) {
  const fingerprint = bkUploadFingerprint(file, folderId, publicAccess);
  let sessionUri = BK_UPLOAD_SESSIONS.get(fingerprint);
  if (!sessionUri) {
    sessionUri = await bkInitResumableUpload(file, folderId, publicAccess);
    BK_UPLOAD_SESSIONS.set(fingerprint, sessionUri);
  }

  let finalData = null;
  let offset = 0;
  const probe = await bkProbeResumableUpload(sessionUri, file.size);
  if (probe.complete) {
    // Sesi yang sudah selesai tetap wajib melewati finalisasi (akses publik, dll.).
    // Sebelumnya jalur ini langsung return data mentah Drive dan melewati finalisasi.
    finalData = probe.data;
    offset = file.size;
  } else {
    offset = probe.offset;
    while (offset < file.size) {
      const endExclusive = Math.min(offset + BK_UPLOAD_CHUNK_BYTES, file.size);
      const chunk = file.slice(offset, endExclusive);
      let attempt = 0;
      while (true) {
        try {
          const response = await bkUploadRequest(sessionUri, 'PUT', chunk, {
            'Content-Type': file.type || 'application/octet-stream',
            'Content-Range': `bytes ${offset}-${endExclusive - 1}/${file.size}`
          }, event => {
            if (event.lengthComputable && onProgress) {
              const sent = offset + Math.min(event.loaded, chunk.size);
              onProgress(sent, file.size);
            }
          });

          if (response.status === 200 || response.status === 201) {
            finalData = JSON.parse(response.text || '{}');
            offset = file.size;
            break;
          }
          if (response.status === 308) {
            const match = response.range.match(/bytes=0-(\d+)/i);
            const nextOffset = match ? Number(match[1]) + 1 : endExclusive;
            if (nextOffset <= offset) throw new Error('Google Drive belum menerima potongan data.');
            offset = nextOffset;
            break;
          }
          throw new Error(`Google Drive menolak potongan upload (HTTP ${response.status}).`);
        } catch (error) {
          attempt++;
          if (attempt > 5) throw error;
          await new Promise(resolve => setTimeout(resolve, Math.min(1000 * (2 ** (attempt - 1)), 10000)));
          let status;
          try {
            status = await bkRecoverResumableUpload(sessionUri, file.size);
          } catch (recoveryError) {
            if (attempt >= 5) throw new Error(`${error.message} Status sesi juga gagal diverifikasi: ${recoveryError.message}`);
            continue;
          }
          if (status.complete && status.data?.id) {
            finalData = status.data;
            offset = file.size;
            break;
          }
          const recoveredOffset = Number(status.offset) || 0;
          if (recoveredOffset > offset) {
            offset = recoveredOffset;
            break;
          } else if (attempt >= 5) {
            throw new Error('Koneksi browser terputus dan Google Drive mengonfirmasi chunk belum diterima. Coba lagi dengan koneksi stabil.');
          }
        }
      }
      if (onProgress) onProgress(offset, file.size);
    }
  }

  if (!finalData || !finalData.id) {
    const status = await bkRecoverResumableUpload(sessionUri, file.size);
    if (status.complete) finalData = status.data;
  }
  if (!finalData || !finalData.id) {
    throw new Error('Upload selesai dikirim tetapi Google Drive belum mengembalikan ID file. Coba pilih ulang file yang sama untuk melanjutkan sesi.');
  }

  const finalized = await bkFinalizeResumableUpload(finalData, folderId, publicAccess);
  BK_UPLOAD_SESSIONS.delete(fingerprint);
  return finalized;
}

function driveFolderIdFromLink(link) {
  if (!link) return null;
  const m = link.match(/\/folders\/([a-zA-Z0-9_-]+)/) || link.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  return m ? m[1] : null;
}

async function measureMediaAspectRatio(file) {
  if (!file || !/^(image|video)\//i.test(file.type || '')) return '';
  const objectUrl = URL.createObjectURL(file);
  try {
    const isVideo = file.type.startsWith('video/');
    const media = document.createElement(isVideo ? 'video' : 'img');
    return await new Promise(resolve => {
      let settled = false;
      const done = (width, height) => { if (settled) return; settled = true; clearTimeout(timeout); URL.revokeObjectURL(objectUrl); resolve(width > 0 && height > 0 ? `${width}/${height}` : ''); };
      const timeout = setTimeout(() => done(0, 0), 7000);
      media.onload = () => done(media.naturalWidth, media.naturalHeight);
      media.onloadedmetadata = () => done(media.videoWidth, media.videoHeight);
      media.onerror = () => done(0, 0);
      if (isVideo) media.preload = 'metadata';
      media.src = objectUrl;
      if (isVideo) media.load();
    });
  } catch (_) { URL.revokeObjectURL(objectUrl); return ''; }
}

async function handleDriveFilePicked(e) {
  const file = e.target.files[0];
  const rowId = pendingUploadRowId;
  if (!file || !rowId) return;

  const isGallery = rowId === 'GALLERY';
  const isProfile = rowId === 'PROFILE';
  const maxSize = isProfile ? BK_PROFILE_MAX_UPLOAD_BYTES : BK_MAX_UPLOAD_BYTES;
  if (file.size > maxSize) {
    showToast(isProfile ? 'Foto profil maksimal 10 MB.' : 'Ukuran file maksimal 2 GB per file.');
    e.target.value = '';
    return;
  }
  if (!isProfile && !file.type && !/\.(mp4|m4v|webm|mov|ogv|jpe?g|png|gif|webp|pdf|zip|mp3|wav|m4a)$/i.test(file.name)) {
    showToast('Format file tidak dikenali.');
    e.target.value = '';
    return;
  }

  const row = (isGallery || isProfile) ? null : document.getElementById(rowId);
  const btn = isGallery ? document.getElementById('gallery-upload-btn')
    : isProfile ? document.getElementById('profile-photo-btn')
    : row?.querySelector('.aset-upload-btn');
  const btnLabel = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Menyiapkan upload...'; }

  try {
    const measuredAspectRatio = !isProfile ? await measureMediaAspectRatio(file) : '';
    let folderId = null;
    if (!isProfile) {
      const acc = DRIVE_ACCOUNTS.find(a => a.email === pendingAkunEmail);
      folderId = driveFolderIdFromLink(acc?.folderLink);
      if (!folderId) throw new Error('Link folder upload buat akun ini belum di-set di Settings');
    }

    const result = await bkUploadFileResumable(file, folderId, (sent, total) => {
      if (!btn) return;
      const pct = Math.min(100, Math.floor((sent / total) * 100));
      btn.textContent = `⏫ ${pct}%`; 
    });

    if (isProfile) {
      const photoUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(result.fileId)}&sz=w400`;
      await db.collection('users').doc(currentUser.id).set({ photo: photoUrl }, { merge: true });
      currentUser.photo = photoUrl;
      renderProfileHeader();
      showToast('Foto profil diupdate ✓');
    } else if (isGallery) {
      document.getElementById('gallery-link').value = result.viewLink;
      document.getElementById('gallery-link').dataset.mediaType = file.type.startsWith('video/') ? 'video' : 'image';
      document.getElementById('gallery-link').dataset.aspectRatio = measuredAspectRatio;
      if (!document.getElementById('gallery-label').value) document.getElementById('gallery-label').value = file.name;
      previewGalleryLink();
      showToast('Upload beres — tap "Tambah ke Gallery" buat nyimpen ✓');
    } else {
      row.querySelector('.aset-link').value = result.viewLink;
      row.dataset.mediaType = file.type.startsWith('video/') ? 'video' : 'image';
      row.dataset.aspectRatio = measuredAspectRatio;
      if (!row.querySelector('.aset-label').value) row.querySelector('.aset-label').value = file.name;
      previewAsetRow(rowId);
      showToast('Upload beres ✓');
    }
  } catch (err) {
    showToast('Upload gagal (' + err.message + '). Pilih file yang sama lagi untuk mencoba melanjutkan sesi jika masih aktif.');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = btnLabel; }
    e.target.value = '';
  }
}
async function submitUpload() {
  const nama = document.getElementById('upload-nama').value.trim();
  const deadline = document.getElementById('upload-deadline').value;
  if (!nama || !deadline) { showToast('Nama project & deadline wajib diisi'); return; }

  const brief = document.getElementById('upload-brief').value.trim();
  const visibility = document.getElementById('upload-visibility')?.value === 'operator' ? 'operator' : 'public';
  const tag = document.getElementById('upload-tag').value.trim();
  const tagRequired = document.getElementById('upload-tag-required').checked;
  if (tagRequired && !tag) { showToast('Tag wajib diisi karena opsi Wajib aktif'); return; }
  const aset = uploadAsetRows.map(rowId => {
    const row = document.getElementById(rowId);
    if (!row) return null;
    return {
      label: row.querySelector('.aset-label').value.trim(),
      link: row.querySelector('.aset-link').value.trim(),
      akun: row.querySelector('.aset-akun').value,
      type: row.dataset.mediaType || (isDirectVideoUrl(row.querySelector('.aset-link').value.trim()) ? 'video' : 'image'),
      aspectRatio: row.dataset.aspectRatio || '',
    };
  }).filter(a => a && (a.label || a.link));

  try {
    const projectRef = await db.collection('projects').add({
      nama, deadline, brief,
      tag: tag || '',
      tagRequired: !!tagRequired,
      assignedTo: [...uploadAssignees],
      createdBy: currentUser?.id || '',
      createdByName: currentUser?.name || '',
      createdByDivision: currentUser?.divisi || currentUser?.division || '',
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      visibility,
      status: uploadStatus,
      aset,
      sourceIdeaId: window.BKIdeas?.getSourceIdeaId?.() || '',
    });
    if (visibility === 'public') bkDispatchPushEvent({ eventType: 'project', projectId: projectRef.id });
    await window.BKIdeas?.afterProjectCreated?.(projectRef.id);
    showToast(visibility === 'public' ? 'Project ditambahkan dan dipublikasikan ✓' : 'Project internal ditambahkan ✓');
    showView('home');
  } catch (e) {
    showToast('Gagal simpan: ' + e.message);
  }
}

/* ---------- Gallery ---------- */

function renderGallery() {
  const akunSel = document.getElementById('gallery-akun');
  if (akunSel) {
    akunSel.innerHTML = '<option value="">Disimpen di akun mana?</option>' +
      DRIVE_ACCOUNTS.map(a => `<option value="${a.email}">${a.email} (${a.kelompok}${a.persen >= 85 ? ' · hampir penuh' : ''})</option>`).join('') +
      '<option value="pribadi">Akun pribadi (bukan salah satu di atas)</option>';
  }

  const albumSel = document.getElementById('gallery-album');
  if (albumSel) {
    albumSel.innerHTML = '<option value="">Belum Dikategorikan</option>' +
      ALBUMS.map(a => `<option value="${a.id}">${escapeHtml(a.nama)}</option>`).join('');
  }

  const chips = document.getElementById('album-chips');
  if (chips) {
    chips.innerHTML = canManageAlbums()
      ? ALBUMS.map(a => `<button type="button" class="chip-option" onclick="renameAlbum('${a.id}', ${JSON.stringify(a.nama)})">${escapeHtml(a.nama)} <span class="chip-x" onclick="event.stopPropagation();deleteAlbum('${a.id}')">✕</span></button>`).join('') + `<button type="button" class="chip-option" onclick="createAlbum()">＋ Album Baru</button>`
      : ALBUMS.map(a => `<span class="chip-option chip-readonly">${escapeHtml(a.nama)}</span>`).join('');
  }

  const grid = document.getElementById('gallery-grid');
  if (GALLERY.length === 0) {
    grid.innerHTML = `<div class="empty-state">${archMarkSvg()}<p>Gallery masih kosong. Tambah lewat form di bawah.</p></div>`;
    window.BKUI?.renderGallerySwiper?.([]);
    return;
  }

  const groups = [...ALBUMS.map(a => ({ id: a.id, nama: a.nama })), { id: '', nama: 'Belum Dikategorikan' }]
    .map(g => ({ ...g, items: GALLERY.filter(it => (it.albumId || '') === g.id) }))
    .filter(g => g.items.length > 0);

  grid.innerHTML = groups.length === 0
    ? `<div class="empty-state">${archMarkSvg()}<p>Belum ada aset di Gallery.</p></div>`
    : groups.map(g => `<div class="gallery-album-group">
        <div class="gallery-album-heading">${escapeHtml(g.nama)} <span class="deadline-tag">${g.items.length}</span></div>
        <div class="gallery-grid-inner">${g.items.map(galleryItemHtml).join('')}</div>
      </div>`).join('');
  window.BKUI?.renderGallerySwiper?.(GALLERY);
  window.BKVideoPreview?.mount?.(grid);
  window.BKUI?.refreshIcons?.();
}

function galleryItemHtml(g) {
  const url = driveEmbedUrl(g.link);
  const deleteAction = canDeleteGallery()
    ? `<button class="gallery-item-delete" onclick="event.stopPropagation();deleteGalleryItem('${g.id}')" aria-label="Hapus ${escapeAttr(g.label || 'file')}" title="Hapus dari Gallery dan Drive">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m3 3v7m6-7v7"/></svg>
      </button>` : '';
  const albumControl = canManageAlbums()
    ? `<select class="gallery-item-album-select" onchange="reassignAlbum('${g.id}', this.value)"><option value="" ${!g.albumId ? 'selected' : ''}>Belum Dikategorikan</option>${ALBUMS.map(a => `<option value="${a.id}" ${g.albumId === a.id ? 'selected' : ''}>${escapeHtml(a.nama)}</option>`).join('')}</select>`
    : `<div class="gallery-item-album-readonly">${escapeHtml(ALBUMS.find(a => a.id === g.albumId)?.nama || 'Belum Dikategorikan')}</div>`;
  const video = mediaKind(g) === 'video';
  return `<div class="gallery-item ${video ? 'gallery-item-video' : ''}">
    ${video ? (isDirectVideoUrl(g.link) ? `<video data-video-autoplay="1" autoplay muted loop controls playsinline webkit-playsinline preload="metadata" src="${escapeAttr(g.link)}"></video>` : `<div class="bk-video-shell ${mediaIsPortrait(g) ? 'is-portrait' : ''}" style="--bk-media-ratio:${escapeAttr(mediaAspectRatio(g))}"><iframe class="bk-video-frame" data-video-preview="1" data-src="${escapeAttr(driveVideoPreviewUrl(g.link) || url || '')}" loading="lazy" allow="autoplay; fullscreen"></iframe><button type="button" class="bk-video-full" onclick="window.open('${escapeAttr(g.link)}','_blank','noopener')">▶ Tonton penuh</button></div>`) : (url ? `<iframe src="${url}" loading="lazy"></iframe>` : `<div class="aset-empty">Link belum valid</div>`)}
    <div class="gallery-item-label"><span>${escapeHtml(g.label)}</span>${deleteAction}</div>
    ${albumControl}
  </div>`;
}

async function createAlbum() {
  if (!canManageAlbums()) return showToast('Hanya admin yang bisa mengelola album.');
  const nama = await bkPrompt('Nama album baru:', '', 'Buat album');
  if (!nama || !nama.trim()) return;
  try {
    await db.collection('albums').add({ nama: nama.trim() });
    showToast('Album dibuat ✓');
  } catch (e) { showToast('Gagal buat album: ' + e.message); }
}

async function renameAlbum(id, oldName) {
  if (!canManageAlbums()) return showToast('Hanya admin yang bisa mengelola album.');
  const nama = await bkPrompt('Ganti nama album:', oldName, 'Simpan nama');
  if (!nama || !nama.trim() || nama.trim() === oldName) return;
  try {
    await db.collection('albums').doc(id).update({ nama: nama.trim() });
    showToast('Nama album diupdate ✓');
  } catch (e) { showToast('Gagal update: ' + e.message); }
}

async function deleteAlbum(id) {
  if (!canManageAlbums()) return showToast('Hanya admin yang bisa mengelola album.');
  if (!(await bkConfirm('Hapus album ini? Isinya gak ikut kehapus, cuma balik jadi "Belum Dikategorikan".', 'Hapus album?'))) return;
  try {
    const batch = db.batch();
    batch.delete(db.collection('albums').doc(id));
    const items = await db.collection('gallery').where('albumId', '==', id).get();
    items.forEach(doc => batch.update(doc.ref, { albumId: '' }));
    await batch.commit();
    showToast('Album dihapus');
  } catch (e) { showToast('Gagal hapus album: ' + e.message); }
}

async function reassignAlbum(itemId, albumId) {
  if (!canManageAlbums()) return showToast('Hanya admin yang bisa mengubah album.');
  try {
    await db.collection('gallery').doc(itemId).update({ albumId });
    showToast('Dipindah ✓');
  } catch (e) { showToast('Gagal pindah album: ' + e.message); }
}

async function addGalleryItem() {
  if (isDemoAccount()) return showToast('Gallery akun demo tersimpan di sandbox lokal.');
  const label = document.getElementById('gallery-label').value.trim();
  const link = document.getElementById('gallery-link').value.trim();
  const akun = document.getElementById('gallery-akun').value;
  const albumId = document.getElementById('gallery-album').value;
  if (!label || !link) { showToast('Isi label & link dulu'); return; }
  try {
    const account = DRIVE_ACCOUNTS.find(a => a.email === akun);
    await db.collection('gallery').add({ label, link, akun, albumId, type: document.getElementById('gallery-link').dataset.mediaType || (isDirectVideoUrl(link) ? 'video' : 'image'), aspectRatio: document.getElementById('gallery-link').dataset.aspectRatio || '', fileId: driveFileIdFromLink(link), folderId: driveFolderIdFromLink(account?.folderLink) || '', addedBy: currentUser?.id || '', addedByName: currentUser?.name || '', createdAt: firebase.firestore.FieldValue.serverTimestamp() });
    document.getElementById('gallery-label').value = '';
    document.getElementById('gallery-link').value = '';
    delete document.getElementById('gallery-link').dataset.mediaType;
    delete document.getElementById('gallery-link').dataset.aspectRatio;
    document.getElementById('gallery-akun').value = '';
    document.getElementById('gallery-album').value = '';
    document.getElementById('gallery-link-preview').innerHTML = '';
    showToast('Ditambahkan ke Gallery ✓');
  } catch (e) {
    showToast('Gagal simpan: ' + e.message);
  }
}

async function deleteGalleryItem(id) {
  if (isDemoAccount()) return showToast('Gallery akun demo tersimpan di sandbox lokal.');
  if (!canDeleteGallery()) return showToast('Hanya anggota aktif yang bisa menghapus Gallery.');
  const item = GALLERY.find(g => g.id === id);
  if (!item) return showToast('File tidak ditemukan di Gallery.');
  const fileId = item.fileId || driveFileIdFromLink(item.link);
  const account = DRIVE_ACCOUNTS.find(a => a.email === item.akun);
  const folderId = item.folderId || driveFolderIdFromLink(account?.folderLink);
  if (!(await bkConfirm(`Hapus “${item.label || 'file ini'}” dari Gallery?

Jika file terhubung ke folder Drive Batu Kunci, sistem akan mencoba menghapus file asli secara permanen.`, 'Hapus foto Gallery?'))) return;

  let driveDeleted = false;
  let driveError = '';
  if (fileId && folderId && UPLOAD_SCRIPT_URL) {
    try {
      const idToken = await auth.currentUser.getIdToken(true);
      const response = await fetch(UPLOAD_SCRIPT_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'deleteFile', secret: UPLOAD_SECRET, fileId, folderId, idToken })
      });
      const result = await response.json();
      if (!result.success) throw new Error(result.error || 'Drive menolak penghapusan file.');
      driveDeleted = true;
    } catch (e) {
      driveError = e?.message || String(e);
    }
  } else {
    driveError = 'File atau folder Drive tidak terhubung ke akun penyimpanan Batu Kunci.';
  }

  try {
    if (!driveDeleted) {
      const removeReferenceOnly = await bkConfirm(`File asli tidak berhasil dihapus dari Google Drive.

Alasan: ${driveError}

Hapus item dari Gallery saja? File asli akan tetap berada di Drive.`, 'Hapus referensi Gallery saja?');
      if (!removeReferenceOnly) return;
    }
    await db.collection('gallery').doc(id).delete();
    showToast(driveDeleted ? 'File Drive dan item Gallery berhasil dihapus.' : 'Item Gallery dihapus. File asli tetap berada di Drive.');
  } catch (e) {
    console.error('delete gallery item', e);
    showToast(driveDeleted ? 'File Drive sudah terhapus, tetapi catatan Gallery gagal dihapus: ' + (e?.message || e) : 'Gagal menghapus item Gallery: ' + (e?.message || e));
  }
}

function previewGalleryLink() {
  const url = driveEmbedUrl(document.getElementById('gallery-link').value);
  document.getElementById('gallery-link-preview').innerHTML = url ? `<iframe src="${url}" loading="lazy"></iframe>` : '';
}

async function pasteGalleryFromClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text || !text.includes('drive.google.com')) {
      showToast('Clipboard bukan link Drive — copy link-nya dulu di Drive');
      return;
    }
    document.getElementById('gallery-link').value = text;
    previewGalleryLink();
    showToast('Link ditempel ✓');
  } catch (e) {
    showToast('Gagal baca clipboard — tempel manual aja di field-nya');
  }
}

function openGalleryUploadFromProject(projectId) {
  showView('gallery');
  // Render Gallery first, then bring the native file-upload action into view on mobile.
  requestAnimationFrame(() => {
    const uploadButton = document.getElementById('gallery-upload-btn');
    uploadButton?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    uploadButton?.focus({ preventScroll: true });
  });
  showToast('Menu Upload Gallery dibuka. Pilih Upload Langsung ke Drive untuk mengambil file dari HP.');
}

function startGalleryUpload() {
  if (!UPLOAD_SCRIPT_URL) { showToast('Upload langsung belum aktif — pake cara manual dulu'); return; }
  const akunEmail = document.getElementById('gallery-akun').value;
  if (!akunEmail) { showToast('Pilih akun Drive-nya dulu'); return; }
  if (akunEmail === 'pribadi') {
    showToast('Buat "Akun pribadi", upload otomatis belum bisa — pake "Buka Drive" + "Tempel Link" buat opsi ini');
    return;
  }
  pendingUploadRowId = 'GALLERY';
  pendingAkunEmail = akunEmail;
  const input = document.getElementById('drive-upload-input');
  input.accept = '';
  input.click();
}

function startProfilePhotoUpload() {
  if (isDemoAccount()) return showToast('Foto profil akun demo dikelola admin.');
  if (!UPLOAD_SCRIPT_URL) { showToast('Upload foto belum aktif — coba lagi nanti'); return; }
  pendingUploadRowId = 'PROFILE';
  pendingAkunEmail = null;
  const input = document.getElementById('drive-upload-input');
  input.accept = 'image/*';
  input.click();
}

/* ---------- Settings ---------- */

function renderProfileHeader() {
  document.getElementById('profile-avatar-wrap').innerHTML = currentUser ? avatarHtml(currentUser, 'lg') : '';
  document.getElementById('profile-name-display').textContent = currentUser ? currentUser.name : '';
}

function renderSettings() {
  if (isDemoAccount()) { window.BKDemoWorkspace?.renderSettings?.(); return; }
  document.querySelectorAll('#view-settings > *').forEach(node => { if (node.id !== 'demo-settings-root') node.classList.remove('demo-settings-hidden'); });
  document.getElementById('demo-settings-root')?.classList.add('hidden');
  document.getElementById('view-settings')?.classList.remove('demo-settings-only');
  renderProfileHeader();
  renderThemePicker();
  document.getElementById('profile-name-input').value = currentUser?.name || '';
  document.getElementById('profile-bio-input').value = currentUser?.bio || '';
  document.getElementById('profile-music').value = currentUser?.music || '';
  renderBgSwatches();
  updateNotificationPermissionUI();

  document.getElementById('drive-list').innerHTML = DRIVE_ACCOUNTS.map(a => {
    const isChatDrive = String(a.email || '').toLowerCase().includes(CHAT_MEDIA_ACCOUNT_KEY);
    return `
    <div class="drive-row" ${isChatDrive ? 'data-drive-account="servermdc2"' : ''}>
      <div class="drive-row-top">
        <span class="drive-email">${a.email}</span>
        <span class="drive-tag">${a.kelompok}</span>
      </div>
      <div class="drive-bar"><div class="drive-bar-fill ${a.persen >= 85 ? 'warn' : ''}" style="width:${Number(a.persen)||0}%"></div></div>
      ${isChatDrive
        ? `<div class="drive-auto-storage">${a.usedBytes ? `${formatBytes(a.usedBytes)} / ${formatBytes(a.limitBytes || CHAT_MEDIA_STORAGE_LIMIT_BYTES)} · ${Number(a.persen).toFixed(1)}% terpakai · otomatis` : 'Mengambil penggunaan storage…'}</div>`
        : (isWorkspaceAdmin()
          ? `<div class="drive-percent-row"><input type="number" min="0" max="100" value="${a.persen}" onchange="updateDrivePersen('${a.id}', this.value)"> % terpakai</div>`
          : `<div class="drive-percent-row">${Number(a.persen) || 0}% terpakai</div>`)}
      ${isWorkspaceAdmin()
        ? `<input type="text" class="drive-folder-input" placeholder="Link folder upload Google Drive" value="${escapeAttr(a.folderLink || '')}" onchange="updateDriveFolder('${a.id}', this.value)">`
        : `<div class="drive-folder-input drive-folder-readonly">Folder upload dikelola admin</div>`}
    </div>`;
  }).join('');
  loadWorkspaceRoleCache().then(() => renderMemberManagement());
  renderMemberManagement();
  renderDemoAccountManager();
  refreshServerMdc2Usage();
  window.BKMemberSpotlightAdmin?.render?.();
}

function renderDemoAccountManager() {
  const section = document.getElementById('demo-account-management-section');
  if (!section) return;
  section.classList.toggle('hidden', !canManageMembers());
  if (canManageMembers()) loadDemoAccounts(false);
}

async function loadDemoAccounts(force = false) {
  if (!canManageMembers()) return;
  const list = document.getElementById('demo-account-list');
  if (force && list) list.innerHTML = '<div class="chat-empty">Memuat akun demo…</div>';
  if (unsubDemoAccounts && !force) return;
  if (unsubDemoAccounts) { unsubDemoAccounts(); unsubDemoAccounts = null; }
  try {
    unsubDemoAccounts = db.collection('demoAccounts').orderBy('createdAt', 'desc').limit(50).onSnapshot(snapshot => {
      demoAccountsCache = snapshot.docs.map(doc => ({ uid: doc.id, ...doc.data() }));
      renderDemoAccountsList();
    }, error => {
      console.warn('Demo account list:', error);
      if (list) list.innerHTML = '<div class="chat-empty">Daftar akun demo tidak bisa dimuat. Periksa Firestore Rules.</div>';
    });
  } catch (error) {
    console.warn(error);
    if (list) list.innerHTML = '<div class="chat-empty">Daftar akun demo tidak bisa dimuat.</div>';
  }
}

function demoDateLabel(value) {
  const date = value?.toDate ? value.toDate() : new Date(value || 0);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : 'Tidak diketahui';
}

function renderDemoAccountsList() {
  const list = document.getElementById('demo-account-list');
  if (!list) return;
  list.innerHTML = demoAccountsCache.length ? demoAccountsCache.map(account => {
    const expiry = account.expiresAt?.toDate ? account.expiresAt.toDate() : new Date(account.expiresAt || 0);
    const expired = !Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now();
    const active = account.active === true && !expired;
    const safeUid = escapeAttr(account.uid);
    return `<article class="demo-account-row"><div class="demo-account-info"><strong>${escapeHtml(account.name || 'Demo Guest')}</strong><small>ID: ${escapeHtml(account.userId || '')} · ${escapeHtml(account.email || '')}</small><small>Berakhir: ${demoDateLabel(account.expiresAt)}</small></div><div class="demo-account-actions"><span class="member-status ${active ? 'is-active' : 'is-inactive'}">${active ? 'Aktif' : (expired ? 'Kedaluwarsa' : 'Dicabut')}</span>${!expired ? `<button type="button" class="btn ${active ? 'btn-danger' : 'btn-ghost'} btn-sm" onclick="setDemoAccountActive('${safeUid}', ${!active})">${active ? 'Cabut akses' : 'Aktifkan'}</button>` : ''}</div></article>`;
  }).join('') : '<div class="chat-empty">Belum ada akun demo. Buat satu untuk pengunjung portofolio.</div>';
}

async function createDemoAccount() {
  if (!canManageMembers()) return showToast('Hanya admin workspace yang bisa membuat akun demo.');
  const name = String(document.getElementById('demo-new-name')?.value || '').trim();
  const password = String(document.getElementById('demo-new-password')?.value || '');
  const days = Number(document.getElementById('demo-new-days')?.value || 7);
  if (name.length < 2) return showToast('Nama akun demo minimal 2 karakter.');
  if (password.length < 8) return showToast('Password demo minimal 8 karakter.');
  const button = document.getElementById('demo-create-btn');
  if (button) { button.disabled = true; button.textContent = 'Membuat akun…'; }
  try {
    const adminIdToken = await auth.currentUser.getIdToken(true);
    const response = await fetch(UPLOAD_SCRIPT_URL, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'createDemoAccount', secret: UPLOAD_SECRET, adminIdToken, name, password, days })
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Backend gagal membuat akun demo.');
    lastDemoCredentials = { id: result.id, email: result.email, password, expiresAt: result.expiresAt };
    document.getElementById('demo-new-name').value = '';
    document.getElementById('demo-new-password').value = '';
    const box = document.getElementById('demo-create-result');
    if (box) {
      box.classList.remove('hidden');
      box.innerHTML = `<strong>Akun demo berhasil dibuat</strong><p>Berikan ID dan password ini kepada pengunjung. Password tidak disimpan oleh Batu Kunci.</p><div class="demo-credential-line"><small>ID Akun</small><code>${escapeHtml(result.id)}</code></div><div class="demo-credential-line"><small>Email login</small><code>${escapeHtml(result.email)}</code></div><div class="demo-credential-line"><small>Password sementara</small><code>${escapeHtml(password)}</code></div><div class="demo-credential-line"><small>Berlaku sampai</small><code>${demoDateLabel(result.expiresAt)}</code></div><button type="button" class="btn btn-primary btn-sm" onclick="copyDemoCredentials()">Salin kredensial</button>`;
    }
    showToast('Akun demo berhasil dibuat. Simpan kredensialnya sekarang.');
    loadDemoAccounts(true);
  } catch (error) {
    console.error('create demo account', error);
    showToast('Gagal membuat akun demo: ' + (error?.message || error));
  } finally {
    if (button) { button.disabled = false; button.textContent = '＋ Buat Akun Demo'; }
  }
}

async function copyDemoCredentials() {
  if (!lastDemoCredentials) return;
  const text = `Batu Kunci Demo\nID: ${lastDemoCredentials.id}\nEmail: ${lastDemoCredentials.email}\nPassword: ${lastDemoCredentials.password}\nBerlaku sampai: ${demoDateLabel(lastDemoCredentials.expiresAt)}`;
  try { await navigator.clipboard.writeText(text); showToast('Kredensial berhasil disalin.'); }
  catch (_) { showToast('Clipboard tidak tersedia. Salin kredensial dari kartu secara manual.'); }
}

async function setDemoAccountActive(uid, active) {
  if (!canManageMembers()) return showToast('Hanya admin workspace yang bisa mengatur akun demo.');
  const action = active ? 'mengaktifkan kembali' : 'mencabut akses';
  if (!(await bkConfirm(`Yakin ${action} akun demo ini? ${active ? 'Akun hanya bisa aktif kembali sebelum tanggal kedaluwarsa.' : 'Akun akan langsung kehilangan akses ke aplikasi.'}`, active ? 'Aktifkan akun demo?' : 'Cabut akses demo?'))) return;
  try {
    const adminIdToken = await auth.currentUser.getIdToken(true);
    const response = await fetch(UPLOAD_SCRIPT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'setDemoAccountStatus', secret: UPLOAD_SECRET, adminIdToken, uid, active: !!active }) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Gagal memperbarui akun demo.');
    showToast(active ? 'Akun demo diaktifkan.' : 'Akses akun demo dicabut.');
  } catch (error) { showToast('Gagal mengubah akun demo: ' + (error?.message || error)); }
}

function renderMemberManagement() {
  const section = document.getElementById('member-management-section');
  if (!section) return;
  const allowed = canManageMembers();
  section.classList.toggle('hidden', !allowed);
  if (!allowed) return;
  const activeCount = TEAM.filter(isMemberActive).length;
  const inactiveCount = TEAM.length - activeCount;
  const summary = document.getElementById('member-admin-summary');
  if (summary) summary.innerHTML = `<span><strong>${activeCount}</strong><small>Aktif</small></span><span><strong>${inactiveCount}</strong><small>Nonaktif</small></span><span><strong>${TEAM.length}</strong><small>Total profil</small></span>`;
  const q = String(document.getElementById('member-admin-search')?.value || '').trim().toLowerCase();
  const list = document.getElementById('member-admin-list');
  if (!list) return;
  const filtered = TEAM.filter(u => `${u.name || ''} ${u.id || ''} ${u.divisi || ''} ${u.jabatan || ''}`.toLowerCase().includes(q));
  list.innerHTML = filtered.length ? filtered.map(u => {
    const active = isMemberActive(u);
    const role = workspaceRoleCache[u.id] || 'member';
    const roleControl = canAssignWorkspaceAdmins() ? `<button type="button" class="btn ${role === 'admin' ? 'btn-ghost' : 'btn-primary'} btn-sm" onclick="setWorkspaceRole('${escapeAttr(u.id)}','${role === 'admin' ? 'member' : 'admin'}')">${role === 'admin' ? 'Cabut Admin' : 'Jadikan Admin'}</button>` : '';
    return `<div class="member-admin-row">
      <div class="member-admin-person">${avatarHtml(u, 'avatar-sm')}<span><strong>${escapeHtml(u.name || u.id)}</strong><small>${escapeHtml(u.divisi || 'Divisi belum diatur')} · ${escapeHtml(u.jabatan || 'Anggota')} · ${role === 'admin' ? 'Admin Workspace' : 'Anggota'}</small></span></div>
      <div class="member-admin-actions"><span class="member-status ${active ? 'is-active' : 'is-inactive'}">${active ? 'Aktif' : 'Nonaktif'}</span>${roleControl}<button type="button" class="btn ${active ? 'btn-danger' : 'btn-ghost'} btn-sm" onclick="setMemberActive('${escapeAttr(u.id)}', ${!active})">${active ? 'Nonaktifkan' : 'Aktifkan'}</button></div>
    </div>`;
  }).join('') : '<div class="chat-empty">Anggota tidak ditemukan.</div>';
  const ownerNote = document.getElementById('workspace-admin-owner-note');
  if (ownerNote) ownerNote.classList.toggle('hidden', !canAssignWorkspaceAdmins());
}

async function loadWorkspaceRoleCache() {
  if (!canAssignWorkspaceAdmins() || workspaceRoleCacheLoaded) return;
  try {
    const snap = await db.collection('accountAccess').get();
    workspaceRoleCache = {};
    snap.forEach(doc => { const d = doc.data() || {}; if (d.userId) workspaceRoleCache[d.userId] = d.role || 'member'; });
    workspaceRoleCacheLoaded = true;
  } catch (e) { console.warn('role registry unavailable', e); }
}

async function setWorkspaceRole(memberId, role) {
  if (!canAssignWorkspaceAdmins()) return showToast('Hanya pemilik workspace yang bisa mengatur admin.');
  if (!['admin', 'member'].includes(role)) return;
  if (memberId === GROUP_OWNER_ID) return showToast('Hak pemilik workspace tidak bisa diubah.');
  const member = findUser(memberId);
  if (!member) return showToast('Anggota tidak ditemukan.');
  const verb = role === 'admin' ? 'menjadikan admin' : 'mencabut akses admin dari';
  if (!(await bkConfirm(`Yakin ${verb} ${member.name || memberId}?`, role === 'admin' ? 'Tetapkan Admin Workspace?' : 'Cabut Admin?'))) return;
  try {
    if (!auth.currentUser) throw new Error('Sesi login tidak ditemukan. Silakan login ulang.');
    // Registry akun menggunakan email sebagai document ID dan userId sebagai penghubung ke TEAM.
    const memberEmail = emailFor(memberId);
    const accessRef = db.collection('accountAccess').doc(memberEmail);
    const accessSnap = await accessRef.get();
    if (!accessSnap.exists) {
      throw new Error(`Registry akun ${memberEmail} belum ditemukan. Pastikan anggota sudah pernah login dan memiliki accountAccess.`);
    }
    const accessData = accessSnap.data() || {};
    if (accessData.userId && accessData.userId !== memberId) {
      throw new Error('ID anggota pada registry akun tidak cocok. Periksa accountAccess sebelum mengubah role.');
    }
    // Firestore Rules mengizinkan perubahan role hanya dari owner workspace.
    await accessRef.update({ role, roleUpdatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    workspaceRoleCache[memberId] = role;
    renderMemberManagement();
    showToast(`${member.name || memberId} sekarang ${role === 'admin' ? 'admin' : 'anggota biasa'}.`);
  } catch (e) {
    console.error('set workspace role', e);
    const message = e?.code === 'permission-denied'
      ? 'Firestore menolak perubahan. Pastikan akun yang login adalah owner dan Rules Build 33 sudah dipublikasikan.'
      : (e?.message || String(e));
    showToast('Gagal mengubah peran: ' + message);
  }
}

function makeMemberId(name) {
  const slug = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 38);
  return `${slug || 'anggota'}-mdc.26.2`;
}

function updateMemberAccountPreview() {
  const name = document.getElementById('member-new-name')?.value || '';
  const id = makeMemberId(name);
  const idEl = document.getElementById('member-new-id');
  const emailEl = document.getElementById('member-new-email');
  if (idEl) idEl.value = name.trim() ? id : '';
  if (emailEl) emailEl.value = name.trim() ? emailFor(id) : '';
}

async function addMemberProfile() {
  if (!canManageMembers()) return showToast('Hanya admin yang bisa menambah anggota.');
  const name = String(document.getElementById('member-new-name')?.value || '').trim();
  const divisi = document.getElementById('member-new-division')?.value || '';
  const jabatan = String(document.getElementById('member-new-position')?.value || 'Anggota').trim() || 'Anggota';
  const password = String(document.getElementById('member-new-password')?.value || '');
  if (!name) return showToast('Nama anggota belum diisi.');
  if (password.length < 6) return showToast('Password sementara minimal 6 karakter.');
  if (!UPLOAD_SCRIPT_URL) return showToast('Apps Script belum dikonfigurasi.');
  const id = makeMemberId(name);
  const email = emailFor(id);
  const button = document.getElementById('member-create-btn');
  if (button) { button.disabled = true; button.textContent = 'Membuat akun…'; }
  try {
    const adminIdToken = await auth.currentUser.getIdToken(true);
    const response = await fetch(UPLOAD_SCRIPT_URL, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'createMember', secret: UPLOAD_SECRET, adminIdToken, id, email, name, divisi, jabatan, password })
    });
    const result = await response.json();
    if (!result.success) throw new Error(result.error || 'Backend gagal membuat akun anggota.');
    document.getElementById('member-new-name').value = '';
    document.getElementById('member-new-position').value = '';
    document.getElementById('member-new-password').value = '';
    updateMemberAccountPreview();
    showToast(`Akun ${email} berhasil dibuat. Berikan password sementara kepada anggota.`);
  } catch (e) {
    console.error('create member account', e);
    showToast('Gagal membuat akun: ' + (e?.message || e));
  } finally {
    if (button) { button.disabled = false; button.textContent = '＋ Tambah Anggota & Buat Akun'; }
  }
}

async function setMemberActive(memberId, active) {
  if (!canManageMembers()) return showToast('Hanya admin yang bisa mengubah status anggota.');
  if (memberId === currentUser?.id) return showToast('Akun admin yang sedang dipakai tidak bisa dinonaktifkan dari sini.');
  const member = findUser(memberId);
  if (!member) return showToast('Anggota tidak ditemukan.');
  const verb = active ? 'mengaktifkan' : 'menonaktifkan';
  if (!(await bkConfirm(`Yakin ${verb} ${member.name || memberId}? ${active ? 'Anggota bisa login kembali.' : 'Akses aplikasi dan semua grup/Japri akan dicabut; riwayat pesan tetap disimpan.'}`, `${active ? 'Aktifkan' : 'Nonaktifkan'} anggota?`))) return;
  try {
    const email = emailFor(memberId);
    const accessRef = db.collection('accountAccess').doc(email);
    const accessSnap = await accessRef.get();
    const preservedRole = accessSnap.exists ? (accessSnap.data()?.role || 'member') : 'member';
    const batch = db.batch();
    batch.set(db.collection('users').doc(memberId), { active: !!active, status: active ? 'aktif' : 'nonaktif', ...(active ? {} : { notificationEnabled: false, fcmToken: '' }), updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    batch.set(accessRef, { email, userId: memberId, active: !!active, role: preservedRole, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    await batch.commit();
    if (!active) {
      const chats = await db.collection('chats').get();
      let pending = db.batch(), count = 0;
      for (const doc of chats.docs) {
        const data = doc.data() || {};
        const ids = Array.isArray(data.memberIds) ? data.memberIds : [];
        const emails = Array.isArray(data.memberEmails) ? data.memberEmails : [];
        if (!ids.includes(memberId) && !emails.includes(email)) continue;
        const nextIds = ids.filter(x => x !== memberId);
        const nextEmails = emails.filter(x => x !== email);
        if (data.type !== 'group') continue; // Direct-message history stays stored; only group access is revoked here.
        const nextAdmins = (Array.isArray(data.adminEmails) ? data.adminEmails : []).filter(x => x !== email);
        pending.update(doc.ref, { memberIds: nextIds, memberEmails: nextEmails, adminEmails: nextAdmins, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
        count++;
        if (count >= 400) { await pending.commit(); pending = db.batch(); count = 0; }
      }
      if (count) await pending.commit();
      showToast('Anggota dinonaktifkan dan dikeluarkan dari grup chat. Riwayat pesan tetap disimpan.');
    } else {
      showToast('Anggota diaktifkan kembali. Pastikan akun Authentication-nya tersedia.');
    }
    renderMemberManagement();
  } catch (e) {
    console.error('member status update', e);
    showToast('Status anggota gagal diperbarui: ' + (e?.message || e));
  }
}

async function updateDriveFolder(id, link) {
  if (!isWorkspaceAdmin()) return showToast('Pengaturan Drive hanya bisa diubah admin.');
  try {
    await db.collection('driveAccounts').doc(id).update({ folderLink: link.trim() });
    showToast('Link folder disimpan ✓');
  } catch (e) {
    showToast('Gagal simpan: ' + e.message);
  }
}

function openAsetDriveFolder(rowId) {
  const row = document.getElementById(rowId);
  const email = row.querySelector('.aset-akun').value;
  const acc = DRIVE_ACCOUNTS.find(a => a.email === email);
  window.open(acc?.folderLink || 'https://drive.google.com', '_blank');
}

function openGalleryDriveFolder() {
  const email = document.getElementById('gallery-akun').value;
  const acc = DRIVE_ACCOUNTS.find(a => a.email === email);
  window.open(acc?.folderLink || 'https://drive.google.com', '_blank');
}

async function updateDrivePersen(id, val) {
  if (!isWorkspaceAdmin()) return showToast('Pengaturan Drive hanya bisa diubah admin.');
  const persen = Math.max(0, Math.min(100, Number(val) || 0));
  try {
    await db.collection('driveAccounts').doc(id).update({ persen });
  } catch (e) {
    showToast('Gagal update: ' + e.message);
  }
}

async function saveProfile() {
  if (isDemoAccount()) return showToast('Profil akun demo dikelola oleh admin.');
  const name = document.getElementById('profile-name-input').value.trim();
  const bio = document.getElementById('profile-bio-input').value.trim();
  const music = document.getElementById('profile-music').value.trim();
  if (!currentUser || !name) return;
  try {
    await db.collection('users').doc(currentUser.id).set({ name, bio, music }, { merge: true });
    currentUser.name = name; currentUser.bio = bio; currentUser.music = music;
    renderProfileHeader();
    setupMusic();
    showToast('Profil disimpan ✓');
  } catch (e) {
    showToast('Gagal simpan: ' + e.message);
  }
}

function renderBgSwatches() {
  const wrap = document.getElementById('bg-swatches');
  if (!wrap) return;
  const current = currentUser?.bg || 'default';
  wrap.innerHTML = Object.keys(BG_THEMES).map(key =>
    `<button type="button" class="bg-swatch ${key === current ? 'selected' : ''}" style="background:${BG_THEMES[key] || '#F4F3EF'}" onclick="pickBg('${key}')" aria-label="${key}"></button>`
  ).join('');
}

async function pickBg(key) {
  if (isDemoAccount()) return showToast('Pengaturan profil akun demo tidak tersedia.');
  if (!currentUser) return;
  currentUser.bg = key;
  applyUserBg();
  renderBgSwatches();
  try {
    await db.collection('users').doc(currentUser.id).set({ bg: key }, { merge: true });
  } catch (e) {
    showToast('Gagal simpan warna: ' + e.message);
  }
}

async function pasteMusicFromClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text || !text.includes('drive.google.com')) {
      showToast('Clipboard bukan link Drive — copy link-nya dulu di Drive');
      return;
    }
    document.getElementById('profile-music').value = text;
    showToast('Link ditempel ✓ — tap Simpan Profil buat aktifin');
  } catch (e) {
    showToast('Gagal baca clipboard — tempel manual aja di field-nya');
  }
}

async function changePassword() {
  const p1 = document.getElementById('profile-newpass').value;
  const p2 = document.getElementById('profile-newpass-confirm').value;
  if (!p1 || p1 !== p2) { showToast('Password baru & konfirmasi harus sama'); return; }
  try {
    await auth.currentUser.updatePassword(p1);
    document.getElementById('profile-newpass').value = '';
    document.getElementById('profile-newpass-confirm').value = '';
    showToast('Password diganti ✓');
  } catch (e) {
    showToast('Gagal ganti password, coba logout-login ulang dulu (' + e.code + ')');
  }
}


/* ---------- Batu Kunci push event bridge (Firebase Spark + Apps Script) ---------- */
async function bkDispatchPushEvent(eventData) {
  if (isDemoAccount()) return;
  try {
    if (!currentUser || !auth.currentUser || !UPLOAD_SCRIPT_URL) return;
    const idToken = await auth.currentUser.getIdToken();
    const response = await fetch(UPLOAD_SCRIPT_URL, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'sendPushEvent', secret: UPLOAD_SECRET, idToken, ...eventData })
    });
    const result = await response.json();
    if (!response.ok || !result.success) console.warn('Batu Kunci push bridge:', result.error || response.status);
  } catch (error) {
    // Push must never cancel or undo a successfully saved chat/project action.
    console.warn('Batu Kunci push event could not be sent:', error);
  }
}

/* ---------- Browser Push Notifications ---------- */
function notificationPreferenceKey() { return currentUser ? `bk-notifications-${currentUser.id}` : 'bk-notifications'; }
function getNotificationPreference() {
  try {
    const v = localStorage.getItem(notificationPreferenceKey());
    return v === null ? true : v === '1';
  } catch(e) { return true; }
}
function updateNotificationPermissionUI() {
  const toggle = document.getElementById('notification-setting-toggle');
  const title = document.getElementById('notification-permission-title');
  const text = document.getElementById('notification-permission-text');
  const box = document.getElementById('notification-permission-box');
  if (toggle) toggle.checked = getNotificationPreference();
  if (!title || !text) return;
  if (!('Notification' in window)) {
    title.textContent = 'Status: browser tidak mendukung';
    text.textContent = 'Browser ini tidak menyediakan Web Notification.';
    return;
  }
  const p = Notification.permission;
  if (p === 'granted') {
    title.textContent = 'Status: aktif ✓';
    text.textContent = 'Notifikasi browser sudah diizinkan di perangkat ini.';
    if (box) box.classList.remove('needs-permission');
  } else if (p === 'denied') {
    title.textContent = 'Status: diblokir';
    text.textContent = 'Chrome memblokir notifikasi. Aktifkan lagi dari pengaturan izin situs Chrome.';
    if (box) box.classList.add('needs-permission');
  } else {
    title.textContent = 'Status: menunggu izin';
    text.textContent = 'Saat diizinkan, Batu Kunci dapat menampilkan reminder dan pesan baru sebagai notifikasi Chrome.';
    if (box) box.classList.add('needs-permission');
  }
}
async function setNotificationPreference(enabled) {
  try { localStorage.setItem(notificationPreferenceKey(), enabled ? '1' : '0'); } catch(e) {}
  if (currentUser) {
    try { await db.collection('users').doc(currentUser.id).set({ notificationEnabled: !!enabled, notificationPreferenceUpdatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }); }
    catch (e) { console.warn('Gagal sinkron pengaturan notifikasi:', e); }
  }
  if (enabled) await requestNotificationPermission(false);
  updateNotificationPermissionUI();
}
async function requestNotificationPermission(force = false) {
  if (!('Notification' in window)) { updateNotificationPermissionUI(); return 'unsupported'; }
  if (!force && !getNotificationPreference()) return Notification.permission;
  try {
    const permission = await Notification.requestPermission();
    updateNotificationPermissionUI();
    if (permission === 'granted') await registerFirebasePush();
    return permission;
  } catch (e) {
    console.warn('Notification permission:', e);
    updateNotificationPermissionUI();
    return 'error';
  }
}
async function registerFirebasePush() {
  if (!('serviceWorker' in navigator) || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    bkMessagingRegistration = await navigator.serviceWorker.register('./firebase-messaging-sw.js');
    if (!window.firebase.messaging) return;
    bkMessaging = firebase.messaging();
    const tokenOptions = { serviceWorkerRegistration: bkMessagingRegistration };
    if (FCM_VAPID_KEY) tokenOptions.vapidKey = FCM_VAPID_KEY;
    const token = await bkMessaging.getToken(tokenOptions);
    if (token && currentUser) {
      await db.collection('users').doc(currentUser.id).set({ notificationEnabled: true, fcmToken: token, fcmTokenUpdatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    }
    bkMessaging.onMessage(payload => {
      if (!getNotificationPreference()) return;
      const title = payload.notification?.title || payload.data?.title || 'Batu Kunci';
      const body = payload.notification?.body || payload.data?.body || 'Ada pembaruan baru.';
      try { new Notification(title, { body, icon: './icon-192.png', tag: payload.data?.tag || 'batukunci' }); } catch(e) {}
    });
  } catch (e) {
    console.warn('Batu Kunci FCM registration:', e);
    const msg=String(e?.message||e);
    if(/vapid|token|registration|permission/i.test(msg)) showToast('Push notification belum terdaftar: buka Settings > Notifikasi lalu izinkan lagi.');
  }
}
function initNotificationSystem() {
  if (isDemoAccount()) return;
  updateNotificationPermissionUI();
  if (getNotificationPreference() && 'Notification' in window && Notification.permission === 'default') {
    // Delay sedikit supaya prompt tidak muncul sebelum halaman selesai dirender.
    setTimeout(() => requestNotificationPermission(false), 1400);
  } else if (getNotificationPreference() && Notification.permission === 'granted') {
    registerFirebasePush();
  }
}

/* ---------- Notifications & Chat ---------- */

function startNotifications() {
  if (!currentUser || isDemoAccount()) return;
  stopNotifications();
  unsubNotifications = db.collection('notifications')
    .where('userId', '==', currentUser.id)
    .limit(30)
    .onSnapshot(snap => {
      notificationCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      notificationCache.sort((a,b) => ((b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
      renderNotifications();
    }, e => console.warn('notifications listener', e));
  setTimeout(checkDeadlineReminders, 700);
}
function stopNotifications() { if (unsubNotifications) { unsubNotifications(); unsubNotifications = null; } notificationCache = []; renderNotifications(); }
function renderNotifications() {
  const list = document.getElementById('notification-list');
  const count = document.getElementById('notification-count');
  if (!list) return;
  const unread = notificationCache.filter(n => !n.read).length;
  if (count) { count.textContent = unread > 9 ? '9+' : unread; count.classList.toggle('hidden', unread === 0); }
  list.innerHTML = notificationCache.length ? notificationCache.map(n => `<button class="notification-item ${n.read ? '' : 'unread'}" onclick="openNotification('${n.id}', '${escapeAttr(n.projectId || '')}')"><span class="notification-dot"></span><span><strong>${escapeHtml(n.title || 'Notifikasi')}</strong><small>${escapeHtml(n.body || '')}</small></span></button>`).join('') : '<div class="notification-empty">Belum ada notifikasi.</div>';
}
function toggleNotifications() { const p = document.getElementById('notification-panel'); if (!p) return; p.classList.toggle('hidden'); }
async function markNotificationsRead() { if (!currentUser) return; const unread = notificationCache.filter(n => !n.read).slice(0, 20); try { const batch = db.batch(); unread.forEach(n => batch.update(db.collection('notifications').doc(n.id), { read: true })); await batch.commit(); } catch(e) { console.warn(e); } }
async function openNotification(id, projectId) { try { await db.collection('notifications').doc(id).set({read:true}, {merge:true}); } catch(e){} document.getElementById('notification-panel')?.classList.add('hidden'); if (projectId) { expandedProjectId = projectId; activeTab = 'belum'; showView('home'); } }
function requestBrowserNotifications() { if ('Notification' in window && Notification.permission === 'default') { setTimeout(() => Notification.requestPermission().catch(()=>{}), 1200); } }
async function checkDeadlineReminders() {
  if (!currentUser) return;
  const today = new Date(); today.setHours(0,0,0,0);
  for (const p of PROJECTS) {
    if (!p.deadline || p.status === 'selesai') continue;
    const left = daysUntil(p.deadline);
    if (left < 0 || left > 3) continue;
    const key = `${currentUser.id}_${p.id}_${p.deadline}_h${left}`.replace(/[^a-zA-Z0-9_-]/g,'_');
    const title = left === 0 ? 'Deadline hari ini' : `Deadline H-${left}`;
    const body = `Project “${p.nama}” belum selesai dan deadline ${formatTanggal(p.deadline)}.`;
    try {
      const ref = db.collection('notifications').doc(key);
      const snap = await ref.get();
      if (!snap.exists) {
        await ref.set({userId: currentUser.id, projectId: p.id, type:'deadline', title, body, read:false, createdAt: firebase.firestore.FieldValue.serverTimestamp()});
        if (getNotificationPreference() && 'Notification' in window && Notification.permission === 'granted') new Notification(title, {body, tag:`deadline-${p.id}`});
      }
    } catch (e) { console.warn('deadline reminder', e); }
  }
}

function escapeAttr(s) { return String(s || '').replace(/'/g, '&#39;').replace(/"/g, '&quot;'); }
function setChatTab(tab) {
  chatTab = tab;
  document.querySelectorAll('.chat-tab').forEach(b => b.classList.toggle('active', b.dataset.chatTab === tab));
  ['comments','groups','dm'].forEach(x => document.getElementById('chat-'+x+'-panel')?.classList.toggle('hidden', x !== tab));
  renderChat();
}
function renderChat() {
  if (isDemoAccount()) return showToast('Chat tim dan Japri dinonaktifkan untuk akun demo.');
  if (!document.getElementById('view-chat')) return;
  if (chatTab === 'comments') renderCommentPicker();
  if (chatTab === 'groups') renderGroups();
  if (chatTab === 'dm') renderDms();
}
function renderCommentPicker() {
  const sel = document.getElementById('comment-project-select'); if (!sel) return;
  if (!PROJECTS.length) { sel.innerHTML = '<option value="">Belum ada project</option>'; document.getElementById('project-comments').innerHTML='<div class="chat-empty">Belum ada project untuk dikomentari.</div>'; return; }
  if (!selectedCommentProjectId || !PROJECTS.some(p=>p.id===selectedCommentProjectId)) selectedCommentProjectId = PROJECTS[0].id;
  sel.innerHTML = PROJECTS.map(p=>`<option value="${p.id}" ${p.id===selectedCommentProjectId?'selected':''}>${escapeHtml(p.nama)}</option>`).join('');
  loadProjectComments(selectedCommentProjectId);
}
function selectCommentProject(id) { selectedCommentProjectId=id; loadProjectComments(id); }
function openProjectComments(id) { selectedCommentProjectId=id; showView('chat'); setChatTab('comments'); }
function loadProjectComments(projectId) {
  if (unsubChatMessages) { unsubChatMessages(); unsubChatMessages=null; }
  const box=document.getElementById('project-comments'); if (!box || !projectId) return;
  unsubChatMessages = db.collection('projects').doc(projectId).collection('comments').orderBy('createdAt','asc').onSnapshot(snap=>{
    box.innerHTML = snap.empty ? '<div class="chat-empty">Belum ada komentar. Mulai obrolannya.</div>' : snap.docs.map(d=>messageHtml({id:d.id,...d.data()})).join(''); box.scrollTop=box.scrollHeight;
  }, e=>{ box.innerHTML='<div class="chat-empty">Komentar belum bisa dimuat.</div>'; console.warn(e); });
}
async function sendProjectComment(e) {
  if (isDemoAccount()) return showToast('Komentar project tim tidak tersedia di akun demo.');
  e.preventDefault();
  const input=document.getElementById('project-comment-input');
  const text=(input?.value||'').trim();
  if(!text||!selectedCommentProjectId||!currentUser)return;
  input.value='';
  const project = PROJECTS.find(p=>p.id===selectedCommentProjectId);
  const commentRef = await db.collection('projects').doc(selectedCommentProjectId).collection('comments').add({senderId:currentUser.id,senderName:currentUser.name,text,createdAt:firebase.firestore.FieldValue.serverTimestamp()});
  bkDispatchPushEvent({ eventType: 'comment', projectId: selectedCommentProjectId, commentId: commentRef.id });
  const recipients = [...new Set([...(project?.assignedTo||[]), project?.createdBy].filter(Boolean))].filter(id=>id!==currentUser.id);
  const batch = db.batch();
  recipients.forEach(userId=>{
    const ref=db.collection('notifications').doc();
    batch.set(ref,{userId,projectId:selectedCommentProjectId,type:'comment',title:`Komentar baru di ${project?.nama||'project'}`,body:`${currentUser.name}: ${text.slice(0,120)}`,read:false,createdAt:firebase.firestore.FieldValue.serverTimestamp()});
  });
  if(recipients.length) await batch.commit();
  loadProjectDetailComments(selectedCommentProjectId);
}
function chatUsername(user){
  if(!user) return '';
  const raw=String(user.username||user.userName||user.handle||user.id||user.name||'').trim();
  return raw.replace(/^@+/,'').replace(/\s+/g,'').replace(/[^a-zA-Z0-9._-]/g,'').slice(0,32) || 'user';
}
function groupMentionCandidates(group){
  if(!group) return [];
  return groupMemberIds(group).map(id=>findUser(id)).filter(isMemberActive);
}
function escapeRegex(s){return String(s||'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function renderChatText(text, mentions=[], mentionAll=false){
  let out=escapeHtml(text||'');
  if(mentionAll) out=out.replace(/(^|\s)@all(?=\s|$)/gi,'$1<span class="chat-mention all">@all</span>');
  (mentions||[]).forEach(id=>{
    const u=findUser(id); if(!u)return;
    const handle=chatUsername(u); if(!handle)return;
    const re=new RegExp('(^|\\s)@'+escapeRegex(handle)+'(?=\\s|$)','gi');
    out=out.replace(re,(match,prefix)=>prefix+'<span class="chat-mention">@'+handle+'</span>');
  });
  return `<div class="chat-text">${out}</div>`;
}
function messageHtml(m) {
  const mine=m.senderId===currentUser?.id;
  const attachment=m.attachment ? renderChatAttachment(m.attachment) : '';
  const text=m.text ? renderChatText(m.text,m.mentions,m.mentionAll) : '';
  return `<div class="chat-message ${mine?'mine':''}"><div class="chat-avatar">${initials(m.senderName||findUser(m.senderId)?.name||'?')}</div><div><div class="chat-message-meta"><strong>${escapeHtml(m.senderName||findUser(m.senderId)?.name||'Anggota')}</strong><small>${formatChatTime(m.createdAt)}</small></div><div class="chat-bubble">${attachment}${text}</div></div></div>`;
}
function chatDriveUrls(a){
  const fileId = String(a?.fileId || '').trim();
  const viewLink = String(a?.driveViewLink || a?.url || '').trim();
  if (!fileId) return { view:viewLink, download:viewLink, thumbnail:viewLink };
  return {
    view: viewLink || `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`,
    download: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`,
    thumbnail: `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`
  };
}
function renderChatAttachment(a){
  if(!a)return '';
  const u=chatDriveUrls(a);
  const name=escapeHtml(a.name||'Lampiran');
  if(a.type==='image'){
    return `<div class="chat-media-wrap image"><a class="chat-media image" href="${escapeAttr(u.view)}" target="_blank" rel="noopener"><img src="${escapeAttr(u.thumbnail)}" alt="Foto" loading="lazy" onerror="this.onerror=null;this.src='${escapeAttr(u.view)}';"></a><a class="chat-media-open" href="${escapeAttr(u.view)}" target="_blank" rel="noopener">Buka foto</a></div>`;
  }
  if(a.type==='video'){
    return `<div class="chat-media-wrap video"><video class="chat-media video" controls preload="none" playsinline src="${escapeAttr(u.download)}"></video><a class="chat-media-open" href="${escapeAttr(u.view)}" target="_blank" rel="noopener">Buka video</a></div>`;
  }
  if(a.type==='audio'){
    return `<div class="chat-audio"><span>🎙️ VN</span><audio controls preload="none" src="${escapeAttr(u.download)}"></audio><a class="chat-media-open" href="${escapeAttr(u.view)}" target="_blank" rel="noopener">Buka VN</a></div>`;
  }
  return `<a class="chat-file" href="${escapeAttr(u.view)}" target="_blank" rel="noopener">📎 ${name}</a>`;
}
function formatChatTime(ts) { const d=ts?.toDate?ts.toDate():new Date(); return d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'}); }
function groupIsAdmin(group) { return !!(group && currentUser && Array.isArray(group.adminEmails) && group.adminEmails.includes(currentUser.authEmail)); }
function groupMemberIds(group) { return Array.isArray(group?.memberIds) ? group.memberIds : []; }
function groupMemberEmails(ids) { return (ids || []).map(id => id + '@batukunci.app'); }
function groupAdminIds(group) { return groupMemberIds(group).filter(id => (group.adminEmails || []).includes(id + '@batukunci.app')); }
async function ensureDefaultGroup() {
  if (isDemoAccount()) return;
  if (!currentUser) return;
  const ref = db.collection('chats').doc('team-media-kreatif');
  try {
    const snap = await ref.get();
    const memberIds = TEAM.map(u=>u.id);
    const base = { type:'group', name:'Tim Media Kreatif', memberIds, memberEmails:groupMemberEmails(memberIds), updatedAt:firebase.firestore.FieldValue.serverTimestamp() };
    if (!snap.exists) {
      if (currentUser.id !== GROUP_OWNER_ID) return;
      await ref.set({...base, createdBy:GROUP_OWNER_ID, adminEmails:[GROUP_OWNER_ID+'@batukunci.app'], createdAt:firebase.firestore.FieldValue.serverTimestamp()});
    } else if (currentUser.id === GROUP_OWNER_ID && !(snap.data()?.adminEmails || []).length) {
      await ref.set({adminEmails:[GROUP_OWNER_ID+'@batukunci.app'], memberEmails:groupMemberEmails(snap.data()?.memberIds||TEAM.map(u=>u.id))},{merge:true});
    }
    // Migrasi satu kali: grup lama tanpa admin menjadi milik Fadli.
    if (currentUser.id === GROUP_OWNER_ID) {
      const all = await db.collection('chats').where('type','==','group').get();
      const batch = db.batch(); let count = 0;
      all.docs.forEach(d => { const g=d.data(); if (!(g.adminEmails||[]).length || !(g.memberEmails||[]).length) { batch.set(d.ref,{adminEmails:(g.adminEmails&&g.adminEmails.length)?g.adminEmails:[GROUP_OWNER_ID+'@batukunci.app'], memberEmails:groupMemberEmails(g.memberIds||[]), updatedAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true}); count++; } });
      if (count) await batch.commit();
    }
  } catch (e) { console.warn('group migration', e); }
}
async function renderGroups() {
  if (!currentUser || !isMemberActive(currentUser)) return;
  const list=document.getElementById('group-list'); if(!list)return;
  const snap=await db.collection('chats').where('memberEmails','array-contains',currentUser.authEmail).get();
  const groups=snap.docs.map(d=>({id:d.id,...d.data()})).filter(g=>g.type==='group' && groupMemberIds(g).includes(currentUser?.id));
  if(selectedGroupId && !groups.some(g=>g.id===selectedGroupId)) selectedGroupId=null;
  if(!selectedGroupId && groups[0]) selectedGroupId=groups[0].id;
  list.innerHTML=groups.length?groups.map(g=>`<button class="chat-list-item ${g.id===selectedGroupId?'active':''}" onclick="selectGroup('${g.id}')"><strong>${escapeHtml(g.name)}</strong><small>${groupMemberIds(g).length} anggota${groupIsAdmin(g)?' · Admin':''}</small></button>`).join(''):'<div class="chat-empty">Belum ada grup.</div>';
  if(selectedGroupId) loadGroupMessages(selectedGroupId);
}
function selectGroup(id){selectedGroupId=id;renderGroups();}
async function getSelectedGroup(){ if(!selectedGroupId)return null; const d=await db.collection('chats').doc(selectedGroupId).get(); return d.exists?{id:d.id,...d.data()}:null; }
function renderGroupAdminActions(group){
  const admin=groupIsAdmin(group);
  const btn=document.getElementById('group-edit-btn');
  const leaveBtn=document.getElementById('group-leave-btn');
  if(btn) btn.classList.toggle('hidden', !admin);
  if(leaveBtn) leaveBtn.classList.toggle('hidden', !group || !groupMemberIds(group).includes(currentUser?.id));
  const label=document.getElementById('group-chat-admin-label');
  if(label) label.textContent=admin?'Admin grup':'Anggota grup';
}
async function loadGroupMessages(id){
  if(unsubChatMessages){unsubChatMessages();unsubChatMessages=null;}
  const box=document.getElementById('group-messages'); const title=document.getElementById('group-chat-title'); if(!box)return;
  const d=await db.collection('chats').doc(id).get(); const group=d.exists?{id:d.id,...d.data()}:null;
  if(title) title.textContent=group?.name||'Grup'; renderGroupAdminActions(group);
  unsubChatMessages=db.collection('chats').doc(id).collection('messages').orderBy('createdAt','asc').onSnapshot(s=>{box.innerHTML=s.empty?'<div class="chat-empty">Belum ada pesan.</div>':s.docs.map(d=>messageHtml({id:d.id,...d.data()})).join('');box.scrollTop=box.scrollHeight;});
}
async function sendGroupMessage(e){
  e.preventDefault();
  if (!currentUser || !isMemberActive(currentUser)) return showToast('Akun tidak aktif.');
  const i=document.getElementById('group-message-input'); const text=(i?.value||'').trim();
  if(!text||!selectedGroupId)return;
  const group=await getSelectedGroup();
  if(!group||!groupMemberIds(group).includes(currentUser.id))return showToast('Anda bukan anggota grup ini.');
  i.value=''; hideMentionPicker();
  await sendChatText(selectedGroupId,text,collectMentions(text,group));
}
function collectMentions(text,group){
  const mentions=[]; const mentionAll=/(^|\s)@all(?=\s|$)/i.test(text);
  groupMentionCandidates(group).forEach(u=>{
    const h=chatUsername(u); if(h && new RegExp('(^|\\s)@'+escapeRegex(h)+'(?=\\s|$)','i').test(text)) mentions.push(u.id);
  });
  return {mentions:[...new Set(mentions)],mentionAll};
}
async function sendChatText(chatId,text,meta={mentions:[],mentionAll:false}){
  const messageRef = await db.collection('chats').doc(chatId).collection('messages').add({senderId:currentUser.id,senderName:currentUser.name,text,mentions:meta.mentions||[],mentionAll:!!meta.mentionAll,createdAt:firebase.firestore.FieldValue.serverTimestamp()});
  await db.collection('chats').doc(chatId).set({updatedAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true});
  bkDispatchPushEvent({ eventType: 'chat', chatId, messageId: messageRef.id });
}
function hideMentionPicker(){const el=document.getElementById('group-mention-picker');if(el)el.classList.add('hidden');}
function getMentionQuery(input){
  const pos=input.selectionStart ?? input.value.length; const before=input.value.slice(0,pos);
  const m=before.match(/(^|\s)@([a-zA-Z0-9._-]*)$/); return m?{query:m[2].toLowerCase(),start:pos-m[2].length-1,end:pos}:null;
}
async function updateMentionPicker(){
  const input=document.getElementById('group-message-input'); const picker=document.getElementById('group-mention-picker'); if(!input||!picker)return;
  const q=getMentionQuery(input); if(!q){hideMentionPicker();return;}
  const group=await getSelectedGroup(); if(!group){hideMentionPicker();return;}
  const candidates=[{id:'__all__',name:'Semua anggota',handle:'all',all:true},...groupMentionCandidates(group).map(u=>({id:u.id,name:u.name,handle:chatUsername(u)}))].filter(x=>x.handle.toLowerCase().startsWith(q.query));
  if(!candidates.length){hideMentionPicker();return;}
  picker.innerHTML=candidates.map(x=>`<button type="button" class="chat-mention-option" onclick="insertGroupMention('${escapeAttr(x.handle)}')"><span class="chat-mention-at">@</span><span><strong>${escapeHtml(x.handle)}</strong><small>${escapeHtml(x.all?'Semua anggota':x.name)}</small></span></button>`).join('');
  picker.classList.remove('hidden');
}
function insertGroupMention(handle){
  const input=document.getElementById('group-message-input'); if(!input)return; const q=getMentionQuery(input); if(!q)return;
  const before=input.value.slice(0,q.start), after=input.value.slice(q.end); input.value=before+'@'+handle+' '+after; const pos=(before+'@'+handle+' ').length; input.focus(); input.setSelectionRange(pos,pos); hideMentionPicker();
}
document.addEventListener('input',e=>{if(e.target?.id==='group-message-input')updateMentionPicker();});
document.addEventListener('click',e=>{if(!e.target.closest('#group-message-input')&&!e.target.closest('#group-mention-picker'))hideMentionPicker();});
async function handleChatMediaSelected(input,mode){
  if (isDemoAccount()) return showToast('Chat tidak tersedia di akun demo.');
  const file=input?.files?.[0]; input.value=''; if(!file)return;
  const chatId=mode==='group'?selectedGroupId:(selectedDmUserId?dmChatId(currentUser.id,selectedDmUserId):null);
  if(!chatId)return showToast('Pilih chat dulu.');
  if(file.size>50*1024*1024)return showToast('File maksimal 50 MB.');
  try{
    showToast('Mengunggah lampiran ke Drive…');
    const type=file.type.startsWith('image/')?'image':file.type.startsWith('video/')?'video':'file';
    const fileData=await fileToBase64(file);
    const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
    const res=await fetch(UPLOAD_SCRIPT_URL,{
      method:'POST',
      headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({
        secret:UPLOAD_SECRET,
        fileName:`chat_${chatId}_${Date.now()}_${safeName}`,
        mimeType:file.type||'application/octet-stream',
        fileData,
        folderId:CHAT_MEDIA_FOLDER_ID,
        idToken: await auth.currentUser.getIdToken()
      })
    });
    const result=await res.json();
    if(!result.success)throw new Error(result.error||'upload gagal');
    const url=type==='image'
      ? `https://drive.google.com/uc?export=view&id=${result.fileId}`
      : `https://drive.google.com/uc?export=download&id=${result.fileId}`;
    const messageRef = await db.collection('chats').doc(chatId).collection('messages').add({
      senderId:currentUser.id,
      senderName:currentUser.name,
      text:'',
      attachment:{type,url,name:file.name,size:file.size,mime:file.type,fileId:result.fileId,driveViewLink:result.viewLink||''},
      createdAt:firebase.firestore.FieldValue.serverTimestamp()
    });
    await db.collection('chats').doc(chatId).set({updatedAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true});
    bkDispatchPushEvent({ eventType: 'chat', chatId, messageId: messageRef.id });
    showToast(type==='image'?'Foto terkirim ✓':type==='video'?'Video terkirim ✓':'File terkirim ✓');
  }catch(err){console.error(err);showToast('Gagal mengunggah: '+(err?.message||err));}
}
async function toggleVoiceRecording(mode){
  if (isDemoAccount()) return showToast('Chat tim dan pesan suara dinonaktifkan untuk akun demo.');
  if(activeVoiceRecorder){ if(activeVoiceMode===mode) activeVoiceRecorder.stop(); return; }
  const chatId=mode==='group'?selectedGroupId:(selectedDmUserId?dmChatId(currentUser.id,selectedDmUserId):null);
  if(!chatId)return showToast('Pilih chat dulu.');
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)return showToast('Browser ini belum mendukung rekaman suara.');
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(x=>MediaRecorder.isTypeSupported(x))||'';
    activeVoiceChunks=[]; activeVoiceMode=mode; activeVoiceRecorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
    activeVoiceRecorder.ondataavailable=e=>{if(e.data?.size)activeVoiceChunks.push(e.data);};
    activeVoiceRecorder.onstop=async()=>{
      stream.getTracks().forEach(t=>t.stop());
      const blob=new Blob(activeVoiceChunks,{type:activeVoiceRecorder.mimeType||'audio/webm'}); const currentMode=activeVoiceMode;
      activeVoiceRecorder=null; activeVoiceChunks=[]; activeVoiceMode=null; updateVoiceButtons(false,currentMode);
      if(blob.size>10*1024*1024)return showToast('VN terlalu besar.');
      try{
        showToast('Mengunggah VN ke Drive…'); const ext=blob.type.includes('mp4')?'m4a':'webm';
        const fileData=await fileToBase64(new File([blob],`voice_${Date.now()}.${ext}`,{type:blob.type}));
        const res=await fetch(UPLOAD_SCRIPT_URL,{
          method:'POST',
          headers:{'Content-Type':'text/plain;charset=utf-8'},
          body:JSON.stringify({
            secret:UPLOAD_SECRET,
            fileName:`chat_${chatId}_${Date.now()}_voice.${ext}`,
            mimeType:blob.type||'audio/webm',
            fileData,
            folderId:CHAT_MEDIA_FOLDER_ID,
            idToken: await auth.currentUser.getIdToken()
          })
        });
        const result=await res.json();
        if(!result.success)throw new Error(result.error||'upload gagal');
        const url=`https://drive.google.com/uc?export=download&id=${result.fileId}`;
        const messageRef = await db.collection('chats').doc(chatId).collection('messages').add({senderId:currentUser.id,senderName:currentUser.name,text:'',attachment:{type:'audio',url,name:'Voice Note',size:blob.size,mime:blob.type,fileId:result.fileId,driveViewLink:result.viewLink||''},createdAt:firebase.firestore.FieldValue.serverTimestamp()});
        await db.collection('chats').doc(chatId).set({updatedAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true});
        bkDispatchPushEvent({ eventType: 'chat', chatId, messageId: messageRef.id }); showToast('VN terkirim ✓');
      }catch(err){console.error(err);showToast('Gagal mengirim VN: '+(err?.message||err));}
    };
    activeVoiceRecorder.start(); updateVoiceButtons(true,mode); showToast('Merekam VN… tekan tombol merah lagi untuk selesai.');
  }catch(err){showToast('Izin mikrofon ditolak atau tidak tersedia.');}
}
function updateVoiceButtons(recording,mode){
  const id=mode==='group'?'group':'dm'; const btn=document.querySelector(`#${id}-message-input`)?.closest('.chat-composer')?.querySelector('.chat-attach-btn.voice');
  if(btn){btn.classList.toggle('recording',recording);btn.textContent=recording?'■':'●';btn.title=recording?'Hentikan rekaman':'Rekam VN';}
}
function renderDms(){const list=document.getElementById('dm-list');if(!list)return;const users=activeTeam().filter(u=>u.id!==currentUser?.id);if(!selectedDmUserId&&users[0])selectedDmUserId=users[0].id;list.innerHTML=users.map(u=>`<button class="chat-list-item ${u.id===selectedDmUserId?'active':''}" onclick="selectDm('${u.id}')">${avatarHtml(u,'avatar-sm')}<span><strong>${escapeHtml(u.name)}</strong><small>Pesan pribadi</small></span></button>`).join('');if(selectedDmUserId)loadDmMessages(selectedDmUserId);}
function dmChatId(a,b){return ['dm',... [a,b].sort()].join('__');}
function selectDm(id){selectedDmUserId=id;renderDms();}
async function loadDmMessages(otherId){const box=document.getElementById('dm-messages');const title=document.getElementById('dm-chat-title');const u=findUser(otherId);if(title)title.textContent=u?.name||'Japri';if(unsubChatMessages){unsubChatMessages();unsubChatMessages=null;}const id=dmChatId(currentUser.id,otherId);const otherEmail=u?.authEmail||'';await db.collection('chats').doc(id).set({type:'dm',memberIds:[currentUser.id,otherId],memberEmails:[currentUser.authEmail,otherEmail].filter(Boolean)},{merge:true});unsubChatMessages=db.collection('chats').doc(id).collection('messages').orderBy('createdAt','asc').onSnapshot(s=>{box.innerHTML=s.empty?'<div class="chat-empty">Belum ada pesan. Kirim yang pertama.</div>':s.docs.map(d=>messageHtml({id:d.id,...d.data()})).join('');box.scrollTop=box.scrollHeight;});}
async function sendDirectMessage(e){e.preventDefault();const i=document.getElementById('dm-message-input');const text=(i?.value||'').trim();if(!text||!selectedDmUserId)return;i.value='';const id=dmChatId(currentUser.id,selectedDmUserId);await db.collection('chats').doc(id).set({type:'dm',memberIds:[currentUser.id,selectedDmUserId],memberEmails:[currentUser.authEmail,findUser(selectedDmUserId)?.authEmail||''],updatedAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true});await sendChatText(id,text);}
function stopChatMessages(){if(unsubChatMessages){unsubChatMessages();unsubChatMessages=null;}}
function openCreateGroup(){
  openGroupEditor(null);
}
async function openGroupEditor(groupId){
  let group=null;
  if(groupId){ const d=await db.collection('chats').doc(groupId).get(); if(!d.exists)return; group={id:d.id,...d.data()}; if(!groupIsAdmin(group)){showToast('Hanya admin yang bisa mengedit grup.');return;} }
  const modal=document.getElementById('group-editor-modal'); if(!modal)return;
  document.getElementById('group-editor-title').textContent=group?'Edit Grup':'Buat Grup';
  document.getElementById('group-editor-name').value=group?.name||'';
  const memberIds=new Set(group?.memberIds||[currentUser.id]);
  memberIds.add(currentUser.id);
  const admins=new Set(group?.adminEmails||[currentUser.authEmail]);
  const wrap=document.getElementById('group-member-picker');
  wrap.innerHTML=activeTeam().map(u=>{const checked=memberIds.has(u.id);const isAdmin=admins.has(u.id+'@batukunci.app');return `<label class="group-member-row"><span class="group-member-main">${avatarHtml(u,'avatar-sm')}<span><strong>${escapeHtml(u.name)}</strong><small>${u.id===currentUser.id?'Anda':''}</small></span></span><span class="group-member-actions"><label class="mini-check"><input type="checkbox" class="group-member-check" value="${u.id}" ${checked?'checked':''} onchange="syncAdminCheckboxes()"><span>Anggota</span></label><label class="mini-check"><input type="checkbox" class="group-admin-check" value="${u.id}" ${isAdmin?'checked':''} ${checked?'':'disabled'}><span>Admin</span></label></span></label>`;}).join('');
  modal.dataset.groupId=groupId||'';
  const delBtn=document.getElementById('group-delete-btn'); if(delBtn) delBtn.classList.toggle('hidden', !group);
  const countEl=document.getElementById('group-picker-count'); if(countEl) countEl.textContent=`${memberIds.size} anggota`;
  modal.classList.remove('hidden'); document.body.classList.add('modal-open'); syncAdminCheckboxes();
}
function syncAdminCheckboxes(){let count=0;document.querySelectorAll('.group-member-row').forEach(row=>{const member=row.querySelector('.group-member-check');const admin=row.querySelector('.group-admin-check');if(member?.checked)count++;if(admin){admin.disabled=!member.checked;if(!member.checked)admin.checked=false;}});const countEl=document.getElementById('group-picker-count');if(countEl)countEl.textContent=`${count} anggota`;}
function closeGroupEditor(){const m=document.getElementById('group-editor-modal');if(m)m.classList.add('hidden');document.body.classList.remove('modal-open');}
async function saveGroupEditor(){
  const modal=document.getElementById('group-editor-modal'); const groupId=modal.dataset.groupId||''; const name=(document.getElementById('group-editor-name').value||'').trim();
  if(!name){showToast('Nama grup belum diisi.');return;}
  const memberIds=[...document.querySelectorAll('.group-member-check:checked')].map(x=>x.value);
  if(!memberIds.includes(currentUser.id)){memberIds.push(currentUser.id);}
  const adminEmails=[...document.querySelectorAll('.group-admin-check:checked')].map(x=>x.value+'@batukunci.app');
  if(!adminEmails.includes(currentUser.authEmail))adminEmails.push(currentUser.authEmail);
  try{
    if(groupId){
      const ref=db.collection('chats').doc(groupId); const snap=await ref.get(); if(!snap.exists||!groupIsAdmin({id:snap.id,...snap.data()})){showToast('Akses ditolak: hanya admin.');return;}
      await ref.update({name,memberIds,memberEmails:groupMemberEmails(memberIds),adminEmails,updatedAt:firebase.firestore.FieldValue.serverTimestamp()}); selectedGroupId=groupId; showToast('Info grup diperbarui ✓');
    }else{
      const ref=await db.collection('chats').add({type:'group',name,memberIds,memberEmails:groupMemberEmails(memberIds),adminEmails,createdBy:currentUser.id,createdAt:firebase.firestore.FieldValue.serverTimestamp(),updatedAt:firebase.firestore.FieldValue.serverTimestamp()}); selectedGroupId=ref.id; showToast('Grup dibuat ✓');
    }
    closeGroupEditor(); await renderGroups();
  }catch(e){showToast('Gagal menyimpan grup: '+e.message);}
}
async function deleteSelectedGroup(){
  if(!selectedGroupId)return; const snap=await db.collection('chats').doc(selectedGroupId).get(); if(!snap.exists)return; const group={id:snap.id,...snap.data()};
  if(!groupIsAdmin(group)){showToast('Hanya admin yang bisa menghapus grup.');return;}
  if(!(await bkConfirm(`Hapus grup “${group.name}”? Riwayat pesan grup juga tidak akan bisa diakses lagi.`, 'Hapus grup?')))return;
  try{await db.collection('chats').doc(selectedGroupId).delete();selectedGroupId=null;stopChatMessages();document.getElementById('group-chat-title').textContent='Pilih grup';document.getElementById('group-messages').innerHTML='<div class="chat-empty">Pilih grup untuk mulai chat.</div>';document.getElementById('group-edit-btn')?.classList.add('hidden');showToast('Grup dihapus.');await renderGroups();}catch(e){showToast('Gagal menghapus grup: '+e.message);}
}
async function leaveSelectedGroup(){
  if(!selectedGroupId || !currentUser)return;
  const snap=await db.collection('chats').doc(selectedGroupId).get();
  if(!snap.exists)return;
  const group={id:snap.id,...snap.data()};
  if(!groupMemberIds(group).includes(currentUser.id)){showToast('Anda sudah bukan anggota grup ini.');return;}
  const admins=Array.isArray(group.adminEmails)?group.adminEmails:[];
  const isAdmin=groupIsAdmin(group);
  const otherAdmins=admins.filter(email=>email!==currentUser.authEmail);
  if(isAdmin && otherAdmins.length===0){
    showToast('Anda admin terakhir. Tetapkan admin lain sebelum keluar.');
    return;
  }
  if(!(await bkConfirm(`Keluar dari grup “${group.name}”? Anda tidak akan menerima pesan grup ini lagi.`, 'Keluar dari grup?')))return;
  try{
    const memberIds=groupMemberIds(group).filter(id=>id!==currentUser.id);
    const memberEmails=(group.memberEmails||[]).filter(email=>email!==currentUser.authEmail);
    const adminEmails=isAdmin ? otherAdmins : admins;
    await db.collection('chats').doc(selectedGroupId).update({memberIds,memberEmails,adminEmails,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
    selectedGroupId=null;
    stopChatMessages();
    document.getElementById('group-chat-title').textContent='Pilih grup';
    document.getElementById('group-messages').innerHTML='<div class=\'chat-empty\'>Pilih grup untuk mulai chat.</div>';
    document.getElementById('group-edit-btn')?.classList.add('hidden');
    document.getElementById('group-leave-btn')?.classList.add('hidden');
    showToast('Anda keluar dari grup.');
    await renderGroups();
  }catch(e){showToast('Gagal keluar dari grup: '+(e?.message||e));}
}


/* ---------- UI helpers ---------- */
async function bkConfirm(message, title = 'Konfirmasi') {
  if (window.BKUI?.confirm) return window.BKUI.confirm(message, title);
  return window.confirm(message);
}
async function bkPrompt(message, value = '', confirmText = 'Simpan') {
  if (window.BKUI?.prompt) return window.BKUI.prompt(message, value, confirmText);
  const result = window.prompt(message, value);
  return result === null ? null : result;
}

/* ---------- Utils ---------- */

function showToast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

function celebrate(originEl) {
  const rect = originEl.getBoundingClientRect();
  const colors = ['var(--brass)', 'var(--dusk)', 'var(--sage)'];
  for (let i = 0; i < 14; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = (rect.left + rect.width / 2) + 'px';
    piece.style.top = rect.top + 'px';
    piece.style.background = colors[i % colors.length];
    piece.style.setProperty('--dx', (Math.random() * 150 - 75) + 'px');
    piece.style.setProperty('--rot', (Math.random() * 360) + 'deg');
    piece.style.animationDelay = (Math.random() * 0.1) + 's';
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 1000);
  }
}

function escapeHtml(s) {
  const d = document.createElement('div');
  d.textContent = s || '';
  return d.innerHTML;
}

function archMarkSvg() { return '<img class="arch-mark" src="./logo-mark.png" alt="Logo Batu Kunci">'; }

document.addEventListener('click', (e) => {
  const menu = document.getElementById('dropdown-menu');
  const btn = document.getElementById('menu-btn');
  if (menu && !menu.classList.contains('hidden') && !menu.contains(e.target) && !btn.contains(e.target)) {
    closeMenu();
  }
});

initTheme();
renderThemePicker();
teamLoadPromise = loadTeamForLogin();

document.getElementById('music-audio').addEventListener('timeupdate', function () {
  const fill = document.getElementById('music-bar-fill');
  if (fill && this.duration) fill.style.width = (this.currentTime / this.duration * 100) + '%';
});

/* Video preview controller is loaded from video-preview.js. */
