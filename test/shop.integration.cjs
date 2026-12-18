const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { runner } = require('node-pg-migrate');
const { Pool } = require('pg');
const { createClient } = require('redis');
const { createApp } = require('../dist/app.js');
const { hashPassword } = require('../dist/admin-auth/password.js');
const { postgresConfig } = require('../dist/database/postgres-config.js');
const { redisOptions } = require('../dist/catalog/redis-config.js');

const { request } = require('./support/shop-http.cjs');

async function startWorker(context) {
  const child = spawn(process.execPath, ['dist/worker.js'], {
    env: { ...process.env, WORKER_METRICS_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
  };
  context.after(stop);
  const deadline = Date.now() + 5000;
  while (!output.includes('worker.started') && Date.now() < deadline && child.exitCode === null) {
    await delay(25);
  }
  assert.match(output, /worker.started/);
  return { stop, hasLogged: (event) => output.includes(event) };
}

function moscowTimestamp(date) {
  return new Date(date.getTime() + 3 * 60 * 60 * 1000).toISOString().replace('Z', '+03:00');
}

test('employee session, complete publication, durable schedule and cache on PostgreSQL', async (context) => {
  const databaseName = `shop_it_${randomUUID().replaceAll('-', '')}`;
  const owner = new Pool(postgresConfig());
  await owner.query(`CREATE DATABASE ${databaseName}`);
  process.env.POSTGRES_DB = databaseName;
  process.env.SESSION_SECRET = randomUUID() + randomUUID();
  process.env.REDIS_HOST ??= '127.0.0.1';
  process.env.CATALOG_CACHE_NAMESPACE = databaseName;

  const pool = new Pool(postgresConfig());
  const apps = [];
  const redis = createClient(redisOptions());
  const workers = [];
  context.after(async () => {
    await Promise.all(workers.map(worker => worker.stop()));
    await Promise.all(apps.map(app => app.close()));
    if (redis.isOpen) redis.destroy();
    await pool.end();
    await owner.query(`DROP DATABASE ${databaseName}`);
    await owner.end();
  });
  await redis.connect();
  const migration = { databaseUrl: postgresConfig(), dir: 'migrations', migrationsTable: 'pgmigrations', direction: 'up', log: () => {} };
  assert.equal((await runner({ ...migration, count: 2 })).length, 2);

  const password = 'a long passphrase for this test';
  const email = 'staff@example.com';
  const { rows: [employee] } = await pool.query(
    'INSERT INTO employees (email, password_hash) VALUES ($1, $2) RETURNING id, email',
    [email, await hashPassword(password)],
  );
  assert.equal((await runner(migration)).length, 7);
  assert.equal((await runner(migration)).length, 0);
  async function startApp() {
    const app = await createApp(true);
    apps.push(app);
    await app.listen(0, '127.0.0.1');
    return app.getUrl();
  }

  const origin = await startApp();
  const secondOrigin = await startApp();
  const read = (path) => request(origin, path);
  assert.equal((await read('/health/ready')).status, 200);
  assert.equal((await read('/admin/products')).status, 401);
  const spec = (await read('/openapi.json')).data;
  assert.ok(spec.paths['/api/admin/releases/{id}/schedule'].put.requestBody);
  assert.ok(spec.paths['/api/admin/releases/{id}/publish'].post.parameters.some(({ name }) => name === 'X-CSRF-Token'));
  assert.ok(spec.paths['/api/catalog/products'].get.responses['200']);
  assert.ok(spec.paths['/api/catalog/products'].get.responses['503']);
  assert.ok(spec.paths['/api/admin/auth/logout'].post.responses['204']);
  assert.ok(spec.paths['/api/admin/products/{id}'].patch.responses['404']);

  const anonymous = await read('/admin/auth/session');
  const anonymousCookie = anonymous.headers.get('set-cookie').split(';')[0];
  assert.equal(anonymous.data.employee, null);
  assert.match(anonymous.headers.get('set-cookie'), /HttpOnly.*SameSite=Lax/);
  assert.match(anonymous.headers.get('set-cookie'), /Path=\/api\/admin/);
  assert.match(anonymous.headers.get('x-request-id'), /^[a-f0-9-]{36}$/);
  const body = { email, password };
  const login = (data, csrf) => request(secondOrigin, '/admin/auth/login', { method: 'POST', cookie: anonymousCookie, body: data, csrf });
  assert.equal((await login(body)).status, 403);
  assert.equal((await login({ ...body, password: 'wrong' }, anonymous.data.csrfToken)).status, 401);

  const session = await login(body, anonymous.data.csrfToken);
  assert.equal(session.status, 200);
  assert.deepEqual(session.data.employee, { ...employee, role: 'admin', permissions: ['manage_products', 'manage_releases', 'manage_staff'] });
  const cookie = session.headers.get('set-cookie').split(';')[0];
  assert.notEqual(cookie, anonymousCookie);
  assert.notEqual(session.data.csrfToken, anonymous.data.csrfToken);
  assert.equal((await request(origin, '/admin/products', { cookie: anonymousCookie })).status, 401);
  assert.equal((await request(origin, '/admin/products', { cookie })).status, 200);
  const csrf = session.data.csrfToken;
  const admin = (method, path, data) => request(origin, '/admin' + path, { method, body: data, cookie, csrf });
  const productBody = (slug) => ({
    slug,
    name: slug,
    description: 'Описание модели',
    imageUrl: null,
    priceKopecks: 890000,
    variants: [{ sku: `${slug}-30`, size: 'w30', stock: 2 }, { sku: `${slug}-32`, size: 'w32', stock: 0 }],
  });

  assert.equal((await request(origin, '/admin/products', { method: 'POST', body: productBody('wide'), cookie })).status, 403);
  assert.equal((await admin('POST', '/products', { ...productBody('bad'), variants: [] })).status, 400);
  const category = (await admin('POST', '/categories', { name: 'Джинсы', slug: 'jeans' })).data;
  const wide = (await admin('POST', '/products', { ...productBody('wide'), categoryId: category.id })).data;
  const loose = (await admin('POST', '/products', productBody('loose'))).data;
  assert.ok(wide.id && loose.id);
  assert.equal((await admin('PATCH', `/products/${loose.id}`, { ...productBody('loose'), name: 'Loose Black' })).status, 200);
  assert.equal((await admin('POST', '/products', productBody('wide'))).status, 409);

  const release = (await admin('POST', '/releases', { title: 'Выпуск 01', productIds: [] })).data;
  assert.deepEqual(release.products, []);
  assert.equal(release.productCount, 0);
  const releasePath = `/releases/${release.id}`;
  assert.equal((await admin('POST', releasePath + '/publish')).status, 400);
  assert.equal((await admin('PUT', releasePath, { title: 'Выпуск 01', productIds: [wide.id, loose.id] })).status, 200);
  assert.equal((await admin('POST', '/releases', { title: 'Другой выпуск', productIds: [wide.id] })).status, 409);
  assert.equal((await read('/admin' + releasePath + '/preview')).status, 401);
  assert.equal((await admin('GET', releasePath + '/preview')).data.products[1].name, 'Loose Black');
  assert.equal((await read('/catalog/products/wide')).status, 404);
  assert.equal((await read('/catalog/products/loose')).status, 404);
  assert.deepEqual((await read('/catalog/products')).data.items, []);
  const oldKey = `${databaseName}:catalog:v4:0:list:1`;
  assert.ok(await redis.get(oldKey));
  assert.ok(await redis.ttl(oldKey) > 0);
  assert.deepEqual((await read('/catalog/categories')).data, []);
  assert.equal(await redis.get(`${databaseName}:catalog:v4:0:categories`), '[]');

  const beforeOrAfter = async () => {
    const { data } = await read('/catalog/products');
    assert.ok([0, 2].includes(data.items.length));
  };
  const [published, repeated] = await Promise.all([
    admin('POST', releasePath + '/publish'),
    admin('POST', releasePath + '/publish'),
    ...Array.from({ length: 6 }, beforeOrAfter),
  ]);
  assert.equal(published.status, 200);
  assert.equal(published.data.publishedAt, repeated.data.publishedAt);
  assert.deepEqual((await read('/catalog/products')).data.items.map(({ slug }) => slug), ['wide', 'loose']);
  const card = await read('/catalog/products/wide');
  assert.equal(card.status, 200);
  assert.deepEqual(card.data.variants, [{ size: 'W30', available: true, stock: 2 }, { size: 'W32', available: false, stock: 0 }]);
  assert.ok(await redis.get(`${databaseName}:catalog:v4:1:product:wide`));
  assert.deepEqual((await request(secondOrigin, '/catalog/categories')).data, [category]);
  assert.ok(await redis.get(`${databaseName}:catalog:v4:1:categories`));
  assert.equal((await admin('PATCH', `/products/${wide.id}`, productBody('wide'))).status, 200);

  const stone = (await admin('POST', '/products', productBody('stone'))).data;
  const indigo = (await admin('POST', '/products', productBody('indigo'))).data;
  const scheduled = (await admin('POST', '/releases', { title: 'Выпуск 02', productIds: [stone.id, indigo.id] })).data;
  const schedulePath = `/releases/${scheduled.id}/schedule`;
  const future = new Date(Date.now() + 60_000);
  assert.equal((await admin('PUT', schedulePath, { scheduledAt: future.toISOString().slice(0, -1) })).status, 400);
  assert.equal((await admin('PUT', schedulePath, { scheduledAt: new Date(0).toISOString() })).status, 400);
  assert.equal((await admin('PUT', schedulePath, { scheduledAt: moscowTimestamp(future) })).data.scheduledAt, future.toISOString());
  assert.equal((await admin('PATCH', `/products/${stone.id}`, productBody('stone'))).status, 200);
  assert.equal((await admin('DELETE', schedulePath)).data.status, 'draft');
  assert.equal((await pool.query('SELECT FROM release_publication_outbox WHERE release_id=$1', [scheduled.id])).rowCount, 0);

  const initialWorker = await startWorker(context);
  workers.push(initialWorker);
  const due = new Date(Date.now() + 3000);
  assert.equal((await admin('PUT', schedulePath, { scheduledAt: future.toISOString() })).status, 200);
  assert.equal((await admin('PUT', schedulePath, { scheduledAt: moscowTimestamp(due) })).data.scheduledAt, due.toISOString());
  assert.equal((await read('/catalog/products/stone')).status, 404);
  await initialWorker.stop();
  await delay(Math.max(0, due.getTime() - Date.now()) + 25);
  assert.equal((await read('/catalog/products/stone')).status, 404);
  // Reject new publication audits while allowing earlier publications to remain in the fixture.
  await pool.query(`ALTER TABLE admin_audit ADD CONSTRAINT test_block_publication
    CHECK (event <> 'release.published') NOT VALID`);
  const restartedWorkers = await Promise.all([startWorker(context), startWorker(context)]);
  workers.push(...restartedWorkers);
  for (let attempt = 0; attempt < 30 && !restartedWorkers.some(worker => worker.hasLogged('release.worker.error')); attempt += 1) {
    await delay(100);
  }
  assert.ok(restartedWorkers.some(worker => worker.hasLogged('release.worker.error')));
  assert.equal((await read('/catalog/products/stone')).status, 404);
  const { rows: [pendingJob] } = await pool.query(
    'SELECT processed_at FROM release_publication_outbox WHERE release_id = $1', [scheduled.id],
  );
  assert.equal(pendingJob.processed_at, null);
  await pool.query('ALTER TABLE admin_audit DROP CONSTRAINT test_block_publication');

  let publicProducts;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    publicProducts = (await read('/catalog/products')).data.items;
    assert.ok([2, 4].includes(publicProducts.length));
    if (publicProducts.length === 4) break;
    await delay(100);
  }
  assert.deepEqual(publicProducts.map(({ slug }) => slug), ['stone', 'indigo', 'wide', 'loose']);
  await delay(1100);
  const audit = await pool.query("SELECT entity_id, details FROM admin_audit WHERE event = 'release.published' ORDER BY id");
  assert.deepEqual(audit.rows, [
    { entity_id: release.id, details: { source: 'admin' } },
    { entity_id: scheduled.id, details: { source: 'worker' } },
  ]);
  assert.equal((await pool.query('SELECT revision FROM catalog_revision')).rows[0].revision, '3');
  assert.deepEqual((await read('/catalog/categories')).data, [category]);
  assert.equal((await admin('PATCH', `/products/${wide.id}/category`, { categoryId: null })).status, 200);
  assert.deepEqual((await request(secondOrigin, '/catalog/categories')).data, []);
  assert.equal((await request(secondOrigin, '/catalog/products/wide')).status, 200);
  assert.equal((await pool.query('SELECT revision FROM catalog_revision')).rows[0].revision, '4');

  const originalRedisPort = process.env.REDIS_PORT;
  process.env.REDIS_PORT = '1';
  const fallbackOrigin = await startApp();
  if (originalRedisPort === undefined) delete process.env.REDIS_PORT;
  else process.env.REDIS_PORT = originalRedisPort;
  assert.equal((await request(fallbackOrigin, '/catalog/products')).data.items.length, 4);

  process.env.SESSION_SECURE = 'true';
  process.env.TRUST_PROXY = 'loopback';
  const secureOrigin = await startApp();
  delete process.env.SESSION_SECURE;
  delete process.env.TRUST_PROXY;
  const proxiedSession = await request(secureOrigin, '/admin/auth/session', {
    headers: { 'X-Forwarded-Proto': 'https' },
  });
  assert.match(proxiedSession.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await request(secureOrigin, '/admin/auth/session')).headers.get('set-cookie'), null);

  assert.equal((await admin('POST', '/auth/logout')).status, 204);
  assert.equal((await request(secondOrigin, '/admin/products', { cookie })).status, 401);
});
