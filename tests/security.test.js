import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveSafeFileHeaders,
  createLoginRateLimiter,
  getClientIp,
  resolveBindHost,
  isSecureRequest,
  buildSessionCookie,
  buildClearSessionCookie
} from '../server/security.js';

describe('createLoginRateLimiter', () => {
  it('allows attempts below threshold, locks after threshold, and recovers after window expires', () => {
    let now = 1_000_000;
    const limiter = createLoginRateLimiter({
      maxAttempts: 3,
      windowMs: 60_000,
      nowFn: () => now,
      cleanupIntervalMs: 0
    });

    const ip = '203.0.113.10';
    assert.deepEqual(limiter.check(ip), { allowed: true, remaining: 3, retryAfterSec: 0 });

    const r1 = limiter.recordFailure(ip);
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 2);

    const r2 = limiter.recordFailure(ip);
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 1);

    const r3 = limiter.recordFailure(ip);
    assert.equal(r3.allowed, false);
    assert.equal(r3.remaining, 0);
    assert.equal(r3.retryAfterSec, 60);

    // Subsequent check is blocked with Retry-After
    now += 15_000;
    const blocked = limiter.check(ip);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSec, 45);

    // Different IP is unaffected
    assert.equal(limiter.check('198.51.100.7').allowed, true);

    // Window expires -> automatically allowed again and cleaned up
    now += 45_000;
    const recovered = limiter.check(ip);
    assert.equal(recovered.allowed, true);
    assert.equal(recovered.remaining, 3);
    assert.equal(limiter.size(), 0);

    limiter.destroy();
  });

  it('clears failure counter on reset after successful login', () => {
    let now = 5_000;
    const limiter = createLoginRateLimiter({
      maxAttempts: 2,
      windowMs: 30_000,
      nowFn: () => now,
      cleanupIntervalMs: 0
    });

    const ip = '10.0.0.5';
    limiter.recordFailure(ip);
    limiter.recordFailure(ip);
    assert.equal(limiter.check(ip).allowed, false);

    limiter.reset(ip);
    assert.deepEqual(limiter.check(ip), { allowed: true, remaining: 2, retryAfterSec: 0 });
    assert.equal(limiter.size(), 0);

    limiter.destroy();
  });

  it('purges expired entries via cleanup()', () => {
    let now = 10_000;
    const limiter = createLoginRateLimiter({
      maxAttempts: 5,
      windowMs: 1_000,
      nowFn: () => now,
      cleanupIntervalMs: 0
    });

    limiter.recordFailure('1.1.1.1');
    now += 500;
    limiter.recordFailure('2.2.2.2');
    assert.equal(limiter.size(), 2);

    now += 600; // 1.1.1.1 expired (1100ms), 2.2.2.2 still active (600ms)
    assert.equal(limiter.cleanup(), 1);
    assert.equal(limiter.size(), 1);

    now += 500; // 2.2.2.2 expired
    assert.equal(limiter.cleanup(), 1);
    assert.equal(limiter.size(), 0);

    limiter.destroy();
  });
});

describe('getClientIp', () => {
  it('prefers cf-connecting-ip, then first x-forwarded-for, then socket.remoteAddress', () => {
    assert.equal(
      getClientIp({
        headers: {
          'cf-connecting-ip': '198.51.100.1',
          'x-forwarded-for': '203.0.113.5, 10.0.0.1'
        },
        socket: { remoteAddress: '127.0.0.1' }
      }),
      '198.51.100.1'
    );

    assert.equal(
      getClientIp({
        headers: {
          'x-forwarded-for': ' 203.0.113.5 , 10.0.0.1 '
        },
        socket: { remoteAddress: '127.0.0.1' }
      }),
      '203.0.113.5'
    );

    assert.equal(
      getClientIp({
        headers: {},
        socket: { remoteAddress: '::1' }
      }),
      '::1'
    );
  });
});

describe('resolveBindHost', () => {
  it('defaults to 127.0.0.1 when APP_PASSWORD is empty and HOST is unset', () => {
    assert.equal(resolveBindHost({ envHost: '', appPassword: '' }), '127.0.0.1');
    assert.equal(resolveBindHost({}), '127.0.0.1');
  });

  it('defaults to 0.0.0.0 when APP_PASSWORD is set and HOST is unset', () => {
    assert.equal(resolveBindHost({ envHost: '', appPassword: 'secret-password' }), '0.0.0.0');
  });

  it('always respects explicit HOST override', () => {
    assert.equal(resolveBindHost({ envHost: '0.0.0.0', appPassword: '' }), '0.0.0.0');
    assert.equal(resolveBindHost({ envHost: '192.168.1.50', appPassword: 'pw' }), '192.168.1.50');
  });
});

