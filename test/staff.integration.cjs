const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const { anonymousSession, isolatedShop, request, seedEmployee, sessionCookie } = require('./support/shop-http.cjs');

async function signIn(origin, email, password) {
  const response = await request(origin, '/admin/auth/login', {
    ...await anonymousSession(origin), method: 'POST', body: { email, password },
  });
  assert.equal(response.status, 200);
  return { cookie: sessionCookie(response), csrf: response.data.csrfToken, id: response.data.employee.id };
}

async function invite(origin, session, email, role = 'employee') {
  return request(origin, '/admin/staff/invitations', {
    ...session, method: 'POST', body: { email, role },
  });
}

async function configureOwner(pool) {
  const seed = await seedEmployee(pool, { email: 'owner@example.com' });
  await pool.query("UPDATE employees SET role = 'super_user' WHERE id = $1", [seed.employee.id]);
  return seed;
}

test('invitations are CSRF-protected, hashed, revocable, expiring and consumed once under concurrency', async (context) => {
  const { pool, startApp } = await isolatedShop(context, { openApi: true });
  const owner = await configureOwner(pool);
  const { origin } = await startApp();
  const ownerSession = await signIn(origin, owner.employee.email, owner.password);
  const guestSession = await anonymousSession(origin);
  const endpoint = '/admin/auth/invitations/accept';
  const password = '  test staff invitation password  ';
  const accept = (token, credentials = guestSession, overrides = {}) =>
    request(origin, endpoint, { ...credentials, method: 'POST', body: { token, password, ...overrides } });

  const created = await invite(origin, ownerSession, ' Invited@Example.com ');
  assert.equal(created.status, 201);
  assert.equal(created.data.email, 'invited@example.com');
  assert.match(created.data.token, /^[a-zA-Z0-9_-]{43}$/);
  const { id, token } = created.data;
  const { rows: [stored] } = await pool.query('SELECT token_hash FROM employee_invitations WHERE id = $1', [id]);
  assert.equal(stored.token_hash, createHash('sha256').update(token).digest('hex'));

  assert.equal((await invite(origin, ownerSession, created.data.email)).status, 409);
  const pending = await request(origin, '/admin/staff/invitations', ownerSession);
  assert.deepEqual(pending.data.items.map((entry) => entry.id), [id]);
  assert.equal(JSON.stringify(pending.data).includes(token), false);

  assert.equal((await accept(token, { cookie: guestSession.cookie })).status, 403);
  assert.equal((await accept(token, guestSession, { role: 'super_user' })).status, 400);
  assert.equal((await accept(token, guestSession, { password: 'too short' })).status, 400);
  assert.equal((await accept('wrong')).status, 400);
  const receipts = await Promise.all([accept(token), accept(token)]);
  assert.deepEqual(receipts.map(receipt => receipt.status).sort(), [200, 400]);
  assert.deepEqual(receipts.find(receipt => receipt.status === 200).data, { email: created.data.email });

  const invitedSession = await signIn(origin, created.data.email, password);
  const identity = await request(origin, '/admin/auth/session', invitedSession);
  assert.deepEqual(identity.data.employee, {
    id: invitedSession.id, email: created.data.email, role: 'employee', permissions: [],
  });
  assert.equal((await invite(origin, ownerSession, created.data.email)).status, 409);

  const expiring = await invite(origin, ownerSession, 'expiry@example.com');
  assert.equal(expiring.status, 201);
  await pool.query("UPDATE employee_invitations SET expires_at = now() - interval '1 hour' WHERE id = $1", [expiring.data.id]);
  assert.equal((await accept(expiring.data.token)).status, 400);
  const reissued = await invite(origin, ownerSession, 'expiry@example.com');
  assert.equal(reissued.status, 201);
  assert.notEqual(reissued.data.token, expiring.data.token);

  const revoked = await request(origin, `/admin/staff/invitations/${reissued.data.id}`, { ...ownerSession, method: 'DELETE' });
  assert.equal(revoked.status, 204);
  assert.equal((await accept(reissued.data.token)).status, 400);
  assert.deepEqual((await request(origin, '/admin/staff/invitations', ownerSession)).data, { items: [], hasMore: false, total: 0, totalPages: 0, page: 1, limit: 24 });
  const { rows: [audit] } = await pool.query(
    "SELECT employee_id, entity_id, details FROM admin_audit WHERE event = 'employee.invitation_accepted'",
  );
  assert.deepEqual(audit, { employee_id: invitedSession.id, entity_id: id, details: { role: 'employee' } });

  const openapi = await request(origin, '/openapi.json');
  const acceptOperation = openapi.data.paths['/api/admin/auth/invitations/accept'].post;
  assert.ok(acceptOperation.parameters.some(({ name }) => name === 'X-CSRF-Token'));
  assert.ok(acceptOperation.responses['429']);
  assert.equal(openapi.data.components.schemas.AcceptInvitationBody.properties.password.writeOnly, true);
  assert.deepEqual(openapi.data.components.schemas.Employee.properties.role.enum, ['super_user', 'admin', 'employee']);
  assert.ok(openapi.data.paths['/api/admin/staff/{id}'].patch.security[0].shtanishkin_admin);
});

