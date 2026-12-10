import path from 'node:path';

const DANGEROUS_INLINE_EXTS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.xml',
  '.js',
  '.mjs'
]);

const DANGEROUS_INLINE_MIMES = new Set([
  'text/html',
  'image/svg+xml',
  'application/xhtml+xml',
  'text/javascript',
  'application/javascript',
  'text/xml',
  'application/xml'
]);

function normalizeBaseMime(mime) {
  return String(mime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function sanitizeHeaderFilename(rawName) {
  const cleaned = String(rawName || 'file')
    .replace(/[\r\n\x00-\x1f\x7f"\\\/]/g, '_')
    .trim();
  return cleaned || 'file';
}

function encodeRfc5987(str) {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Resolve safe response headers for file preview/download to prevent same-origin XSS
 * and Content-Disposition header injection.
 */
export function resolveSafeFileHeaders(filename, mime, inline = false) {
  const rawName = String(filename || 'file');
  const nameForExt = rawName.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim();
  const ext = path.extname(nameForExt).toLowerCase();
  const baseMime = normalizeBaseMime(mime);
  const isDangerous = DANGEROUS_INLINE_EXTS.has(ext) || DANGEROUS_INLINE_MIMES.has(baseMime);

  const safeName = sanitizeHeaderFilename(rawName);
  const asciiFallback = safeName
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\;]/g, '_')
    .trim() || 'file';
  const encodedUtf8 = encodeRfc5987(safeName);

  const wantsInline = Boolean(inline);
  const forceDownload = wantsInline && isDangerous;
  const disposition = wantsInline && !forceDownload ? 'inline' : 'attachment';
  const contentType = forceDownload
    ? 'application/octet-stream'
    : (String(mime || '').trim() || 'application/octet-stream');

  return {
    'Content-Type': contentType,
    'Content-Disposition': `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`,
    'X-Content-Type-Options': 'nosniff'
  };
}

/**
 * Resolve the bind host:
 * - Honor explicit envHost if provided.
 * - Otherwise bind 0.0.0.0 when APP_PASSWORD is set.
 * - Otherwise default to 127.0.0.1 for local-only safety.
 */
export function resolveBindHost({ envHost, appPassword } = {}) {
  const explicit = String(envHost ?? '').trim();
  if (explicit) return explicit;
  const hasPassword = Boolean(String(appPassword ?? '').trim());
  return hasPassword ? '0.0.0.0' : '127.0.0.1';
}

/**
 * Extract client IP supporting Cloudflare Tunnel and reverse proxies.
 */
export function getClientIp(req) {
  const headers = req?.headers || {};
  const cfIp = headers['cf-connecting-ip'];
  const cfVal = Array.isArray(cfIp) ? cfIp[0] : cfIp;
  if (cfVal && String(cfVal).trim()) {
    return String(cfVal).trim();
  }

  const xff = headers['x-forwarded-for'];
  const xffVal = Array.isArray(xff) ? xff[0] : xff;
  if (xffVal && String(xffVal).trim()) {
    const first = String(xffVal).split(',')[0].trim();
    if (first) return first;
  }

  const remote = req?.socket?.remoteAddress || req?.ip || '';
  return String(remote).trim() || 'unknown';
}

/**
 * Detect whether a request arrived over HTTPS (directly or behind a TLS-terminating proxy).
 */
export function isSecureRequest(req) {
  if (req?.secure === true) return true;
  const xfp = req?.headers?.['x-forwarded-proto'];
  const raw = Array.isArray(xfp) ? xfp[0] : xfp;
  if (!raw) return false;
  const firstProto = String(raw).split(',')[0].trim().toLowerCase();
  return firstProto === 'https';
}

/**
 * Build hardened session Set-Cookie header value.
 */
export function buildSessionCookie(sid, { secure = false, maxAgeSec = 60 * 60 * 24 * 30 } = {}) {
  const maxAge = Math.max(0, Math.floor(Number(maxAgeSec) || 0));
  const parts = [
    `ssh_ai_sid=${encodeURIComponent(String(sid || ''))}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Build Set-Cookie header value that clears the session cookie.
 */
export function buildClearSessionCookie({ secure = false } = {}) {
  const parts = [
    'ssh_ai_sid=',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/**
 * In-memory per-IP login failure rate limiter with periodic expired-entry cleanup.
 */
export function createLoginRateLimiter({
  maxAttempts = 10,
  windowMs = 15 * 60 * 1000,
  nowFn = () => Date.now(),
  cleanupIntervalMs = Math.min(windowMs, 5 * 60 * 1000)
} = {}) {
  const attempts = new Map(); // ip -> { count, resetAt }

  function normalizeKey(ip) {
    return String(ip || 'unknown').trim() || 'unknown';
  }

  function cleanup() {
    const now = nowFn();
    let removed = 0;
    for (const [key, entry] of attempts.entries()) {
      if (entry.resetAt <= now) {
        attempts.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  function check(ip) {
    const key = normalizeKey(ip);
    const now = nowFn();
    const entry = attempts.get(key);
    if (!entry || entry.resetAt <= now) {
      if (entry) attempts.delete(key);
      return { allowed: true, remaining: maxAttempts, retryAfterSec: 0 };
    }
    if (entry.count >= maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - entry.count),
      retryAfterSec: 0
    };
  }

  function recordFailure(ip) {
    const key = normalizeKey(ip);
    const now = nowFn();
    let entry = attempts.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      attempts.set(key, entry);
    }
    entry.count += 1;
    if (entry.count >= maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      return { allowed: false, count: entry.count, remaining: 0, retryAfterSec };
    }
    return {
      allowed: true,
      count: entry.count,
      remaining: Math.max(0, maxAttempts - entry.count),
      retryAfterSec: 0
    };
  }

  function reset(ip) {
    attempts.delete(normalizeKey(ip));
  }

  let timer = null;
  if (cleanupIntervalMs > 0) {
    timer = setInterval(cleanup, cleanupIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function destroy() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    attempts.clear();
  }

  return {
    check,
    recordFailure,
    reset,
    cleanup,
    size: () => attempts.size,
    destroy
  };
}
