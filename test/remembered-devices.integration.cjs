const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

const deviceName = 'shtanishkin_admin_device';
const sessionHeaders = response => response.headers.getSetCookie().find(value => value.startsWith('shtanishkin_admin='));
const deviceHeader = response => response.headers.getSetCookie().find(value => value.startsWith(deviceName + '='));
const deviceCookie = response => deviceHeader(response)?.split(';', 1)[0];
const hash = cookie => createHash('sha256').update(cookie.slice(deviceName.length + 1)).digest('hex');
const expireSession = (pool, session) => pool.query(
  "UPDATE admin_sessions SET expire = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE sess->>'csrfToken' = $1",
  [session.csrf],
);

async function signIn(origin, account, rememberDevice = false) {
  const response = await request(origin, '/admin/auth/login', {
    ...await anonymousSession(origin), method: 'POST',
    body: { email: account.employee.email, password: account.password, rememberDevice },
  });
  assert.equal(response.status, 200);
  return {
    cookie: sessionCookie(response), csrf: response.data.csrfToken,
    device: deviceCookie(response), response,
  };
}

async function getChallenge(origin, device) {
  const response = await request(origin, '/admin/auth/session', { cookie: device });
  assert.equal(response.status, 200);
  assert.equal(response.data.employee, null);
  return { cookie: [sessionCookie(response), device].filter(Boolean).join('; '), csrf: response.data.csrfToken, canRestore: response.data.canRestore };
}

function restore(origin, challenge) {
  return request(origin, '/admin/auth/restore', { ...challenge, method: 'POST' });
}

test('session checks and protected requests renew the cookie, PostgreSQL session and ordinary device', async context => {
  const sessionSeconds = 45;
  const { pool, startApp } = await isolatedShop(context, { env: { ADMIN_SESSION_SECONDS: String(sessionSeconds) } });
  const { origin } = await startApp();
  const { origin: replica } = await startApp();
  const account = await seedEmployee(pool);
  const session = await signIn(origin, account);
  assert.equal(session.device, undefined);

  const state = async () => (await pool.query(
    `SELECT s.sess->>'authenticatedUntil' AS legacy_deadline,
       s.expire AT TIME ZONE 'UTC' AS session_expires, d.expires_at AS device_expires
     FROM admin_sessions s JOIN admin_devices d ON d.id::text = s.sess->>'deviceId'
     WHERE s.sess->>'csrfToken' = $1`,
    [session.csrf],
  )).rows[0];

  async function assertRenewed(response, requestTime) {
    assert.equal(response.status, 200);
    assert.equal(sessionCookie(response), session.cookie);
    const cookieExpires = Date.parse(sessionHeaders(response).match(/Expires=([^;]+)/)[1]);
    const { session_expires, device_expires, legacy_deadline } = await state();
    assert.equal(legacy_deadline, null);
    for (const deadline of [cookieExpires, session_expires.getTime(), device_expires.getTime()]) {
      assert.ok(Math.abs(deadline - requestTime - sessionSeconds * 1000) < 2500, `Unexpected expiry: ${deadline}`);
    }
  }

  async function shortenExpiry() {
    await pool.query(`WITH session AS (
      UPDATE admin_sessions SET expire = (now() AT TIME ZONE 'UTC') + interval '12 seconds'
      WHERE sess->>'csrfToken' = $1 RETURNING sess
    )
    UPDATE admin_devices SET expires_at = now() + interval '12 seconds'
    FROM session WHERE admin_devices.id::text = session.sess->>'deviceId'`, [session.csrf]);
  }

  await assertRenewed(session.response, Date.now());

  await shortenExpiry();
  const checkedAt = Date.now();
  const checked = await request(replica, '/admin/auth/session', session);
  assert.equal(checked.data.employee.id, account.employee.id);
  assert.equal(checked.data.csrfToken, session.csrf);
  await assertRenewed(checked, checkedAt);

  await shortenExpiry();
  const protectedRequestAt = Date.now();
  await assertRenewed(await request(origin, '/admin/products', session), protectedRequestAt);

  await expireSession(pool, session);
  const expired = await request(origin, '/admin/auth/session', session);
  assert.equal(expired.data.employee, null);
  assert.equal(expired.data.canRestore, false);
});

