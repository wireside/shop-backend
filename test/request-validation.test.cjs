const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApp } = require('../dist/app.js');
const { request } = require('./support/shop-http.cjs');

test('rejects malformed queries, product slugs and JSON before handling the request', async (context) => {
  const app = await createApp(false);
  context.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();

  for (const query of [
    'page=0', 'page=10001', 'page=1e2', 'page=0x10', 'page=%202',
    'page=1&page=2', 'page=', 'limit=101', 'limit=1.5', 'sort=price',
    'category=', 'category=JEANS', 'category=jeans&category=tops', 'category=' + 'a'.repeat(101),
  ]) {
    const response = await request(origin, '/catalog/products?' + query);
    assert.equal(response.status, 400, query);
    assert.ok(Array.isArray(response.data.message), query);
  }
  const page = await request(origin, '/catalog/products?page=1e2');
  assert.deepEqual(page.data.message, ['Укажите номер страницы десятичным целым числом.']);
  const limit = await request(origin, '/catalog/products?limit=101');
  assert.deepEqual(limit.data.message, ['На странице должно быть не более 100 записей.']);
  const unknownField = await request(origin, '/catalog/products?sort=price');
  assert.deepEqual(unknownField.data.message, ['Удалите неизвестные поля из запроса.']);

  for (const slug of ['UPPERCASE', 'double--dash', 'escaped%2Fslash', 'a'.repeat(101)]) {
    const response = await request(origin, '/catalog/products/' + slug);
    assert.equal(response.status, 400, slug);
  }

  const invalidJson = await fetch(origin + '/api/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'not-json',
  });
  assert.equal(invalidJson.status, 400);
  assert.deepEqual(await invalidJson.json(), {
    statusCode: 400, error: 'Bad Request', message: 'Некорректный JSON',
  });
});

test('documents input boundaries and HTTP 400 responses in OpenAPI', async (context) => {
  const app = await createApp(true);
  context.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const response = await request(await app.getUrl(), '/openapi.json');
  assert.equal(response.status, 200);
  const { components: { schemas }, paths } = response.data;

  for (const dto of ['LoginBody', 'ProductInput', 'VariantInput', 'ReleaseInput', 'ScheduleInput', 'CategoryInput', 'ProductCategoryInput']) {
    assert.equal(schemas[dto].additionalProperties, false, dto);
  }
  assert.equal(schemas.LoginBody.properties.password.maxLength, 256);
  assert.equal(schemas.LoginBody.properties.password.writeOnly, true);
  assert.equal(schemas.UpdateEmployeeBody.properties.revokeSessions.default, true);
  assert.equal(schemas.InviteEmployeeBody.properties.rememberDevice, undefined);
  assert.equal(schemas.ProductInput.properties.priceKopecks.type, 'integer');
  assert.equal(schemas.ProductInput.properties.priceKopecks.maximum, 100_000_000);
  assert.equal(schemas.ProductInput.properties.variants.maxItems, 30);
  assert.equal(schemas.ProductInput.properties.imageUrl.nullable, true);
  assert.equal(schemas.ProductInput.properties.categoryId.format, 'uuid');
  assert.equal(schemas.ProductInput.required.includes('categoryId'), false);
  assert.equal(schemas.ProductCategoryInput.properties.categoryId.nullable, true);
  assert.ok(schemas.ProductCategoryInput.required.includes('categoryId'));
  assert.equal(schemas.ReleaseInput.properties.productIds.uniqueItems, true);
  assert.equal(schemas.ReleaseInput.properties.productIds.items.format, 'uuid');
  assert.ok(new RegExp(schemas.ScheduleInput.properties.scheduledAt.pattern).test('2030-01-01T18:30+03:00'));
  assert.deepEqual(schemas.BadRequestResponse.properties.message.example, ['Введите корректный адрес электронной почты.']);

  for (const route of ['/api/catalog/products', '/api/admin/products', '/api/admin/releases']) {
    const { get } = paths[route];
    const page = get.parameters.find(({ name }) => name === 'page');
    assert.equal(page.schema.type, 'integer', route);
    assert.equal(page.schema.maximum, 10000, route);
    assert.equal(get.responses['400'].content['application/json'].schema.$ref, '#/components/schemas/BadRequestResponse');
  }
  const filter = paths['/api/catalog/products'].get.parameters.find(({ name }) => name === 'category');
  assert.equal(filter.required, false);
  assert.equal(filter.schema.maxLength, 100);
  assert.ok(paths['/api/catalog/categories'].get.responses['200']);
  const createCategory = paths['/api/admin/categories'].post;
  assert.ok(createCategory.security[0].shtanishkin_admin);
  assert.ok(createCategory.parameters.some(({ name }) => name === 'X-CSRF-Token'));
  assert.ok(createCategory.responses['409']);
  assert.ok(paths['/api/admin/products/{id}/category'].patch.responses['404']);
  const publish = paths['/api/admin/releases/{id}/publish'].post;
  assert.equal(publish.parameters.find(({ in: location }) => location === 'path').schema.format, 'uuid');
  assert.equal(publish.responses['400'].content['application/json'].schema.$ref, '#/components/schemas/BadRequestResponse');
});
