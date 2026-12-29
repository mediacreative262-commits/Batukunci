/* Batu Kunci Creative Studio core — isolated from the main app bundle. */
(() => {
  'use strict';

  const firebaseConfig = {
    apiKey: 'AIzaSyBoAiVpGp_QBa_FQYOQefflFwqKv8Pbry0',
    authDomain: 'mediacreativeut262b.firebaseapp.com',
    projectId: 'mediacreativeut262b',
    storageBucket: 'mediacreativeut262b.firebasestorage.app',
    messagingSenderId: '263094318099',
    appId: '1:263094318099:web:2ac146e842a16035cebbe6'
  };

  const UPLOAD_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzs7uwNHRDkNYboBhfv-rBvJa2yEenNPZivKN8YpXyfAaWkR9sjLR1iwJqsKF65tZhalg/exec';
  const UPLOAD_SECRET = 'mdc262';
  const CHUNK_BYTES = 8 * 1024 * 1024;
  const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
  const PRIVATE_MEDIA_CHUNK_BYTES = 2 * 1024 * 1024;
  const MAX_PRIVATE_PREVIEW_BYTES = 500 * 1024 * 1024;
  // Deploy worker/stream-proxy.js to Cloudflare Workers, then paste its URL here.
  const PRIVATE_MEDIA_STREAM_URL = 'https://REPLACE-WITH-BATUKUNCI-STREAM-WORKER.workers.dev/stream';
  const privateMediaCache = new Map();
  const privateStreamUrlCache = new Map();
  const GROUP_OWNER_EMAIL = 'muhammadfadlimustafidin-mdc.26.2@batukunci.app';

  const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig);
  const auth = firebase.auth(app);
  const db = firebase.firestore(app);

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = n / 1024;
    let index = 0;
    while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
    return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
  }

  function driveFolderIdFromLink(link) {
    if (!link) return '';
    const match = String(link).match(/\/folders\/([a-zA-Z0-9_-]+)/) || String(link).match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    return match ? match[1] : '';
  }

  function driveFileIdFromLink(link) {
    if (!link) return '';
    const match = String(link).match(/\/d\/([a-zA-Z0-9_-]{10,})/) || String(link).match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    return match ? match[1] : '';
  }

  function waitForAuth() {
    return new Promise(resolve => {
      const unsubscribe = auth.onAuthStateChanged(user => {
        unsubscribe();
        resolve(user || null);
      });
    });
  }

  function xhrRequest(url, method, body, headers = {}, onProgress = null) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText || '', range: xhr.getResponseHeader('Range') || '' });
      xhr.onerror = () => reject(new Error('Koneksi terputus saat mengirim potongan file.'));
      xhr.onabort = () => reject(new Error('Upload dibatalkan.'));
      if (onProgress) xhr.upload.onprogress = onProgress;
      xhr.send(body);
    });
  }

  async function postBridge(payload) {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    const response = await fetch(UPLOAD_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, idToken: payload.idToken || idToken, secret: UPLOAD_SECRET })
    });
    let result;
    try { result = await response.json(); }
    catch (_) { throw new Error(`Respons upload bridge tidak valid (HTTP ${response.status}).`); }
    if (!response.ok || !result.success) throw new Error(result.error || `Upload bridge gagal (HTTP ${response.status}).`);
    return result;
  }

  async function probeUpload(sessionUri, totalSize) {
    const response = await xhrRequest(sessionUri, 'PUT', new Blob([]), { 'Content-Range': `bytes */${totalSize}` });
    if (response.status === 200 || response.status === 201) {
      return { complete: true, offset: totalSize, data: JSON.parse(response.text || '{}') };
    }
    if (response.status !== 308) throw new Error(`Sesi upload tidak bisa diperiksa (HTTP ${response.status}).`);
    const match = response.range.match(/bytes=0-(\d+)/i);
    return { complete: false, offset: match ? Number(match[1]) + 1 : 0 };
  }

  async function recoverUpload(sessionUri, totalSize) {
    return postBridge({ action: 'recoverResumableUpload', sessionUri, totalSize });
  }

  function resolveMimeType(file) {
    const supplied = String(file?.type || '').toLowerCase();
    if (supplied && supplied !== 'application/octet-stream') return supplied;
    const name = String(file?.name || '').toLowerCase();
    const ext = name.includes('.') ? name.split('.').pop() : '';
    const byExtension = {
      mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm',
      ogv: 'video/ogg', mkv: 'video/x-matroska', mp3: 'audio/mpeg', wav: 'audio/wav',
      m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac'
    };
    return byExtension[ext] || supplied || 'application/octet-stream';
  }

  function isStudioPlayable(fileOrMime) {
    const mime = typeof fileOrMime === 'string' ? fileOrMime : resolveMimeType(fileOrMime);
    return /^(video|audio)(\/|$)/i.test(String(mime));
  }

  async function uploadFile(file, folderId, onProgress = () => {}, driveAccountKey = '') {
    if (!file || file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      throw new Error('Ukuran file harus di atas 0 dan maksimal 2 GiB.');
    }
    const init = await postBridge({
      action: 'initResumableUpload',
      fileName: file.name,
      mimeType: resolveMimeType(file),
      fileSize: file.size,
      folderId,
      studioUpload: true,
      driveAccount: driveAccountKey,
      idToken: await auth.currentUser.getIdToken()
    });
    const sessionUri = init.sessionUri;
    if (!/^https:\/\/(www\.)?googleapis\.com\/upload\/drive\/v3\/files\?/.test(sessionUri || '')) {
      throw new Error('Google Drive mengembalikan alamat sesi upload yang tidak dikenal.');
    }

    let finalData = null;
    let offset = 0;
    const probe = await probeUpload(sessionUri, file.size);
    if (probe.complete) {
      finalData = probe.data;
      offset = file.size;
    } else {
      offset = probe.offset;
      while (offset < file.size) {
        const endExclusive = Math.min(offset + CHUNK_BYTES, file.size);
        const chunk = file.slice(offset, endExclusive);
        let attempt = 0;
        let advanced = false;
        while (!advanced) {
          try {
            const response = await xhrRequest(sessionUri, 'PUT', chunk, {
              'Content-Type': resolveMimeType(file),
              'Content-Range': `bytes ${offset}-${endExclusive - 1}/${file.size}`
            }, event => {
              if (event.lengthComputable) onProgress(offset + Math.min(event.loaded, chunk.size), file.size);
            });
            if (response.status === 200 || response.status === 201) {
              finalData = JSON.parse(response.text || '{}');
              offset = file.size;
              advanced = true;
            } else if (response.status === 308) {
              const match = response.range.match(/bytes=0-(\d+)/i);
              const nextOffset = match ? Number(match[1]) + 1 : endExclusive;
              if (nextOffset <= offset) throw new Error('Google Drive belum menerima potongan file.');
              offset = nextOffset;
              advanced = true;
            } else {
              throw new Error(`Google Drive menolak potongan upload (HTTP ${response.status}).`);
            }
          } catch (error) {
            attempt++;
            if (attempt > 5) throw error;
            await new Promise(resolve => setTimeout(resolve, Math.min(1000 * (2 ** (attempt - 1)), 10000)));
            let recovered;
            try {
              recovered = await recoverUpload(sessionUri, file.size);
            } catch (recoveryError) {
              if (attempt >= 5) throw new Error(`${error.message} Status sesi juga gagal diperiksa: ${recoveryError.message}`);
              continue;
            }
            if (recovered.complete && recovered.data?.id) {
              finalData = recovered.data;
              offset = file.size;
              advanced = true;
            } else if (Number(recovered.offset) > offset) {
              offset = Number(recovered.offset);
              advanced = true;
            } else if (attempt >= 5) {
              throw new Error('Koneksi terputus dan Google Drive belum mengonfirmasi potongan terakhir. Coba ulangi dengan koneksi yang lebih stabil.');
            }
          }
        }
        onProgress(offset, file.size);
      }
    }

    if (!finalData?.id) {
      const recovered = await recoverUpload(sessionUri, file.size);
      if (recovered.complete) finalData = recovered.data;
    }
    if (!finalData?.id) throw new Error('Upload terkirim, tetapi ID file belum diterima. Pilih ulang file yang sama untuk memeriksa sesi.');

    const finalized = await postBridge({
      action: 'finalizeResumableUpload',
      fileId: finalData.id,
      folderId,
      publicAccess: false,
      studioPlayback: true,
      driveAccount: driveAccountKey,
      idToken: await auth.currentUser.getIdToken()
    });
    return {
      fileId: finalData.id,
      playbackAccess: false,
      mediaUrl: '',
      viewLink: finalized.viewLink || `https://drive.google.com/file/d/${finalData.id}/view`
    };
  }

  function base64ToBytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function createPrivateMediaSession(asset, projectId) {
    const fileId = asset?.fileId || driveFileIdFromLink(asset?.link || asset?.viewLink || '');
    const assetId = asset?.assetDocId || (asset?.assetSource === 'studio' ? asset.id : asset?.assetId);
    if (!fileId || !assetId || !projectId) {
      throw new Error('Aset ini belum memiliki referensi privat yang lengkap. Upload ulang melalui Asset Library Creative Studio.');
    }
    const user = auth.currentUser;
    if (!user) throw new Error('Sesi login Batu Kunci tidak ditemukan. Login ulang.');
    return postBridge({
      action: 'createStudioMediaSession', projectId, assetId, fileId,
      idToken: await user.getIdToken()
    });
  }

  async function getPrivateMediaStreamUrl(asset, projectId) {
    if (!PRIVATE_MEDIA_STREAM_URL || PRIVATE_MEDIA_STREAM_URL.includes('REPLACE-WITH-')) {
      throw new Error('URL Cloudflare Stream Worker belum dipasang di studio-core.js.');
    }
    const fileId = asset?.fileId || driveFileIdFromLink(asset?.link || asset?.viewLink || '');
    const assetId = asset?.assetDocId || (asset?.assetSource === 'studio' ? asset.id : asset?.assetId);
    const cacheKey = `${projectId}:${assetId}:${fileId}`;
    const cached = privateStreamUrlCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
    const session = await createPrivateMediaSession(asset, projectId);
    const size = Number(session.size) || 0;
    if (!size || size > MAX_PRIVATE_PREVIEW_BYTES) {
      throw new Error(`Ukuran media melewati batas preview privat ${formatBytes(MAX_PRIVATE_PREVIEW_BYTES)}.`);
    }
    const mime = String(session.mimeType || asset.mimeType || 'application/octet-stream');
    const url = new URL(PRIVATE_MEDIA_STREAM_URL);
    url.searchParams.set('session', session.sessionToken);
    url.searchParams.set('size', String(size));
    url.searchParams.set('mime', mime);
    const streamUrl = url.toString();
    privateStreamUrlCache.set(cacheKey, { url: streamUrl, expiresAt: Date.now() + 50 * 60 * 1000 });
    return streamUrl;
  }

  async function getPrivateMediaBlobUrl(asset, projectId) {
    const fileId = asset?.fileId || driveFileIdFromLink(asset?.link || asset?.viewLink || '');
    const assetId = asset?.assetDocId || (asset?.assetSource === 'studio' ? asset.id : asset?.assetId);
    if (!fileId || !assetId || !projectId) {
      throw new Error('Aset ini belum memiliki referensi privat yang lengkap. Upload ulang melalui Asset Library Creative Studio.');
    }
    const cacheKey = `${projectId}:${assetId}:${fileId}`;
    if (privateMediaCache.has(cacheKey)) return privateMediaCache.get(cacheKey);

    const job = (async () => {
      const session = await createPrivateMediaSession(asset, projectId);
      const size = Number(session.size) || 0;
      // Images use Blob URLs; keep a conservative limit because they are fully buffered.
      const imageLimit = 32 * 1024 * 1024;
      if (!size || size > imageLimit) {
        throw new Error(`Gambar terlalu besar untuk preview lokal (${formatBytes(imageLimit)} maksimum).`);
      }
      const chunkSize = Math.min(PRIVATE_MEDIA_CHUNK_BYTES, Number(session.chunkBytes) || PRIVATE_MEDIA_CHUNK_BYTES);
      const chunks = [];
      const totalChunks = Math.ceil(size / chunkSize);
      for (let index = 0; index < totalChunks; index++) {
        const start = index * chunkSize;
        const end = Math.min(size - 1, start + chunkSize - 1);
        const result = await postBridge({ action: 'readStudioMediaChunk', sessionToken: session.sessionToken, start, end });
        if (Number(result.start) !== start || Number(result.end) !== end || !result.data) {
          throw new Error('Respons potongan media tidak lengkap.');
        }
        chunks.push(base64ToBytes(result.data));
      }
      const blob = new Blob(chunks, { type: session.mimeType || asset.mimeType || 'application/octet-stream' });
      if (blob.size !== size) throw new Error('Ukuran media hasil rekonstruksi tidak sesuai.');
      return URL.createObjectURL(blob);
    })();

    privateMediaCache.set(cacheKey, job);
    try { return await job; }
    catch (error) { privateMediaCache.delete(cacheKey); throw error; }
  }

  function clearPrivateMediaCache() {
    privateMediaCache.forEach(value => value.then(url => URL.revokeObjectURL(url)).catch(() => {}));
    privateMediaCache.clear();
    privateStreamUrlCache.clear();
  }

  async function establishSession() {
    const user = await waitForAuth();
    if (!user || !user.email) throw new Error('Sesi login tidak ditemukan. Login melalui Batu Kunci terlebih dahulu.');
    const email = user.email.toLowerCase();
    const userId = email.split('@')[0];
    const accessRef = db.collection('accountAccess').doc(email);
    const accessSnap = await accessRef.get();
    let access = accessSnap.exists ? (accessSnap.data() || {}) : null;
    if (!access) {
      await accessRef.set({
        email, userId, active: true, role: 'member',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      access = { active: true, role: 'member' };
    }
    if (access.active !== true) throw new Error('Akun Batu Kunci sedang nonaktif. Hubungi admin workspace.');
    if (access.accountType === 'demo' || access.role === 'demo') {
      throw new Error('Akun demo hanya dapat menggunakan Meja Kerja sandbox. Creative Studio tim tidak tersedia untuk akun demo.');
    }

    const profileSnap = await db.collection('users').doc(userId).get();
    const profile = profileSnap.exists ? (profileSnap.data() || {}) : {};
    if (profile.active === false || String(profile.status || '').toLowerCase() === 'nonaktif') {
      throw new Error('Profil anggota ini nonaktif. Hubungi admin workspace.');
    }
    return {
      user,
      profile: {
        id: userId,
        name: profile.name || userId,
        photo: profile.photo || '',
        division: profile.divisi || profile.division || '',
        role: access.role || 'member',
        isOwner: email === GROUP_OWNER_EMAIL
      }
    };
  }

  window.BKStudioCore = {
    auth, db, firebase, MAX_UPLOAD_BYTES, escapeHTML, formatBytes,
    driveFolderIdFromLink, driveFileIdFromLink, resolveMimeType, uploadFile, getPrivateMediaBlobUrl, getPrivateMediaStreamUrl, clearPrivateMediaCache, establishSession
  };
})();
