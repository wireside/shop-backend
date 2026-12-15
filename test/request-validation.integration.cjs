const assert = require('node:assert/strict');
const { test } = require('node:test');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

test('rejects invalid admin DTOs before writes and accepts normalized valid input', async (context) => {
  const { pool, startApp } = await isolatedShop(context);
  const { origin } = await startApp();
  const { employee, password } = await seedEmployee(pool, { password: '  test employee passphrase  ' });
  const anonymous = await anonymousSession(origin);
  const login = (body) => request(origin, '/admin/auth/login', { method: 'POST', ...anonymous, body });

  for (const body of [
    [],
    { email: employee.email, password: 1234 },
    { email: employee.email, password: '' },
    { email: employee.email, password: 'x'.repeat(257) },
    { email: employee.email, password, role: 'owner' },
  ]) {
    const response = await login(body);
    assert.equal(response.status, 400);
    assert.ok(Array.isArray(response.data.message));
  }
  assert.equal((await pool.query('SELECT FROM admin_login_limits')).rowCount, 0);
  const invalidLogin = await login({ email: 'not-an-email', password: '' });
  assert.deepEqual(invalidLogin.data.message, ['Введите корректный адрес электронной почты.', 'Введите пароль.']);

  const connected = await login({ email: ` ${employee.email.toUpperCase()} `, password });
  assert.equal(connected.status, 200);
  assert.deepEqual(connected.data.employee, employee);
  const admin = (method, path, body) => request(origin, '/admin' + path, {
    method, body, cookie: sessionCookie(connected), csrf: connected.data.csrfToken,
  });

  const variant = { sku: '  WIDE-30 ', size: ' w30 ', stock: 1 };
  const product = {
    slug: 'wide-jeans', name: ' Wide jeans ', description: ' Denim\nStraight leg ',
    imageUrl: null, priceKopecks: 890000, variants: [variant],
  };
  for (const [label, body] of [
    ['unknown product property', { ...product, published: true }],
    ['string price', { ...product, priceKopecks: '890000' }],
    ['price above maximum', { ...product, priceKopecks: 100_000_001 }],
    ['blank name', { ...product, name: '   ' }],
    ['null character in name', { ...product, name: 'Wide\u0000 jeans' }],
    ['null character in description', { ...product, description: 'Denim\u0000' }],
    ['insecure photo URL', { ...product, imageUrl: 'http://example.com/jeans.jpg' }],
    ['photo URL credentials', { ...product, imageUrl: 'https://user:pass@example.com/jeans.jpg' }],
    ['null character in photo URL', { ...product, imageUrl: 'https://example.com/photo\u0000.jpg' }],
    ['unknown variant property', { ...product, variants: [{ ...variant, extra: true }] }],
    ['variants nested array', { ...product, variants: [[variant]] }],
    ['variants empty nested array', { ...product, variants: [[]] }],
    ['null variant', { ...product, variants: [null] }],
    ['null character in size', { ...product, variants: [{ ...variant, size: 'w\u000030' }] }],
    ['fractional stock', { ...product, variants: [{ ...variant, stock: 0.5 }] }],
    ['stock above maximum', { ...product, variants: [{ ...variant, stock: 1_000_001 }] }],
  ]) {
    const response = await admin('POST', '/products', body);
    assert.equal(response.status, 400, label);
    assert.ok(Array.isArray(response.data.message), label);
  }
  assert.equal((await pool.query('SELECT FROM products')).rowCount, 0);
  const invalidVariant = await admin('POST', '/products', {
    ...product, variants: [variant, { sku: 'WIDE-32', size: 'W32', stock: 0.5 }],
  });
  assert.deepEqual(invalidVariant.data.message, ['Вариант 2. Укажите остаток целым числом.']);
  const invalidId = await admin('PATCH', '/products/bad-id', product);
  assert.equal(invalidId.status, 400);
  assert.equal(invalidId.data.message, 'Некорректный идентификатор записи.');

  const created = await admin('POST', '/products', product);
  assert.equal(created.status, 201);
  assert.equal(created.data.name, 'Wide jeans');
  assert.equal(created.data.description, 'Denim\nStraight leg');
  assert.equal(created.data.imageUrl, null);
  assert.deepEqual(created.data.variants, [{ sku: 'WIDE-30', size: 'W30', stock: 1 }]);
  assert.equal((await admin('GET', '/products?page=1&limit=1')).status, 200);
  assert.equal((await admin('GET', '/products?limit=1e1')).status, 400);
  assert.equal((await admin('PATCH', '/products/' + created.data.id, { ...product, variants: [[]] })).status, 400);
  assert.equal((await pool.query('SELECT FROM product_variants')).rowCount, 1);

  const productIds = [created.data.id];
  for (const body of [
    { title: 'Drop\u0000 01', productIds },
    { title: 'Drop 01', productIds: [created.data.id, created.data.id.toUpperCase()] },
    { title: 'Drop 01', productIds: [[created.data.id]] },
  ]) {
    assert.equal((await admin('POST', '/releases', body)).status, 400);
  }
  assert.equal((await pool.query('SELECT FROM releases')).rowCount, 0);
  const release = await admin('POST', '/releases', { title: ' Drop 01 ', productIds });
  assert.equal(release.status, 201);
  assert.equal(release.data.title, 'Drop 01');

  const path = `/releases/${release.data.id}/schedule`;
  for (const scheduledAt of ['2030-02-30T12:00:00+03:00', '2030-01-01T12:00:00', '2030-01-01T24:00:00Z', 1337]) {
    assert.equal((await admin('PUT', path, { scheduledAt })).status, 400, String(scheduledAt));
  }
  assert.equal((await pool.query('SELECT FROM release_publication_outbox')).rowCount, 0);
});
