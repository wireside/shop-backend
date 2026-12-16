const assert = require('node:assert/strict');
const { runner } = require('node-pg-migrate');
const { test } = require('node:test');
const { postgresConfig } = require('../dist/database/postgres-config.js');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

const rememberCookie = response => response.headers.getSetCookie()
  .find(cookie => cookie.startsWith('shtanishkin_admin_device='))?.split(';', 1)[0];

async function signIn(origin, account, userAgent, rememberDevice = false) {
  const response = await request(origin, '/admin/auth/login', {
    ...await anonymousSession(origin), method: 'POST', headers: { 'User-Agent': userAgent },
    body: { email: account.employee.email, password: account.password, rememberDevice },
  });
  assert.equal(response.status, 200);
  const remembered = rememberCookie(response);
  return {
    cookie: [sessionCookie(response), remembered].filter(Boolean).join('; '),
    csrf: response.data.csrfToken,
    headers: { 'User-Agent': userAgent },
    remembered,
  };
}

async function identify(origin, session) {
  return (await request(origin, '/admin/auth/devices', session)).data.find(({ current }) => current);
}

function expire(pool, session) {
  return pool.query("UPDATE admin_sessions SET expire = now() AT TIME ZONE 'UTC' - interval '1 second' WHERE sess->>'csrfToken' = $1",
    [session.csrf]);
}

async function restore(origin, device) {
  const boot = await request(origin, '/admin/auth/session', { cookie: device.remembered });
  const response = await request(origin, '/admin/auth/restore', {
    cookie: sessionCookie(boot) + '; ' + device.remembered, csrf: boot.data.csrfToken, method: 'POST',
  });
  return { boot, response };
}

test('accounts list and revoke their own ordinary and remembered devices independently', async context => {
  const { pool, startApp } = await isolatedShop(context, { openApi: true });
  const { origin } = await startApp();
  const { origin: replica } = await startApp();
  const owner = await seedEmployee(pool, { email: 'owner@example.com' });
  const other = await seedEmployee(pool, { email: 'other@example.com' });
  const current = await signIn(origin, owner, 'Mozilla/5.0 (Macintosh) Chrome/123.0.0');
  const remote = await signIn(origin, owner, 'Mozilla/5.0 (Windows NT 10.0) Firefox/123.0');
  const phone = await signIn(origin, owner, 'Mozilla/5.0 (iPhone) Safari/605.1', true);
  const outsider = await signIn(origin, other, 'Mozilla/5.0 (Linux) Chrome/123.0.0');
  const remoteId = (await identify(replica, remote)).id;
  const phoneId = (await identify(replica, phone)).id;
  const otherId = (await identify(replica, outsider)).id;
  await expire(pool, phone);

  const list = await request(replica, '/admin/auth/devices', current);
  assert.equal(list.status, 200);
  assert.equal(list.data.length, 3);
  assert.deepEqual(list.data.map(({ label }) => label).sort(), ['Chrome · macOS', 'Firefox · Windows', 'Safari · iOS']);
  assert.ok(list.data[0].current);
  assert.equal(list.data[0].label, 'Chrome · macOS');
  assert.equal(list.data.find(({ id }) => id === phoneId).remembered, true);
  assert.equal(list.data.find(({ id }) => id === remoteId).remembered, false);
  for (const device of list.data) {
    assert.ok(Number.isFinite(Date.parse(device.lastSeenAt)));
    assert.deepEqual(Object.keys(device).sort(), ['current', 'expiresAt', 'id', 'label', 'lastSeenAt', 'remembered']);
  }

  const devices = '/admin/auth/devices';
  const revoke = (session, id) => request(replica, `${devices}/${id}`, { ...session, method: 'DELETE' });
  assert.equal((await request(origin, devices)).status, 401);
  assert.equal((await revoke({ cookie: current.cookie }, remoteId)).status, 403);
  assert.equal((await revoke(current, 'invalid')).status, 400);
  assert.equal((await revoke(current, otherId)).status, 404);
  assert.equal((await revoke(outsider, phoneId)).status, 404);

  assert.equal((await revoke(current, remoteId)).status, 204);
  assert.equal((await request(origin, '/admin/products', remote)).status, 401);
  assert.equal((await request(origin, '/admin/products', current)).status, 200);
  const restored = await restore(origin, phone);
  assert.equal(restored.response.status, 200);
  const rotated = rememberCookie(restored.response);
  const restoredPhone = { cookie: sessionCookie(restored.response) + '; ' + rotated, csrf: restored.response.data.csrfToken };
  assert.equal((await identify(replica, restoredPhone)).id, phoneId);

  assert.equal((await revoke(current, phoneId)).status, 204);
  assert.equal((await revoke(current, phoneId)).status, 404);
  assert.equal((await request(origin, '/admin/products', restoredPhone)).status, 401);
  for (const remembered of [phone.remembered, rotated]) {
    const attempt = await restore(origin, { remembered });
    assert.equal(attempt.boot.data.canRestore, false);
    assert.equal(attempt.response.status, 401);
  }
  assert.equal((await request(origin, '/admin/products', outsider)).status, 200);
  assert.equal((await request(origin, devices, current)).data.length, 1);

  const currentId = (await identify(origin, current)).id;
  const self = await revoke(current, currentId);
  assert.equal(self.status, 204);
  assert.ok(self.headers.getSetCookie().some(cookie => /shtanishkin_admin=;.*Expires=Thu, 01 Jan 1970/.test(cookie)));
  assert.equal((await request(origin, devices, current)).status, 401);

  const { rows } = await pool.query("SELECT entity_id FROM admin_audit WHERE event = 'employee.device_revoked' ORDER BY id");
  assert.deepEqual(rows.map(({ entity_id }) => entity_id), [remoteId, phoneId, currentId]);
  const spec = (await request(origin, '/openapi.json')).data;
  assert.ok(spec.paths['/api/admin/auth/devices'].get.responses['200']);
  assert.ok(spec.paths['/api/admin/auth/devices/{id}'].delete.parameters.some(({ name }) => name === 'X-CSRF-Token'));
});

test('migration preserves active ordinary and remembered sessions', async context => {
  const { pool, startApp } = await isolatedShop(context);
  const { origin } = await startApp();
  const account = await seedEmployee(pool);
  const ordinary = await signIn(origin, account, 'Mozilla/5.0 (Windows NT 10.0) Firefox/123.0');
  const remembered = await signIn(origin, account, 'Mozilla/5.0 (iPhone) Safari/605.1', true);
  const expired = await signIn(origin, account, 'Mozilla/5.0 Chrome/123.0.0');
  const migration = { databaseUrl: postgresConfig(), dir: 'migrations', migrationsTable: 'pgmigrations', count: 1, log: () => {} };

  await expire(pool, expired);
  assert.equal((await runner({ ...migration, direction: 'down' })).length, 1);
  assert.equal((await runner({ ...migration, direction: 'up' })).length, 1);

  const current = await identify(origin, ordinary);
  assert.equal(current.label, 'Firefox · Windows');
  assert.equal(current.remembered, false);
  assert.equal((await request(origin, '/admin/products', expired)).status, 401);
  const rememberedDevice = await identify(origin, remembered);
  assert.equal(rememberedDevice.label, 'Safari · iOS');
  assert.equal(rememberedDevice.remembered, true);
  await expire(pool, remembered);
  assert.equal((await restore(origin, remembered)).response.status, 200);
});