test('the first authorized request upgrades a still-valid legacy session to rolling expiry', async context => {
  const { pool, startApp } = await isolatedShop(context, { env: { ADMIN_SESSION_SECONDS: '60' } });
  const { origin } = await startApp();
  const account = await seedEmployee(pool);
  const session = await signIn(origin, account);
  const legacyDeadline = Date.now() + 15_000;
  await pool.query(
    `UPDATE admin_sessions
     SET sess = jsonb_set(sess::jsonb, '{authenticatedUntil}', to_jsonb($1::bigint))::json,
         expire = to_timestamp($1::double precision / 1000) AT TIME ZONE 'UTC'
     WHERE sess->>'csrfToken' = $2`,
    [legacyDeadline, session.csrf],
  );

  const response = await request(origin, '/admin/products', session);
  assert.equal(response.status, 200);
  assert.equal(sessionCookie(response), session.cookie);
  const expires = Date.parse(sessionHeaders(response).match(/Expires=([^;]+)/)[1]);
  assert.ok(expires > legacyDeadline + 30_000, 'browser cookie must advance past the old deadline');
  const { rows: [stored] } = await pool.query(
    `SELECT sess->>'authenticatedUntil' AS legacy_deadline, expire AT TIME ZONE 'UTC' AS expires
     FROM admin_sessions WHERE sess->>'csrfToken' = $1`,
    [session.csrf],
  );
  assert.equal(stored.legacy_deadline, null);
  assert.ok(stored.expires.getTime() > legacyDeadline + 30_000);
});

test('remembered devices restore across replicas with a single-use key and a configurable rolling lifetime', async context => {
  const rememberSeconds = 7200;
  const { pool, startApp } = await isolatedShop(context, {
    openApi: true, env: { ADMIN_REMEMBER_DEVICE_SECONDS: String(rememberSeconds) },
  });
  const { origin } = await startApp();
  const { origin: replica } = await startApp();
  const account = await seedEmployee(pool);
  const signedInAt = Date.now();
  const first = await signIn(origin, account, true);
  const second = await signIn(replica, account, true);
  assert.match(deviceHeader(first.response), /Path=\/api\/admin.*HttpOnly.*SameSite=Lax/);
  assert.notEqual(first.device, second.device);
  const savedDevice = async cookie => (await pool.query(
    'SELECT id, token_hash, expires_at FROM admin_devices WHERE token_hash = $1',
    [hash(cookie)],
  )).rows[0];
  const saved = await savedDevice(first.device);
  assert.ok(Math.abs(saved.expires_at.getTime() - signedInAt - rememberSeconds * 1000) < 5000);
  const expires = deviceHeader(first.response).match(/Expires=([^;]+)/)?.[1];
  assert.ok(Math.abs(Date.parse(expires) - saved.expires_at.getTime()) < 1000);
  assert.ok(saved.token_hash !== first.device.split('=')[1]);

  await expireSession(pool, first);
  await pool.query("UPDATE admin_devices SET expires_at = now() + interval '1 minute' WHERE id = $1", [saved.id]);
  const beforeRestore = await savedDevice(first.device);
  const [a, b] = await Promise.all([getChallenge(origin, first.device), getChallenge(replica, first.device)]);
  assert.equal(a.canRestore, true);
  assert.equal(b.canRestore, true);
  assert.deepEqual((await savedDevice(first.device)).expires_at, beforeRestore.expires_at);
  assert.equal((await restore(origin, { cookie: a.cookie })).status, 403);
  const attempts = await Promise.all([restore(origin, a), restore(replica, b)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 401]);
  const success = attempts.find(result => result.status === 200);
  const failed = attempts.find(result => result.status === 401);
  assert.equal(deviceHeader(failed), undefined);
  assert.equal(success.data.employee.id, account.employee.id);
  assert.notEqual(deviceCookie(success), first.device);
  assert.notEqual(success.data.csrfToken, first.csrf);
  const rotated = await savedDevice(deviceCookie(success));
  assert.equal(rotated.id, saved.id);
  assert.ok(Math.abs(rotated.expires_at.getTime() - Date.now() - rememberSeconds * 1000) < 5000);

  const old = await getChallenge(origin, first.device);
  assert.equal(old.canRestore, false);
  assert.equal((await restore(origin, old)).status, 401);
  const active = { cookie: sessionCookie(success), csrf: success.data.csrfToken };
  await pool.query("UPDATE admin_devices SET expires_at = now() + interval '1 minute' WHERE id = $1", [rotated.id]);
  const checked = await request(origin, '/admin/products', {
    ...active, cookie: active.cookie + '; ' + deviceCookie(success),
  });
  assert.equal(checked.status, 200);
  assert.equal(deviceCookie(checked), deviceCookie(success));
  assert.equal(sessionCookie(checked), active.cookie);
  const renewed = await savedDevice(deviceCookie(success));
  const renewedCookieExpires = Date.parse(deviceHeader(checked).match(/Expires=([^;]+)/)[1]);
  assert.ok(Math.abs(renewed.expires_at.getTime() - Date.now() - rememberSeconds * 1000) < 5000);
  assert.ok(Math.abs(renewedCookieExpires - renewed.expires_at.getTime()) < 1000);
  assert.equal((await request(replica, '/admin/products', second)).status, 200);

  // A logout sent with the immediately replaced token still revokes the device.
  assert.equal((await request(origin, '/admin/auth/logout', { ...old, method: 'POST' })).status, 204);
  assert.equal((await request(origin, '/admin/products', active)).status, 401);
  assert.equal((await getChallenge(origin, deviceCookie(success))).canRestore, false);
  assert.equal((await request(replica, '/admin/products', second)).status, 200);

  await pool.query("UPDATE admin_devices SET expires_at = now() - interval '1 second' WHERE id = $1",
    [(await savedDevice(second.device)).id]);
  assert.equal((await getChallenge(origin, second.device)).canRestore, false);
  assert.equal((await restore(origin, await getChallenge(origin, second.device))).status, 401);
  assert.equal((await request(replica, '/admin/products', second)).status, 401);

  const spec = (await request(origin, '/openapi.json')).data;
  const endpoint = spec.paths['/api/admin/auth/restore'].post;
  assert.ok(endpoint.security[0][deviceName]);
  assert.ok(endpoint.parameters.some(({ name }) => name === 'X-CSRF-Token'));
  assert.equal(spec.components.schemas.LoginBody.properties.rememberDevice.type, 'boolean');
});