test('role changes enforce boundaries and invalidate existing sessions immediately', async (context) => {
  const { pool, startApp } = await isolatedShop(context, { trustProxy: 'loopback' });
  const owner = await configureOwner(pool);
  const admin = await seedEmployee(pool, { email: 'admin@example.com' });
  const { origin } = await startApp();
  const ownerSession = await signIn(origin, owner.employee.email, owner.password);
  const adminSession = await signIn(origin, admin.employee.email, admin.password);
  const guest = await anonymousSession(origin);

  const inviteAsAdmin = await invite(origin, adminSession, 'team@example.com');
  assert.equal(inviteAsAdmin.status, 201);
  assert.equal((await invite(origin, adminSession, 'peer@example.com', 'admin')).status, 403);
  const adminInvite = await invite(origin, ownerSession, 'peer@example.com', 'admin');
  assert.equal(adminInvite.status, 201);
  assert.deepEqual((await request(origin, '/admin/staff/invitations', adminSession)).data.items.map(i => i.id), [inviteAsAdmin.data.id]);
  assert.equal((await request(origin, `/admin/staff/invitations/${adminInvite.data.id}`, {
    ...adminSession, method: 'DELETE',
  })).status, 404);
  assert.equal((await request(origin, '/admin/staff', guest)).status, 401);

  const password = 'new employee passphrase';
  assert.equal((await request(origin, '/admin/auth/invitations/accept', {
    ...guest, method: 'POST', body: { token: inviteAsAdmin.data.token, password },
  })).status, 200);

  const email = inviteAsAdmin.data.email;
  const team = await signIn(origin, email, password);
  const change = (actor, subject, body) => request(origin, `/admin/staff/${subject.id}`, {
    ...actor, method: 'PATCH', body,
  });
  const basic = { role: 'employee', permissions: [], active: true };
  const releaseAccess = { ...basic, permissions: ['manage_releases'] };
  const productAccess = { ...basic, permissions: ['manage_products'] };
  const promotion = { ...basic, role: 'admin' };

  assert.equal((await request(origin, '/admin/staff', team)).status, 403);
  assert.equal((await request(origin, '/admin/products', team)).status, 403);
  assert.equal((await request(origin, '/admin/releases', team)).status, 403);
  assert.equal((await change(adminSession, team, promotion)).status, 403);
  assert.equal((await change(adminSession, ownerSession, basic)).status, 403);
  assert.equal((await change(ownerSession, ownerSession, basic)).status, 403);
  assert.equal((await change(ownerSession, team, { ...basic, active: 'true' })).status, 400);
  assert.equal((await change(ownerSession, team, { ...basic, permissions: ['manage_staff'] })).status, 400);
  assert.equal((await change(ownerSession, team, { ...promotion, permissions: ['manage_releases'] })).status, 400);
  assert.equal((await change(adminSession, team, releaseAccess)).status, 200);
  assert.equal((await request(origin, '/admin/auth/session', team)).data.employee, null);

  const editor = await signIn(origin, email, password);
  assert.equal((await request(origin, '/admin/releases', editor)).status, 200);
  assert.equal((await request(origin, '/admin/products', editor)).status, 200);
  const product = {
    slug: 'staff-jeans', name: 'Джинсы', description: '', priceKopecks: 1500,
    variants: [{ sku: 'STAFF-30', size: '30', stock: 2 }],
  };
  const createProduct = (actor) => request(origin, '/admin/products', { ...actor, method: 'POST', body: product });
  assert.equal((await createProduct(editor)).status, 403);

  assert.equal((await change(adminSession, team, productAccess)).status, 200);
  assert.equal((await request(origin, '/admin/products', editor)).status, 401);
  const productEditor = await signIn(origin, email, password);
  assert.equal((await createProduct(productEditor)).status, 201);
  assert.equal((await request(origin, '/admin/releases', productEditor)).status, 403);

  const promoted = await change(ownerSession, team, promotion);
  assert.equal(promoted.status, 200);
  assert.deepEqual(promoted.data.permissions, ['manage_products', 'manage_releases', 'manage_staff']);
  assert.equal((await change(adminSession, team, basic)).status, 403);
  const promotedSession = await signIn(origin, email, password);
  assert.equal((await request(origin, '/admin/staff', promotedSession)).status, 200);

  assert.equal((await change(ownerSession, team, { ...promotion, active: false })).status, 200);
  assert.equal((await request(origin, '/admin/staff', promotedSession)).status, 401);
  assert.equal((await change(ownerSession, team, promotion)).status, 200);
  assert.equal((await request(origin, '/admin/staff', promotedSession)).status, 401);
  const { rows: [changes] } = await pool.query(
    "SELECT count(*)::int AS total FROM admin_audit WHERE event = 'employee.access_updated' AND entity_id = $1", [team.id],
  );
  assert.equal(changes.total, 5);
});

