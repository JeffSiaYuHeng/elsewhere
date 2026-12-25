import crypto from 'node:crypto';
import { tokenEquals } from './json-store.mjs';

const DEFAULT_COOKIE = 'elsewhere_auth';

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function deriveCookieValue(token) {
  return crypto.createHmac('sha256', token).update('elsewhere-session-v1').digest('hex');
}

export function createAuthGuard({ token = '', cookieName = DEFAULT_COOKIE } = {}) {
  const secret = String(token || '').trim();
  const enabled = secret.length > 0;
  const expectedCookie = enabled ? deriveCookieValue(secret) : '';

  function isExempt(pathname) {
    if (pathname === '/api/health') return true;
    if (pathname === '/api/auth/status' || pathname === '/api/auth/login' || pathname === '/api/auth/logout') return true;
    // Hooks and browser run endpoints carry their own dedicated per-hook / per-run tokens
    if (/^\/api\/hooks\/[^/]+\/trigger$/.test(pathname)) return true;
    if (pathname.startsWith('/api/browser/run/')) return true;
    return false;
  }

  function isAuthorized(req, url) {
    if (!enabled) return true;
    const authHeader = String(req.headers?.authorization || '');
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const candidate = authHeader.slice(7).trim();
      if (tokenEquals(candidate, secret)) return true;
    }
    const headerToken = req.headers?.['x-elsewhere-token'];
    if (typeof headerToken === 'string' && tokenEquals(headerToken.trim(), secret)) {
      return true;
    }
    const queryToken = url?.searchParams?.get('token');
    if (queryToken && tokenEquals(queryToken.trim(), secret)) {
      return true;
    }
    const cookies = parseCookies(req.headers?.cookie);
    if (cookies[cookieName] && tokenEquals(cookies[cookieName], expectedCookie)) {
      return true;
    }
    return false;
  }

  function verifyToken(candidate) {
    if (!enabled) return true;
    return tokenEquals(String(candidate || '').trim(), secret);
  }

  function buildAuthCookieHeader(isSecure = true) {
    const parts = [
      `${cookieName}=${encodeURIComponent(expectedCookie)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=2592000',
    ];
    if (isSecure) parts.push('Secure');
    return parts.join('; ');
  }

  function buildClearCookieHeader() {
    return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }

  return {
    enabled,
    isExempt,
    isAuthorized,
    verifyToken,
    buildAuthCookieHeader,
    buildClearCookieHeader,
  };
}
