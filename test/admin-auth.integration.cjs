const assert = require('node:assert/strict');
const { test } = require('node:test');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

function login(origin, anonymous, credentials, headers) {
  return request(origin, '/admin/auth/login', { method: 'POST', ...anonymous, body: credentials, headers });
}

test('staff login validates credentials and revokes access for a disabled or expired session', async (context) => {
  const { pool, startApp } = await isolatedShop(context);
  const { origin } = await startApp();
  const { origin: replica } = await startApp();
  const { employee, password } = await seedEmployee(pool);
  const { employee: disabled } = await seedEmployee(pool, { email: 'disabled@example.com', password, active: false });
  const anonymous = await anonymousSession(origin);

  assert.equal((await login(origin, anonymous, { email: 'invalid', password })).status, 400);
  const unknown = await login(origin, anonymous, { email: 'unknown@example.com', password });
  const inactive = await login(origin, anonymous, { email: disabled.email, password });
  assert.equal(unknown.status, 401);
  assert.equal(inactive.status, 401);
  assert.deepEqual(inactive.data, unknown.data);

  const session = await login(origin, anonymous, { email: employee.email.toUpperCase(), password });
  assert.equal(session.status, 200);
  assert.deepEqual(session.data.employee, employee);
  const cookie = sessionCookie(session);
  assert.equal((await request(replica, '/admin/products', { cookie })).status, 200);

  const staleLogout = await request(replica, '/admin/auth/logout', {
    method: 'POST', cookie, csrf: anonymous.csrf,
  });
  assert.equal(staleLogout.status, 403);
  assert.equal((await request(replica, '/admin/products', { cookie: cookie + 'x' })).status, 401);

  await pool.query('UPDATE employees SET active = false WHERE id = $1', [employee.id]);
  assert.equal((await request(replica, '/admin/products', { cookie })).status, 401);
  assert.equal((await request(origin, '/admin/auth/session', { cookie })).data.employee, null);

  await pool.query('UPDATE employees SET active = true WHERE id = $1', [employee.id]);
  const fresh = await login(origin, await anonymousSession(origin), { email: employee.email, password });
  const freshCookie = sessionCookie(fresh);
  assert.equal((await request(replica, '/admin/products', { cookie: freshCookie })).status, 200);
  const expired = await pool.query(
    `UPDATE admin_sessions SET sess = jsonb_set(sess::jsonb, '{authenticatedUntil}', '1'::jsonb)::json
     WHERE sess->>'employeeId' = $1 AND expire > now() AT TIME ZONE 'UTC'`,
    [employee.id],
  );
  assert.ok(expired.rowCount > 0);
  assert.equal((await request(replica, '/admin/products', { cookie: freshCookie })).status, 401);
  assert.equal((await request(origin, '/admin/auth/session', { cookie: freshCookie })).data.employee, null);
});

test('staff login rate limit is shared across replicas and resets when the window expires', async (context) => {
  const { pool, startApp } = await isolatedShop(context, { trustProxy: 'loopback', env: { ADMIN_LOGIN_MAX_ATTEMPTS: '3', ADMIN_LOGIN_WINDOW_SECONDS: '45' } });
  const { origin } = await startApp();
  const { origin: replica } = await startApp();
  const { employee, password } = await seedEmployee(pool);
  const credentials = { email: employee.email, password };
  const address = '192.0.2.10';
  const headers = { 'X-Forwarded-For': address };
  const anonymous = await anonymousSession(origin, headers);

  const attempts = await Promise.all(Array.from({ length: 3 }, (_, index) =>
    login(index % 2 ? origin : replica, anonymous, { ...credentials, password: 'wrong password' }, headers),
  ));
  assert.deepEqual(attempts.map(({ status }) => status), Array(3).fill(401));
  const blocked = await login(replica, anonymous, credentials, headers);
  assert.equal(blocked.status, 429);
  const { rows: [limit] } = await pool.query(
    'SELECT extract(epoch FROM expires_at - clock_timestamp()) AS remaining FROM admin_login_limits WHERE address = $1',
    [address],
  );
  assert.ok(limit.remaining > 35 && limit.remaining <= 45);

  const otherHeaders = { 'X-Forwarded-For': '192.0.2.20' };
  const other = await login(replica, await anonymousSession(replica, otherHeaders), credentials, otherHeaders);
  assert.equal(other.status, 200);

  await pool.query("UPDATE admin_login_limits SET expires_at = now() - interval '1 second' WHERE address = $1", [address]);
  const accepted = await login(origin, anonymous, credentials, headers);
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.data.employee, employee);
  const { rows: [window] } = await pool.query('SELECT attempts FROM admin_login_limits WHERE address = $1', [address]);
  assert.equal(window.attempts, 1);
});
