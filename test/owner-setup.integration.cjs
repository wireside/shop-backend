const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { configureOwner } = require('../dist/admin-auth/owner-setup.js');
const { Database } = require('../dist/database/database.module.js');
const { anonymousSession, isolatedShop, request, seedEmployee } = require('./support/shop-http.cjs');

async function withDatabase(work) {
  const database = new Database();
  try {
    return await work(database);
  } finally {
    await database.onApplicationShutdown();
  }
}

test('the CLI requires a terminal and concurrent setup creates exactly one sign-in account', async (context) => {
  const { pool, startApp } = await isolatedShop(context);
  const noTty = spawnSync(process.execPath, ['dist/admin-auth/create-super-user.js'], {
    encoding: 'utf8', input: 'owner@example.com\nunused passphrase\n', timeout: 3000,
  });
  assert.equal(noTty.status, 1);
  assert.match(noTty.stderr, /интерактивном терминале/);
  assert.equal((await pool.query('SELECT FROM employees')).rowCount, 0);

  const password = 'owner integration passphrase';
  const candidates = ['owner@example.com', 'other@example.com'];
  const results = await withDatabase(database =>
    Promise.allSettled(candidates.map(email => configureOwner(database, email, password))));
  assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /уже есть super-user/);
  const email = candidates[results.findIndex(result => result.status === 'fulfilled')];

  const { origin } = await startApp();
  const login = await request(origin, '/admin/auth/login', {
    ...await anonymousSession(origin), method: 'POST', body: { email, password },
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.employee.role, 'super_user');
  assert.equal((await pool.query("SELECT FROM admin_audit WHERE event = 'employee.owner_configured'")).rowCount, 1);
});

test('owner setup promotes a legacy administrator only after checking the current password', async (context) => {
  const { pool } = await isolatedShop(context);
  const { employee: { email, id }, password } = await seedEmployee(pool);
  const access = () => pool.query('SELECT role, session_version, password_hash FROM employees WHERE id = $1', [id])
    .then(result => result.rows[0]);
  const before = await access();

  await withDatabase(async (database) => {
    await assert.rejects(configureOwner(database, email, password), /изменилась во время настройки/);
    await assert.rejects(configureOwner(database, email, 'incorrect legacy password', id), /Текущий пароль неверен/);
    assert.deepEqual(await access(), before);
    await configureOwner(database, email, password, id);
  });
  assert.deepEqual(await access(), { ...before, role: 'super_user', session_version: 1 });
  assert.equal((await pool.query('SELECT FROM employees')).rowCount, 1);
});