describe('Session cookie helpers & HTTPS detection', () => {
  it('detects HTTPS from req.secure or x-forwarded-proto', () => {
    assert.equal(isSecureRequest({ secure: true, headers: {} }), true);
    assert.equal(isSecureRequest({ secure: false, headers: { 'x-forwarded-proto': 'https' } }), true);
    assert.equal(isSecureRequest({ secure: false, headers: { 'x-forwarded-proto': 'https, http' } }), true);
    assert.equal(isSecureRequest({ secure: false, headers: { 'x-forwarded-proto': 'http' } }), false);
    assert.equal(isSecureRequest({ secure: false, headers: {} }), false);
  });

  it('builds session cookie with Secure flag only when secure=true', () => {
    const httpCookie = buildSessionCookie('abc123', { secure: false, maxAgeSec: 3600 });
    assert.equal(httpCookie, 'ssh_ai_sid=abc123; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600');
    assert.ok(!httpCookie.includes('Secure'));

    const httpsCookie = buildSessionCookie('abc123', { secure: true, maxAgeSec: 3600 });
    assert.equal(httpsCookie, 'ssh_ai_sid=abc123; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600; Secure');
  });

  it('builds clear session cookie with Max-Age=0 and matching Secure flag', () => {
    assert.equal(
      buildClearSessionCookie({ secure: false }),
      'ssh_ai_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
    );
    assert.equal(
      buildClearSessionCookie({ secure: true }),
      'ssh_ai_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'
    );
  });
});

describe('resolveSafeFileHeaders', () => {
  it('downgrades dangerous active content (.html, .svg, .js, etc.) on inline=true to attachment + octet-stream', () => {
    const dangerousCases = [
      ['report.html', 'text/html; charset=utf-8'],
      ['page.htm', 'text/html'],
      ['doc.xhtml', 'application/xhtml+xml'],
      ['vector.svg', 'image/svg+xml'],
      ['feed.xml', 'application/xml; charset=utf-8'],
      ['script.js', 'text/javascript; charset=utf-8'],
      ['module.mjs', 'application/octet-stream'],
      ['disguised.txt', 'text/html; charset=utf-8'],
      ['disguised.png', 'image/svg+xml']
    ];

    for (const [name, mime] of dangerousCases) {
      const headers = resolveSafeFileHeaders(name, mime, true);
      assert.equal(headers['X-Content-Type-Options'], 'nosniff');
      assert.equal(headers['Content-Type'], 'application/octet-stream', `expected downgrade for ${name}`);
      assert.match(headers['Content-Disposition'], /^attachment;/, `expected attachment for ${name}`);
    }
  });

  it('preserves inline display and MIME for safe file types', () => {
    const imgHeaders = resolveSafeFileHeaders('photo.png', 'image/png', true);
    assert.equal(imgHeaders['X-Content-Type-Options'], 'nosniff');
    assert.equal(imgHeaders['Content-Type'], 'image/png');
    assert.match(imgHeaders['Content-Disposition'], /^inline; filename="photo\.png"/);

    const pdfHeaders = resolveSafeFileHeaders('指南.pdf', 'application/pdf', true);
    assert.equal(pdfHeaders['Content-Type'], 'application/pdf');
    assert.match(pdfHeaders['Content-Disposition'], /^inline; filename="__\.pdf"; filename\*=UTF-8''%E6%8C%87%E5%8D%97\.pdf$/);
  });

  it('sanitizes quotes, CR/LF, and backslashes in filename to prevent header injection', () => {
    const evilName = 'evil"\r\nSet-Cookie: pwn=1\\payload.html\r\n';
    const headers = resolveSafeFileHeaders(evilName, 'text/plain', true);

    // Must still recognize .html after stripping trailing CRLF and force attachment
    assert.equal(headers['Content-Type'], 'application/octet-stream');
    assert.match(headers['Content-Disposition'], /^attachment;/);

    // Must contain no CR, LF, backslash, or unescaped double quotes inside filename value
    const cd = headers['Content-Disposition'];
    assert.ok(!cd.includes('\r'), 'must not contain CR');
    assert.ok(!cd.includes('\n'), 'must not contain LF');
    assert.ok(!cd.includes('\\'), 'must not contain backslash');
    const match = cd.match(/filename="([^"]*)"/);
    assert.ok(match, 'filename="..." must remain well-formed');
    assert.ok(!match[1].includes('"'));
  });
});
