const assert = require('node:assert/strict');
const { test } = require('node:test');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

test('product galleries preserve order through drafts, previews and publication', async context => {
  const { pool, startApp } = await isolatedShop(context, { openApi: true });
  const { origin } = await startApp();
  const { employee, password } = await seedEmployee(pool);
  const guest = await anonymousSession(origin);
  const login = await request(origin, '/admin/auth/login', {
    ...guest, method: 'POST', body: { email: employee.email, password },
  });
  assert.equal(login.status, 200);
  const auth = { cookie: sessionCookie(login), csrf: login.data.csrfToken };
  const admin = (method, path, body) => request(origin, '/admin' + path, { ...auth, method, body });

  const front = 'https://cdn.example.com/denim-front.jpg';
  const back = 'https://cdn.example.com/denim-back.jpg';
  const base = {
    slug: 'gallery-jeans', name: 'Джинсы', description: '', priceKopecks: 890000,
    variants: [{ size: 'W30', sku: 'GALLERY-W30', stock: 3 }],
  };
  for (const imageUrls of [null, front, [front, front], ['http://example.com/photo.jpg'],
    ['https://user:pass@example.com/photo.jpg'], ['https://example.com/photo\u0000.jpg'],
    Array.from({ length: 9 }, (_, i) => `https://cdn.example.com/${i}.jpg`)]) {
    assert.equal((await admin('POST', '/products', { ...base, imageUrls })).status, 400, JSON.stringify(imageUrls));
  }
  const created = await admin('POST', '/products', { ...base, imageUrls: [front, back] });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.imageUrls, [front, back]);
  assert.equal(created.data.imageUrl, front);
  const { id } = created.data;
  const retained = await admin('PATCH', `/products/${id}`, { ...base, name: 'Прямые джинсы' });
  assert.deepEqual(retained.data.imageUrls, [front, back]);

  const legacy = await admin('POST', '/products', {
    ...base, slug: 'legacy-photo', imageUrl: back, variants: [{ size: 'S', sku: 'LEGACY-S', stock: 1 }],
  });
  assert.deepEqual(legacy.data.imageUrls, [back]);
  const cleared = await admin('PATCH', `/products/${legacy.data.id}`, {
    ...base, slug: 'legacy-photo', imageUrls: [], variants: [{ size: 'S', sku: 'LEGACY-S', stock: 1 }],
  });
  assert.deepEqual(cleared.data.imageUrls, []);
  assert.equal(cleared.data.imageUrl, null);

  const reordered = await admin('PATCH', `/products/${id}`, { ...base, imageUrls: [back, front] });
  assert.equal(reordered.data.imageUrl, back);
  const release = await admin('POST', '/releases', { title: 'Фото товаров', productIds: [id, legacy.data.id] });
  const releasePath = '/releases/' + release.data.id;
  const preview = await admin('GET', releasePath + '/preview');
  assert.deepEqual(preview.data.products.map(product => product.imageUrls), [[back, front], []]);
  assert.equal((await request(origin, '/catalog/products/gallery-jeans')).status, 404);

  assert.equal((await admin('POST', releasePath + '/publish')).status, 200);
  const card = await request(origin, '/catalog/products/gallery-jeans');
  assert.deepEqual(card.data.imageUrls, [back, front]);
  assert.equal(card.data.imageUrl, back);
  const catalog = await request(origin, '/catalog/products');
  assert.deepEqual(catalog.data.items.map(product => product.imageUrls), [[back, front], []]);

  const filtered = await request(origin, '/catalog/products?ids=' + id);
  assert.deepEqual(filtered.data.items.map(item => item.id), [id]);
  assert.equal((await request(origin, '/catalog/products?ids=invalid')).status, 400);
  assert.equal((await request(origin, '/catalog/products?ids=' + id + ',' + legacy.data.id)).data.items.length, 2);
  assert.equal((await request(origin, '/catalog/products')).data.items.length, 2);

  const spec = await request(origin, '/openapi.json');
  assert.equal(spec.data.components.schemas.ProductInput.properties.imageUrls.maxItems, 8);
  assert.equal(spec.data.components.schemas.ProductInput.properties.imageUrls.items.format, 'uri');
  assert.ok(spec.data.components.schemas.PublicProduct.properties.imageUrls);
});