test('staff card can change the name and revoke one or all devices with existing role boundaries', async context => {
  const { pool, startApp } = await isolatedShop(context);
  const { origin } = await startApp();
  const owner = await configureOwner(pool);
  const admin = await seedEmployee(pool, { email: 'manager@example.com' });
  const otherAdmin = await seedEmployee(pool, { email: 'peer@example.com' });
  const target = await seedEmployee(pool, { email: 'member@example.com' });
  await pool.query("UPDATE employees SET role = 'employee', permissions = '{manage_products}' WHERE id = $1", [target.employee.id]);
  const sessions = await Promise.all([
    signIn(origin, owner.employee.email, owner.password),
    signIn(origin, admin.employee.email, admin.password),
    signIn(origin, target.employee.email, target.password),
    signIn(origin, target.employee.email, target.password),
  ]);
  const [ownerSession, manager, first, second] = sessions;
  const staff = '/admin/staff/' + target.employee.id;
  const profile = { displayName: '  Дарья Волкова  ', role: 'employee', permissions: ['manage_products'], active: true };
  assert.equal((await request(origin, staff, {
    ...manager, method: 'PATCH', body: { ...profile, displayName: '   ' },
  })).status, 400);
  const edited = await request(origin, staff, { ...manager, method: 'PATCH', body: profile });
  assert.equal(edited.data.displayName, 'Дарья Волкова');
  assert.equal((await request(origin, '/admin/products', first)).status, 200);
  assert.equal((await request(origin, '/admin/products', second)).status, 200);

  const list = await request(origin, staff + '/devices', manager);
  assert.equal(list.data.length, 2);
  assert.ok(list.data.every(device => !device.current));
  const own = (await request(origin, '/admin/auth/devices', first)).data.find(device => device.current);
  assert.equal((await request(origin, staff + '/devices/' + own.id, { cookie: manager.cookie, method: 'DELETE' })).status, 403);
  assert.equal((await request(origin, staff + '/devices/' + own.id, { ...manager, method: 'DELETE' })).status, 204);
  assert.equal((await request(origin, '/admin/products', first)).status, 401);
  assert.equal((await request(origin, '/admin/products', second)).status, 200);
  assert.equal((await request(origin, `/admin/staff/${otherAdmin.employee.id}/devices`, manager)).status, 403);
  assert.equal((await request(origin, `/admin/staff/${owner.employee.id}/sessions`, {
    ...manager, method: 'DELETE',
  })).status, 403);

  assert.equal((await request(origin, staff + '/sessions', { ...ownerSession, method: 'DELETE' })).status, 204);
  assert.equal((await request(origin, '/admin/products', second)).status, 401);
  assert.deepEqual((await request(origin, staff + '/devices', manager)).data, []);
  assert.equal((await request(origin, '/admin/staff', manager)).status, 200);
  const { rows: [saved] } = await pool.query('SELECT display_name, role, active FROM employees WHERE id = $1', [target.employee.id]);
  assert.deepEqual(saved, { display_name: 'Дарья Волкова', role: 'employee', active: true });
});

test('deleting an employee preserves history, revokes access and allows a new invitation', async context => {
  const { pool, startApp } = await isolatedShop(context);
  const owner = await configureOwner(pool);
  const manager = await seedEmployee(pool);
  const { origin } = await startApp();
  const primary = await signIn(origin, owner.employee.email, owner.password);
  const secondary = await signIn(origin, manager.employee.email, manager.password);
  const invitation = await invite(origin, secondary, 'candidate@example.com');
  const remove = (id, session) => request(origin, '/admin/staff/' + id, { ...session, method: 'DELETE' });
  assert.equal((await remove(primary.id, primary)).status, 403);
  assert.equal((await remove(primary.id, secondary)).status, 403);
  assert.equal((await remove(secondary.id, { cookie: primary.cookie })).status, 403);
  assert.equal((await remove(secondary.id, primary)).status, 204);
  assert.equal((await remove(secondary.id, primary)).status, 404);
  assert.equal((await request(origin, '/admin/products', secondary)).status, 401);
  assert.equal((await pool.query('SELECT FROM employees WHERE id=$1', [secondary.id])).rowCount, 0);
  const history = await pool.query("SELECT details FROM admin_audit WHERE event='employee.invited' AND entity_id=$1", [invitation.data.id]);
  assert.equal(history.rows[0].details.formerEmployeeId, secondary.id);
  assert.equal((await request(origin, '/admin/staff/invitations', primary)).data.items.length, 0);
  assert.equal((await invite(origin, primary, manager.employee.email)).status, 201);
});
