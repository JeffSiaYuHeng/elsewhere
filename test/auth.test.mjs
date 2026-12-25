import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthGuard } from '../server/auth.mjs';

test('disabled auth guard allows all requests', () => {
  const guard = createAuthGuard({ token: '' });
  assert.equal(guard.enabled, false);
  assert.equal(guard.isAuthorized({ headers: {} }, new URL('http://localhost/api/sessions')), true);
});

test('enabled auth guard validates Bearer, header, query, and cookie', () => {
  const guard = createAuthGuard({ token: 'super-secret-token-123' });
  assert.equal(guard.enabled, true);

  assert.equal(guard.isAuthorized({ headers: {} }, new URL('http://localhost/api/sessions')), false);
  assert.equal(guard.isAuthorized({ headers: { authorization: 'Bearer wrong' } }, new URL('http://localhost/api/sessions')), false);
  assert.equal(guard.isAuthorized({ headers: { authorization: 'Bearer super-secret-token-123' } }, new URL('http://localhost/api/sessions')), true);
  assert.equal(guard.isAuthorized({ headers: { 'x-elsewhere-token': 'super-secret-token-123' } }, new URL('http://localhost/api/sessions')), true);
  assert.equal(guard.isAuthorized({ headers: {} }, new URL('http://localhost/api/sessions?token=super-secret-token-123')), true);

  const cookieHeader = guard.buildAuthCookieHeader(true);
  const cookiePair = cookieHeader.split(';')[0];
  assert.equal(guard.isAuthorized({ headers: { cookie: cookiePair } }, new URL('http://localhost/api/sessions')), true);
});

test('exempt paths include health, auth endpoints, hook triggers, and browser run routes', () => {
  const guard = createAuthGuard({ token: 'tok' });
  assert.equal(guard.isExempt('/api/health'), true);
  assert.equal(guard.isExempt('/api/auth/status'), true);
  assert.equal(guard.isExempt('/api/auth/login'), true);
  assert.equal(guard.isExempt('/api/hooks/abc-123/trigger'), true);
  assert.equal(guard.isExempt('/api/browser/run/tok123/open'), true);
  assert.equal(guard.isExempt('/api/sessions'), false);
});