test('inventory edits, archive, restore and deletion keep public listings and releases consistent', async context => {
  const { pool, startApp } = await isolatedShop(context, { openApi: true });
  const { origin } = await startApp();
  const { employee, password } = await seedEmployee(pool);
  const login = await request(origin, '/admin/auth/login', {
    ...await anonymousSession(origin), method: 'POST', body: { email: employee.email, password },
  });
  const auth = { cookie: sessionCookie(login), csrf: login.data.csrfToken };
  const admin = (method, path, body) => request(origin, '/admin' + path, { ...auth, method, body });
  const category = await admin('POST', '/categories', { slug: 'denim', name: 'Деним' });
  const input = {
    name: 'Джинсы', slug: 'wide', description: '', priceKopecks: 50000, categoryId: category.data.id,
    variants: [{ size: 'M', sku: 'SAMPLE-M', stock: 1 }],
  };
  const { data: product } = await admin('POST', '/products', input);
  const path = '/products/' + product.id;
  const releaseInput = { title: 'Деним', productIds: [product.id] };
  const release = await admin('POST', '/releases', releaseInput);
  const releasePath = '/releases/' + release.data.id;
  assert.equal((await admin('POST', releasePath + '/publish')).status, 200);
  const update = { ...input, version: product.version, variants: [{ ...input.variants[0], stock: 0 }] };
  const concurrent = await Promise.all([admin('PATCH', path, update), admin('PATCH', path, update)]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
  assert.deepEqual((await request(origin, '/catalog/products/wide')).data.variants, [{ size: 'M', stock: 0, available: false }]);
  assert.equal((await admin('GET', '/products?search=sample-m')).data.items.length, 1);
  assert.equal((await admin('GET', '/products?view=draft')).data.items.length, 0);
  const archive = archived => admin('PATCH', path + '/archive', { archived });
  assert.equal((await archive('true')).status, 400);
  assert.equal((await archive(true)).status, 204);
  assert.equal((await admin('GET', '/products')).data.items.length, 0);
  assert.equal((await admin('GET', '/products?view=archive')).data.items[0].id, product.id);
  assert.equal((await admin('GET', releasePath + '/preview')).data.products.length, 0);
  assert.equal((await admin('GET', '/releases')).data.items[0].productCount, 0);
  assert.equal((await admin('POST', '/releases', releaseInput)).status, 400);
  assert.equal((await request(origin, '/catalog/products/wide')).status, 404);
  assert.deepEqual((await request(origin, '/catalog/categories')).data, []);
  assert.deepEqual((await request(origin, '/catalog/products?ids=' + product.id)).data.items, []);
  assert.equal((await archive(false)).status, 204);
  assert.equal((await request(origin, '/catalog/products/wide')).status, 200);
  assert.equal((await request(origin, '/admin' + path, { cookie: auth.cookie, method: 'DELETE' })).status, 403);
  assert.equal((await admin('DELETE', path)).status, 204);
  assert.equal((await admin('GET', path)).status, 404);
  assert.equal((await request(origin, '/catalog/products/wide')).status, 404);

  const replacement = await admin('POST', '/products', input);
  const draft = await admin('POST', '/releases', { ...releaseInput, productIds: [replacement.data.id] });
  const scheduled = '/releases/' + draft.data.id;
  assert.equal((await admin('PUT', scheduled + '/schedule', { scheduledAt: new Date(Date.now() + 60000).toISOString() })).status, 200);
  assert.equal((await admin('PATCH', '/products/' + replacement.data.id + '/archive', { archived: true })).status, 204);
  assert.equal((await admin('GET', scheduled + '/preview')).data.status, 'draft');
  assert.equal((await pool.query('SELECT FROM release_publication_outbox')).rowCount, 0);
  const { paths, components } = (await request(origin, '/openapi.json')).data;
  for (const name of ['PublicProductPage', 'AdminProductPage', 'ReleasePage', 'StaffPage', 'InvitationPage']) {
    for (const key of ['items', 'page', 'limit', 'total', 'totalPages', 'hasMore']) {
      assert.ok(components.schemas[name].required.includes(key), name + '.' + key);
    }
  }
  for (const operation of [paths['/api/admin/products/{id}/archive'].patch, paths['/api/admin/products/{id}'].delete,
    paths['/api/admin/staff/{id}'].delete]) {
    assert.ok(operation.responses['204']);
    assert.ok(operation.parameters.some(param => param.name === 'X-CSRF-Token'));
  }
});