test('staff can preserve sessions when changing rights, while logout and disabling revoke access', async context => {
  const { pool, startApp } = await isolatedShop(context);
  const { origin } = await startApp();
  const owner = await seedEmployee(pool, { email: 'owner@example.com' });
  await pool.query("UPDATE employees SET role = 'super_user' WHERE id = $1", [owner.employee.id]);
  const ownerSession = await signIn(origin, owner);
  const staff = await seedEmployee(pool, { email: 'staff@example.com' });
  const first = await signIn(origin, staff, true);
  const second = await signIn(origin, staff, true);
  const ordinary = await signIn(origin, staff);

  const badFlag = await request(origin, '/admin/auth/login', {
    ...await anonymousSession(origin), method: 'POST',
    body: { email: staff.employee.email, password: staff.password, rememberDevice: 'true' },
  });
  assert.equal(badFlag.status, 400);

  const logout = await request(origin, '/admin/auth/logout', {
    cookie: first.cookie + '; ' + first.device, csrf: first.csrf, method: 'POST',
  });
  assert.equal(logout.status, 204);
  assert.match(deviceHeader(logout), /Expires=Thu, 01 Jan 1970/);
  assert.equal((await getChallenge(origin, first.device)).canRestore, false);
  assert.equal((await getChallenge(origin, second.device)).canRestore, true);
  assert.equal((await request(origin, '/admin/products', second)).status, 200);

  const third = await signIn(origin, staff, true);
  const updateStaff = (body) => request(origin, `/admin/staff/${staff.employee.id}`, {
    ...ownerSession, method: 'PATCH', body,
  });
  const permissions = ['manage_products', 'manage_releases'];
  assert.equal((await updateStaff({ role: 'employee', active: true, permissions, revokeSessions: 'false' })).status, 400);
  const retained = await updateStaff({ role: 'employee', active: true, permissions, revokeSessions: false });
  assert.equal(retained.status, 200);
  for (const session of [second, third, ordinary]) {
    assert.equal((await request(origin, '/admin/releases', session)).status, 200);
    assert.equal((await request(origin, '/admin/staff', session)).status, 403);
  }
  assert.equal((await getChallenge(origin, second.device)).canRestore, true);
  const changed = await request(origin, `/admin/staff/${staff.employee.id}`, {
    ...ownerSession, method: 'PATCH', body: { role: 'employee', permissions: ['manage_releases'], active: true },
  });
  assert.equal(changed.status, 200);
  for (const device of [second, third, ordinary]) {
    assert.equal((await request(origin, '/admin/products', device)).status, 401);
    assert.equal((await getChallenge(origin, device.device)).canRestore, false);
  }
  assert.equal((await pool.query('SELECT FROM admin_devices WHERE employee_id = $1', [staff.employee.id])).rowCount, 0);
  const signedInAgain = await signIn(origin, staff, true);
  assert.equal((await request(origin, '/admin/releases', signedInAgain)).status, 200);
  assert.equal((await request(origin, '/admin/categories', signedInAgain)).status, 403);

  for (const active of [false, true]) {
    assert.equal((await updateStaff({
      role: 'employee', permissions: ['manage_releases'], active, revokeSessions: false,
    })).status, 200);
    assert.equal((await request(origin, '/admin/releases', signedInAgain)).status, 401);
    assert.equal((await getChallenge(origin, signedInAgain.device)).canRestore, false);
  }
  const { rows } = await pool.query(
    "SELECT details->'sessionsRevoked' AS revoked FROM admin_audit WHERE event = 'employee.access_updated' ORDER BY id",
  );
  assert.deepEqual(rows.map(({ revoked }) => revoked), [false, true, true, true]);
});
