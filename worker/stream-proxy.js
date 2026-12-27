/**
 * Batu Kunci Private Media Range Proxy
 * Deploy as a Cloudflare Worker.
 * Required Worker variables:
 *   APPS_SCRIPT_URL = deployed Apps Script Web App /exec URL
 *   UPLOAD_SECRET  = same bridge secret configured in Code.gs
 *
 * The browser's video/audio element sends standard HTTP Range requests here.
 * The Worker asks Apps Script for only the requested byte window and returns
 * a real 206 Partial Content response. The Drive file remains private.
 */
const CHUNK_LIMIT = 2 * 1024 * 1024;

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length, Content-Type',
    'Vary': 'Origin'
  };
}

function parseRange(header, size) {
  if (!header) return { start: 0, end: Math.min(size - 1, CHUNK_LIMIT - 1) };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return null;
  end = Math.min(end, size - 1, start + CHUNK_LIMIT - 1);
  return { start, end };
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '*';
    const cors = corsHeaders(origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: cors });

    const url = new URL(request.url);
    if (url.pathname !== '/stream') return new Response('Not found', { status: 404, headers: cors });
    const session = url.searchParams.get('session') || '';
    const size = Number(url.searchParams.get('size'));
    const mime = String(url.searchParams.get('mime') || 'application/octet-stream');
    if (!/^[a-f0-9]{64}$/.test(session) || !Number.isSafeInteger(size) || size <= 0 || size > 500 * 1024 * 1024) {
      return new Response('Invalid or expired media session', { status: 400, headers: cors });
    }

    const common = {
      ...cors,
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff'
    };
    if (request.method === 'HEAD') {
      return new Response(null, { status: 200, headers: { ...common, 'Content-Length': String(size) } });
    }

    const range = parseRange(request.headers.get('Range'), size);
    if (!range) {
      return new Response(null, {
        status: 416,
        headers: { ...common, 'Content-Range': `bytes */${size}`, 'Content-Length': '0' }
      });
    }

    let upstream;
    try {
      upstream = await fetch(env.APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'readStudioMediaChunk',
          secret: env.UPLOAD_SECRET,
          sessionToken: session,
          start: range.start,
          end: range.end
        })
      });
    } catch (_) {
      return new Response('Media bridge unavailable', { status: 502, headers: cors });
    }

    let result;
    try { result = await upstream.json(); }
    catch (_) { return new Response('Invalid media bridge response', { status: 502, headers: cors }); }
    if (!upstream.ok || !result || result.success !== true || !result.data) {
      const message = String(result?.error || 'Private media access denied').slice(0, 220);
      return new Response(message, { status: 403, headers: cors });
    }

    let bytes;
    try { bytes = base64ToBytes(result.data); }
    catch (_) { return new Response('Invalid media chunk encoding', { status: 502, headers: cors }); }
    const expected = range.end - range.start + 1;
    if (bytes.byteLength !== expected || Number(result.start) !== range.start || Number(result.end) !== range.end) {
      return new Response('Media chunk length mismatch', { status: 502, headers: cors });
    }

    return new Response(bytes, {
      status: 206,
      headers: {
        ...common,
        'Content-Length': String(bytes.byteLength),
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`
      }
    });
  }
};
