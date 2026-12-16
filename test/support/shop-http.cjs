const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { runner } = require('node-pg-migrate');
const { Pool } = require('pg');
const { hashPassword } = require('../../dist/admin-auth/password.js');
const { createApp } = require('../../dist/app.js');
const { postgresConfig } = require('../../dist/database/postgres-config.js');

async function request(origin, path, { method = 'GET', body, cookie, csrf, headers = {} } = {}) {
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = response.status === 204 ? null : await response.json();
  return { status: response.status, headers: response.headers, data };
}

async function isolatedShop(context, { trustProxy, openApi = false, env = {} } = {}) {
  const name = `shop_it_${randomUUID().replaceAll('-', '')}`;
  const keys = ['POSTGRES_DB', 'SESSION_SECRET', 'SESSION_SECURE', 'TRUST_PROXY', 'REDIS_HOST', ...Object.keys(env)];
  const previousEnvironment = keys.map(key => [key, process.env[key]]);
  const owner = new Pool(postgresConfig());
  const apps = [];
  let pool;
  let created = false;
  context.after(async () => {
    try {
      await Promise.all(apps.map(app => app.close()));
      await pool?.end();
      if (created) await owner.query(`DROP DATABASE ${name}`);
    } finally {
      await owner.end();
      for (const [key, value] of previousEnvironment) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  await owner.query(`CREATE DATABASE ${name}`);
  created = true;
  process.env.POSTGRES_DB = name;
  process.env.SESSION_SECRET = randomUUID() + randomUUID();
  process.env.SESSION_SECURE = 'false';
  if (trustProxy) process.env.TRUST_PROXY = trustProxy;
  else delete process.env.TRUST_PROXY;
  delete process.env.REDIS_HOST;
  Object.assign(process.env, env);

  pool = new Pool(postgresConfig());
  await runner({ databaseUrl: postgresConfig(), dir: 'migrations', migrationsTable: 'pgmigrations', direction: 'up', log: () => {} });

  async function startApp() {
    const app = await createApp(openApi);
    apps.push(app);
    await app.listen(0, '127.0.0.1');
    return { app, origin: await app.getUrl() };
  }

  return { pool, startApp };
}

async function seedEmployee(pool, {
  email = 'staff@example.com',
  password = 'test employee passphrase',
  active = true,
} = {}) {
  const { rows: [employee] } = await pool.query(
    "INSERT INTO employees (email, password_hash, active, role) VALUES ($1, $2, $3, 'admin') RETURNING id, email",
    [email, await hashPassword(password), active],
  );
  return { employee: { ...employee, role: 'admin', permissions: ['manage_products', 'manage_releases', 'manage_staff'] }, password };
}

function sessionCookie(response) {
  const header = response.headers.getSetCookie().find(cookie => cookie.startsWith('shtanishkin_admin='));
  assert.ok(header, 'expected the admin session cookie');
  return header.split(';', 1)[0];
}

async function anonymousSession(origin, headers) {
  const response = await request(origin, '/admin/auth/session', { headers });
  assert.equal(response.status, 200);
  assert.equal(response.data.employee, null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { cookie: sessionCookie(response), csrf: response.data.csrfToken };
}

module.exports = { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie };
