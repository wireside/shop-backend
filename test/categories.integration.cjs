const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

test('categories filter published products before pagination and do not change release membership', async (context) => {
  const { pool, startApp } = await isolatedShop(context);
  const { origin } = await startApp();
  const signIn = async ({ employee, password }) => {
    const response = await request(origin, '/admin/auth/login', {
      ...await anonymousSession(origin), method: 'POST', body: { email: employee.email, password },
    });
    assert.equal(response.status, 200);
    return { cookie: sessionCookie(response), csrf: response.data.csrfToken };
  };
  const session = await signIn(await seedEmployee(pool));
  const releaseStaff = await seedEmployee(pool, { email: 'release@example.com' });
  await pool.query("UPDATE employees SET role = 'employee', permissions = '{manage_releases}' WHERE id = $1", [releaseStaff.employee.id]);
  const releaseSession = await signIn(releaseStaff);
  const admin = (method, path, body) => request(origin, '/admin' + path, { ...session, method, body });
  const publicProducts = (query = '') => request(origin, '/catalog/products' + query);
  const publicCategories = () => request(origin, '/catalog/categories');
  const categoryBody = { name: '  Джинсы  ', slug: 'jeans' };

  assert.equal((await request(origin, '/admin/categories')).status, 401);
  assert.equal((await request(origin, '/admin/categories', releaseSession)).status, 403);
  assert.equal((await request(origin, '/admin/categories', {
    cookie: session.cookie, method: 'POST', body: categoryBody,
  })).status, 403);
  assert.equal((await admin('POST', '/categories', { name: '   ', slug: 'double--dash' })).status, 400);
  const created = await admin('POST', '/categories', categoryBody);
  assert.equal(created.status, 201);
  const jeans = created.data;
  assert.equal(jeans.name, 'Джинсы');
  assert.equal((await admin('POST', '/categories', { name: 'ДЖИНСЫ', slug: 'denim' })).status, 409);
  assert.equal((await admin('POST', '/categories', { name: 'Брюки', slug: 'jeans' })).status, 409);
  const tops = (await admin('POST', '/categories', { name: 'Футболки', slug: 'tops' })).data;
  const empty = (await admin('POST', '/categories', { name: 'Рубашки', slug: 'shirts' })).data;
  assert.equal((await admin('GET', '/categories')).data.length, 3);
  assert.deepEqual((await publicCategories()).data, []);

  const item = (slug) => ({
    slug, name: slug, description: '', priceKopecks: 890000,
    variants: [{ size: 'W30', sku: slug.toUpperCase(), stock: 1 }],
  });
  assert.equal((await admin('POST', '/products', { ...item('bad-id'), categoryId: 'bad' })).status, 400);
  assert.equal((await admin('POST', '/products', { ...item('unknown-id'), categoryId: randomUUID() })).status, 400);
  const wide = (await admin('POST', '/products', { ...item('wide'), categoryId: jeans.id })).data;
  const loose = (await admin('POST', '/products', { ...item('loose'), categoryId: jeans.id })).data;
  const tee = (await admin('POST', '/products', { ...item('tee'), categoryId: tops.id })).data;
  const old = (await admin('POST', '/products', item('uncategorized'))).data;
  assert.equal(old.categoryId, null);
  assert.equal((await admin('PATCH', `/products/${wide.id}`, { ...item('wide'), name: 'Wide' })).data.categoryId, jeans.id);
  assert.equal((await admin('PATCH', `/products/${old.id}`, { ...item('uncategorized'), categoryId: empty.id })).data.categoryId, empty.id);
  assert.equal((await admin('PATCH', `/products/${old.id}`, { ...item('uncategorized'), categoryId: null })).data.categoryId, null);

  const changePath = `/products/${tee.id}/category`;
  assert.equal((await admin('PATCH', changePath, {})).status, 400);
  assert.equal((await admin('PATCH', changePath, { categoryId: randomUUID() })).status, 400);
  assert.equal((await request(origin, '/admin' + changePath, {
    ...releaseSession, method: 'PATCH', body: { categoryId: null },
  })).status, 403);
  const release = await admin('POST', '/releases', {
    title: 'Первая партия', productIds: [tee.id, old.id, wide.id, loose.id],
  });
  assert.equal(release.status, 201);
  assert.equal((await admin('GET', '/products?forRelease=new')).data.total, 0);
  const picker = (await admin('GET', '/products?limit=2&forRelease=' + release.data.id)).data;
  assert.deepEqual([picker.total, picker.totalPages, picker.items.length], [4, 2, 2]);
  assert.equal((await admin('GET', '/products?forRelease=bad')).status, 400);
  assert.equal((await admin('GET', '/releases?limit=1')).data.total, 1);
  assert.equal((await admin('GET', '/products?search=wide')).data.total, 1);
  assert.deepEqual((await publicProducts('?category=jeans')).data.items, []);
  const deadline = new Date(Date.now() + 60_000).toISOString();
  assert.equal((await admin('PUT', `/releases/${release.data.id}/schedule`, { scheduledAt: deadline })).status, 200);
  assert.deepEqual((await publicCategories()).data, []);
  assert.deepEqual((await publicProducts('?category=jeans')).data.items, []);

  const duringPublication = Array.from({ length: 4 }, async () => {
    const { data } = await publicProducts('?category=jeans');
    assert.ok([0, 2].includes(data.items.length));
  });
  const [published] = await Promise.all([admin('POST', `/releases/${release.data.id}/publish`), ...duringPublication]);
  assert.equal(published.status, 200);
  assert.deepEqual((await publicProducts()).data.items.map(({ slug }) => slug), ['tee', 'uncategorized', 'wide', 'loose']);
  const first = (await publicProducts('?category=jeans&limit=1')).data;
  const second = (await publicProducts('?category=jeans&limit=1&page=2')).data;
  assert.deepEqual([first.page, first.limit, first.total, first.totalPages, second.page], [1, 1, 2, 2, 2]);
  assert.equal('rowCount' in first.items[0], false);
  const beyond = (await publicProducts('?category=jeans&limit=1&page=3')).data;
  assert.deepEqual(beyond, { items: [], hasMore: false, page: 3, limit: 1, total: 2, totalPages: 2 });
  assert.deepEqual([first.items[0].slug, first.hasMore, second.items[0].slug, second.hasMore], ['wide', true, 'loose', false]);
  assert.deepEqual((await publicProducts('?category=unknown')).data, { items: [], hasMore: false, total: 0, totalPages: 0, page: 1, limit: 24 });
  assert.deepEqual((await publicCategories()).data.map(({ slug }) => slug).sort(), ['jeans', 'tops']);

  const changed = await admin('PATCH', changePath, { categoryId: jeans.id });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.releaseId, release.data.id);
  assert.equal(changed.data.releaseStatus, 'published');
  assert.deepEqual((await publicCategories()).data, [jeans]);
  assert.deepEqual((await publicProducts('?category=jeans')).data.items.map(({ slug }) => slug), ['tee', 'wide', 'loose']);
  assert.equal((await publicProducts()).data.items.length, 4);
  assert.equal((await pool.query("SELECT FROM admin_audit WHERE event = 'product.category_updated'")).rowCount, 1);
});
