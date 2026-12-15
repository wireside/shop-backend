const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { ReleasesService } = require('../dist/releases/releases.service.js');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

async function signedInShop(context) {
  const { pool, startApp } = await isolatedShop(context);
  const { app, origin } = await startApp();
  const { employee, password } = await seedEmployee(pool);
  const session = await request(origin, '/admin/auth/login', {
    method: 'POST',
    ...await anonymousSession(origin),
    body: { email: employee.email, password },
  });
  assert.equal(session.status, 200);
  const cookie = sessionCookie(session);
  const admin = (method, path, body) => request(origin, '/admin' + path, {
    method, body, cookie, csrf: session.data.csrfToken,
  });
  async function createProduct(slug) {
    const response = await admin('POST', '/products', {
      name: slug,
      slug,
      description: 'Test catalog item',
      priceKopecks: 10000,
      variants: [{ sku: `${slug}-30`, size: 'W30', stock: 1 }],
    });
    assert.equal(response.status, 201);
    return response.data.id;
  }
  return { app, origin, pool, admin, cookie, createProduct };
}

async function publicationState(pool, releaseId) {
  const { rows: [state] } = await pool.query(
    `SELECT r.status, r.scheduled_at, r.published_at, o.run_at, o.processed_at, c.revision
     FROM releases r
     LEFT JOIN release_publication_outbox o ON o.release_id = r.id
     CROSS JOIN catalog_revision c
     WHERE r.id = $1`,
    [releaseId],
  );
  return state;
}

test('release publication enforces authentication, CSRF, and valid products before visibility changes', async (context) => {
  const { origin, pool, admin, cookie, createProduct } = await signedInShop(context);
  const ready = await createProduct('ready-jeans');
  const incomplete = await createProduct('incomplete-jeans');
  await pool.query('DELETE FROM product_variants WHERE product_id = $1', [incomplete]);
  const draft = await admin('POST', '/releases', { title: 'Draft', productIds: [ready, incomplete] });
  assert.equal(draft.status, 201);
  const id = draft.data.id;
  const path = `/releases/${id}`;
  const scheduledAt = new Date(Date.now() + 60_000).toISOString();

  assert.equal((await request(origin, `/admin${path}/publish`, { method: 'POST' })).status, 401);
  assert.equal((await request(origin, `/admin${path}/publish`, {
    method: 'POST', cookie, csrf: '0'.repeat(43),
  })).status, 403);
  assert.equal((await admin('POST', '/releases/not-a-uuid/publish')).status, 400);
  assert.equal((await admin('POST', `/releases/${randomUUID()}/publish`)).status, 404);
  assert.equal((await admin('PUT', path, { title: 'Invalid change', productIds: [randomUUID()] })).status, 400);
  assert.equal((await admin('PUT', path + '/schedule', { scheduledAt })).status, 400);
  assert.equal((await admin('POST', path + '/publish')).status, 400);

  const preview = await admin('GET', path + '/preview');
  assert.equal(preview.data.title, 'Draft');
  assert.deepEqual(preview.data.products.map(({ id: productId }) => productId), [ready, incomplete]);
  assert.deepEqual(await publicationState(pool, id), {
    status: 'draft', scheduled_at: null, published_at: null, run_at: null, processed_at: null, revision: '0',
  });
  assert.equal((await request(origin, '/catalog/products/ready-jeans')).status, 404);
  assert.equal((await request(origin, '/catalog/products/incomplete-jeans')).status, 404);
});

test('a failed audit rolls back publication, and manual publication closes a future job exactly once', async (context) => {
  const { app, origin, pool, admin, createProduct } = await signedInShop(context);
  const first = await createProduct('wide-jeans');
  const second = await createProduct('straight-jeans');
  const draft = await admin('POST', '/releases', { title: 'Scheduled release', productIds: [first, second] });
  assert.equal(draft.status, 201);
  const id = draft.data.id;
  const path = `/releases/${id}`;
  const scheduledAt = new Date(Date.now() + 60_000);
  assert.equal((await admin('PUT', path + '/schedule', { scheduledAt: scheduledAt.toISOString() })).status, 200);
  assert.equal((await admin('PUT', path, { title: 'Edit while scheduled', productIds: [first] })).status, 409);

  const releases = app.get(ReleasesService);
  assert.equal(await releases.publishNextDue(), null);

  // The unknown actor makes the last write fail on the audit table's employee foreign key.
  await assert.rejects(
    releases.publish(id, { employeeId: randomUUID(), requestId: randomUUID() }),
    (error) => error.cause?.code === '23503',
  );
  assert.deepEqual(await publicationState(pool, id), {
    status: 'scheduled', scheduled_at: scheduledAt, published_at: null,
    run_at: scheduledAt, processed_at: null, revision: '0',
  });
  assert.deepEqual((await request(origin, '/catalog/products')).data.items, []);

  const published = await admin('POST', path + '/publish');
  assert.equal(published.status, 200);
  assert.equal(published.data.status, 'published');
  const state = await publicationState(pool, id);
  assert.equal(state.revision, '1');
  assert.equal(state.published_at.toISOString(), published.data.publishedAt);
  assert.ok(state.processed_at >= state.published_at);
  assert.ok(state.processed_at < state.run_at);
  const listing = await admin('GET', '/releases');
  assert.equal(listing.status, 200);
  assert.deepEqual(listing.data.items.map(({ id: releaseId, status, productCount }) => ({
    id: releaseId, status, productCount,
  })), [{ id, status: 'published', productCount: 2 }]);
  assert.deepEqual((await request(origin, '/catalog/products')).data.items.map(({ id: productId }) => productId), [first, second]);

  assert.equal((await admin('PUT', path + '/schedule', { scheduledAt: scheduledAt.toISOString() })).status, 409);
  assert.equal((await admin('DELETE', path + '/schedule')).status, 409);
  assert.equal((await admin('PUT', path, { title: 'Edit after publication', productIds: [first] })).status, 409);
  assert.equal((await admin('POST', path + '/publish')).data.publishedAt, published.data.publishedAt);
  await pool.query("UPDATE release_publication_outbox SET run_at = now() - interval '1 second' WHERE release_id = $1", [id]);
  assert.equal(await releases.publishNextDue(), null);
  assert.equal((await publicationState(pool, id)).revision, '1');
  const { rows: [audit] } = await pool.query(
    "SELECT count(*)::int AS count FROM admin_audit WHERE entity_id = $1 AND event = 'release.published'",
    [id],
  );
  assert.equal(audit.count, 1);
});

test('two concurrent drafts cannot claim the same product', async (context) => {
  const { pool, admin, createProduct } = await signedInShop(context);
  const productId = await createProduct('only-for-one-release');
  const results = await Promise.all(['First draft', 'Second draft'].map(title =>
    admin('POST', '/releases', { title, productIds: [productId] }),
  ));
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);

  const created = results.find(({ status }) => status === 201);
  const { rows } = await pool.query('SELECT id, title FROM releases');
  assert.deepEqual(rows, [{ id: created.data.id, title: created.data.title }]);
  const { rows: memberships } = await pool.query('SELECT release_id, product_id FROM release_products');
  assert.deepEqual(memberships, [{ release_id: created.data.id, product_id: productId }]);
});
