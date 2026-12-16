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

  const spec = await request(origin, '/openapi.json');
  assert.equal(spec.data.components.schemas.ProductInput.properties.imageUrls.maxItems, 8);
  assert.equal(spec.data.components.schemas.ProductInput.properties.imageUrls.items.format, 'uri');
  assert.ok(spec.data.components.schemas.PublicProduct.properties.imageUrls);
});
