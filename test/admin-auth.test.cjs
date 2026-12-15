const assert = require('node:assert/strict');
const { test } = require('node:test');
const { CsrfGuard } = require('../dist/admin-auth/admin.guards.js');
const { hashPassword, verifyPassword } = require('../dist/admin-auth/password.js');

test('password hashes are salted and verify only the matching password', async () => {
  const password = 'пароль with spaces';
  const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)]);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(password + '!', first), false);
});

test('password verification rejects absent, truncated and unsupported hashes', async () => {
  const password = 'a test password';
  const hash = await hashPassword(password);
  for (const storedHash of [undefined, hash.slice(0, -4), hash.replace('scrypt-v1:', 'scrypt-v0:')]) {
    assert.equal(await verifyPassword(password, storedHash), false);
  }
});

test('CSRF guard permits reads and accepts only the session token for a write', () => {
  const guard = new CsrfGuard();
  const token = 'A'.repeat(43);
  function canActivate(method, supplied, expected) {
    const request = {
      method,
      session: { csrfToken: expected },
      get(name) {
        assert.equal(name, 'x-csrf-token');
        return supplied;
      },
    };
    return guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) });
  }

  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    assert.equal(canActivate(method), true);
  }

  assert.equal(canActivate('POST', token, token), true);
  const forbidden = (error) => error.getStatus?.() === 403;
  assert.throws(() => canActivate('POST', token), forbidden);
  assert.throws(() => canActivate('POST', 'short', token), forbidden);
  assert.throws(() => canActivate('POST', 'B'.repeat(43), token), forbidden);
});
