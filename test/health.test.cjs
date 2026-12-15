const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApp } = require('../dist/app.js');

test('returns the liveness response at the documented API path', async (context) => {
  const app = await createApp(true);
  context.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();

  const response = await fetch(`${origin}/api/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'ok' });

  const specResponse = await fetch(`${origin}/api/openapi.json`);
  assert.equal(specResponse.status, 200);
  const spec = await specResponse.json();
  assert.ok(spec.paths['/api/health']?.get?.responses['200']);
});

test('keeps OpenAPI routes disabled unless enabled', async (context) => {
  const app = await createApp(false);
  context.after(() => app.close());
  await app.listen(0, '127.0.0.1');

  const response = await fetch(`${await app.getUrl()}/api/openapi.json`);
  assert.equal(response.status, 404);
  await response.text();
});
