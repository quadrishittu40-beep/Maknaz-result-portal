// Offline tests for the school SaaS layer: registration, pricing, Paystack
// checkout / verify / webhook, subscription gating and tenancy scoping.
//
// Mocks global fetch, so every handler branch can be exercised without a
// database, credentials or a Paystack account:  node tests/billing.test.cjs
'use strict';

process.env.SUPABASE_URL = 'https://proj.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
process.env.PORTAL_JWT_SECRET = 'unit-test-secret';
delete process.env.PAYSTACK_SECRET_KEY;

const lib = require('../api/_lib');
const billing = require('../api/_billing');
const handleRegister = require('../api/schools/register');
const handleSchoolMe = require('../api/schools/me');
const handlePlans = require('../api/billing/plans');
const handleCheckout = require('../api/billing/checkout');
const handleVerify = require('../api/billing/verify');
const handleWebhook = require('../api/billing/webhook');
const handleStudents = require('../api/students');
const handleStaffLogin = require('../api/login/staff');

let pass = 0, fail = 0;
const ok = (c, label, extra) => {
  if (c) { pass++; console.log('  PASS  ' + label); }
  else { fail++; console.log('  FAIL  ' + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};

// ---------------------------------------------------------------- mocks

const ADMIN_UID = 'aaaaaaaa-0000-0000-0000-000000000001';
const SCHOOL_ID = 'cccccccc-0000-0000-0000-000000000003';

let calls = [];
let routes = {};
function route(match, respond) { routes[match] = respond; }
function clearRoutes() { routes = {}; calls = []; }

global.fetch = async (url, opts) => {
  const u = String(url);
  const o = opts || {};
  calls.push({ url: u, method: o.method || 'GET', body: o.body, headers: o.headers || {} });
  const path = u.split('?')[0];
  for (const key of Object.keys(routes).sort((a, b) => b.length - a.length)) {
    if (path.includes(key)) {
      const r = await routes[key](u, o);
      return {
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        text: async () => (r.body === undefined ? '' : JSON.stringify(r.body)),
        json: async () => r.body,
      };
    }
  }
  return { ok: false, status: 404, text: async () => JSON.stringify({ message: 'no mock for ' + u }), json: async () => ({}) };
};

function mockRes() {
  return {
    statusCode: null, payload: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    send(s) { this.payload = s ? JSON.parse(s) : null; return this; },
  };
}
async function call(handler, { method = 'GET', body, token, query, headers } = {}) {
  const res = mockRes();
  const h = {};
  if (token) h.authorization = 'Bearer ' + token;
  if (headers) Object.assign(h, headers);
  await handler({ method, headers: h, body: body || {}, query: query || {} }, res);
  return res;
}

const adminToken = (school) => lib.issueToken(
  school ? { sub: ADMIN_UID, r: 'admin', school } : { sub: ADMIN_UID, r: 'admin' }
);

function subRow(over) {
  return Object.assign({
    school_id: SCHOOL_ID, plan: 'starter', status: 'trialing',
    trial_ends_at: new Date(Date.now() + 10 * 86400000).toISOString(),
    current_period_end: new Date(Date.now() + 10 * 86400000).toISOString(),
    amount_kobo: 0,
  }, over || {});
}

function paymentRow(over) {
  return Object.assign({
    id: 'pay-1', school_id: SCHOOL_ID, reference: 'mkb-ref-1',
    plan: 'starter', amount_kobo: 30000 * 100, status: 'pending', channel: null,
  }, over || {});
}

async function main() {
  console.log('\n=== billing/plans ===');
  let r = await call(handlePlans);
  ok(r.statusCode === 200, 'plans are public');
  ok(Array.isArray(r.payload.plans) && r.payload.plans.length === 3, 'three plans', r.payload);
  ok(r.payload.plans[0].priceKobo === 3000000, 'starter is ₦30,000 in kobo', r.payload.plans[0]);
  ok(r.payload.trialDays === 30, 'default trial is 30 days', r.payload);

  console.log('\n=== schools/register ===');
  r = await call(handleRegister, { method: 'POST', body: { schoolName: '', name: 'A', email: 'a@b.c', password: 'secret1' } });
  ok(r.statusCode === 400 && /school name/i.test(r.payload.message), 'school name required');

  r = await call(handleRegister, { method: 'POST', body: { schoolName: 'S', name: 'A', email: 'nope', password: 'secret1' } });
  ok(r.statusCode === 400 && /valid email/i.test(r.payload.message), 'valid email required');

  r = await call(handleRegister, { method: 'POST', body: { schoolName: 'S', name: 'A', email: 'a@b.c', password: '123' } });
  ok(r.statusCode === 400 && /at least 6/i.test(r.payload.message), 'password length enforced');

  // Happy path.
  clearRoutes();
  route('auth/v1/admin/users', () => ({ status: 200, body: { id: ADMIN_UID } }));
  route('portal_schools', () => ({ status: 201, body: [{ id: SCHOOL_ID, name: "Grace Academy", slug: 'grace-academy' }] }));
  route('portal_school_members', () => ({ status: 201, body: {} }));
  route('portal_subscriptions', () => ({ status: 201, body: {} }));
  route('mia_accounts', () => ({ status: 201, body: {} }));
  r = await call(handleRegister, {
    method: 'POST',
    body: { schoolName: 'Grace Academy', name: 'Aisha', email: 'aisha@grace.edu', password: 'secret1' },
  });
  ok(r.statusCode === 201, 'register happy path -> 201', r.payload);
  ok(r.payload.school && r.payload.school.slug === 'grace-academy', 'school returned', r.payload);
  ok(r.payload.subscription && r.payload.subscription.status === 'trialing', 'trial subscription created', r.payload);
  const claims = lib.verifyToken(r.payload.token);
  ok(claims && claims.school === SCHOOL_ID, 'token carries the school claim', claims);
  ok(claims && claims.r === 'admin', 'token role is admin', claims);
  ok(r.payload.expiresIn === lib.SESSION_TTL_SECONDS, 'expiry reported');

  // Duplicate email rolls back and reports 409.
  clearRoutes();
  route('auth/v1/admin/users', () => ({ status: 422, body: { msg: 'User already registered' } }));
  r = await call(handleRegister, {
    method: 'POST',
    body: { schoolName: 'Grace Academy', name: 'Aisha', email: 'aisha@grace.edu', password: 'secret1' },
  });
  ok(r.statusCode === 409, 'duplicate email -> 409', r.payload);

  // Failure after the auth user is created must delete it again.
  clearRoutes();
  let deleted = false;
  route('auth/v1/admin/users', (u, o) => {
    if ((o.method || 'GET') === 'DELETE') { deleted = true; return { status: 200, body: {} }; }
    return { status: 200, body: { id: ADMIN_UID } };
  });
  route('portal_schools', () => ({ status: 500, body: { message: 'boom' } }));
  r = await call(handleRegister, {
    method: 'POST',
    body: { schoolName: 'Grace Academy', name: 'Aisha', email: 'aisha@grace.edu', password: 'secret1' },
  });
  ok(r.statusCode === 500, 'school insert failure -> 500', r.payload);
  ok(deleted, 'orphaned auth user is deleted on rollback');

  console.log('\n=== billing/checkout ===');
  clearRoutes();
  r = await call(handleCheckout, { method: 'POST', body: { plan: 'growth' } });
  ok(r.statusCode === 401, 'checkout requires sign-in', r.payload);

  r = await call(handleCheckout, { method: 'POST', body: { plan: 'growth' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 503 && /not configured/i.test(r.payload.message), 'no PAYSTACK_SECRET_KEY -> 503 explains it', r.payload);

  process.env.PAYSTACK_SECRET_KEY = 'sk_test_secret';
  r = await call(handleCheckout, { method: 'POST', body: { plan: 'nope' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 400, 'unknown plan rejected', r.payload);

  clearRoutes();
  route('portal_schools', () => ({ status: 200, body: [{ id: SCHOOL_ID, name: 'Grace Academy', email: 'aisha@grace.edu' }] }));
  route('portal_payments', () => ({ status: 201, body: {} }));
  route('transaction/initialize', () => ({ status: 200, body: { status: true, data: { authorization_url: 'https://checkout.paystack.com/abc', reference: 'mkb-ref-1' } } }));
  r = await call(handleCheckout, { method: 'POST', body: { plan: 'growth' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.authorization_url === 'https://checkout.paystack.com/abc', 'checkout returns Paystack URL', r.payload);
  ok(r.payload.amountKobo === 60000 * 100, 'growth price charged', r.payload);
  const initCall = calls.find(c => c.url.includes('transaction/initialize'));
  ok(initCall && JSON.parse(initCall.body).amount === 60000 * 100, 'Paystack asked for the right amount');

  console.log('\n=== billing/verify ===');
  clearRoutes();
  route('portal_payments', () => ({ status: 200, body: [paymentRow()] }));
  route('transaction/verify', () => ({ status: 200, body: { status: true, data: { status: 'success', amount: 3000000, reference: 'mkb-ref-1', channel: 'card', customer: { customer_code: 'CUS_1' } } } }));
  route('portal_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active', current_period_end: new Date(Date.now() + 90 * 86400000).toISOString() })] }));
  r = await call(handleVerify, { method: 'GET', query: { reference: 'mkb-ref-1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.status === 'paid', 'successful payment activates', r.payload);
  const patchCall = calls.find(c => c.url.includes('portal_payments') && (c.method === 'PATCH'));
  ok(patchCall && JSON.parse(patchCall.body).status === 'paid', 'payment row marked paid');
  const subPatch = calls.find(c => c.url.includes('portal_subscriptions') && (c.method === 'PATCH'));
  ok(subPatch && JSON.parse(subPatch.body).status === 'active', 'subscription activated');

  // Idempotent: already-paid payment is not applied twice.
  clearRoutes();
  route('portal_payments', () => ({ status: 200, body: [paymentRow({ status: 'paid' })] }));
  route('portal_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active' })] }));
  r = await call(handleVerify, { method: 'GET', query: { reference: 'mkb-ref-1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.alreadyPaid === true, 'verify is idempotent', r.payload);
  ok(!calls.some(c => c.url.includes('transaction/verify')), 'Paystack not asked again when already paid');

  // A school cannot settle another school's payment.
  clearRoutes();
  route('portal_payments', () => ({ status: 200, body: [paymentRow({ school_id: 'other-school' })] }));
  r = await call(handleVerify, { method: 'GET', query: { reference: 'mkb-ref-1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 403, 'cross-school payment rejected', r.payload);

  console.log('\n=== billing/webhook ===');
  clearRoutes();
  route('transaction/verify', () => ({ status: 200, body: { status: true, data: { status: 'success', amount: 3000000, channel: 'card' } } }));
  route('portal_payments', () => ({ status: 200, body: [paymentRow()] }));
  route('portal_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active' })] }));

  r = await call(handleWebhook, {
    method: 'POST',
    headers: { 'x-paystack-signature': 'deadbeef' },
    body: { event: 'invoice.create', data: {} },
  });
  ok(r.statusCode === 401, 'unsigned non-charge event -> 401', r.payload);

  r = await call(handleWebhook, {
    method: 'POST',
    headers: { 'x-paystack-signature': 'deadbeef' },
    body: { event: 'charge.success', data: { reference: 'mkb-ref-1' } },
  });
  ok(r.statusCode === 200 && /activated|settled/i.test(r.payload.message), 'charge.success settled via verify API even unsigned', r.payload);

  // Signed event with the correct HMAC-SHA512 over the raw body.
  const crypto = require('crypto');
  const raw = JSON.stringify({ event: 'invoice.payment_failed', data: { reference: 'mkb-ref-1' } });
  const sig = crypto.createHmac('sha512', 'sk_test_secret').update(raw).digest('hex');
  r = await call(handleWebhook, {
    method: 'POST',
    headers: { 'x-paystack-signature': sig },
    body: JSON.parse(raw),
  });
  ok(r.statusCode === 200 && /past_due/i.test(r.payload.message), 'signed payment_failed marks past_due', r.payload);
  const pastDuePatch = calls.filter(c => c.url.includes('portal_subscriptions') && c.method === 'PATCH').pop();
  ok(pastDuePatch && JSON.parse(pastDuePatch.body).status === 'past_due', 'subscription row set past_due');

  console.log('\n=== subscription gating (students POST) ===');
  clearRoutes();
  // Expired subscription -> 402 before anything else happens.
  route('portal_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active', current_period_end: new Date(Date.now() - 40 * 86400000).toISOString(), trial_ends_at: null })] }));
  r = await call(handleStudents, { method: 'POST', body: { name: 'X', className: 'P1', session: '2026/2027', password: 'secret1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 402, 'lapsed subscription -> 402 on writes', r.payload);
  ok(/subscription/i.test(r.payload.message), 'gating message explains it', r.payload);

  // Active subscription -> write proceeds and stamps school_id.
  clearRoutes();
  route('portal_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active', current_period_end: new Date(Date.now() + 40 * 86400000).toISOString() })] }));
  route('portal_students', (u, o) => {
    if ((o.method || 'GET') === 'POST') return { status: 201, body: [{ id: 'MIA-2026-0001', school_id: SCHOOL_ID }] };
    return { status: 200, body: [] };
  });
  route('rpc/portal_next_student_id', () => ({ status: 200, body: 'MIA-2026-0001' }));
  route('auth/v1/admin/users', () => ({ status: 200, body: { id: 'student-uid' } }));
  r = await call(handleStudents, { method: 'POST', body: { name: 'X', className: 'P1', session: '2026/2027', password: 'secret1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 201, 'active subscription -> student created', r.payload);
  const insertCall = calls.find(c => c.url.includes('portal_students') && c.method === 'POST');
  ok(insertCall && JSON.parse(insertCall.body).school_id === SCHOOL_ID, 'new student stamped with school_id');

  console.log('\n=== tenancy scoping (students GET) ===');
  clearRoutes();
  route('portal_students', () => ({ status: 200, body: [] }));
  await call(handleStudents, { method: 'GET', token: adminToken(SCHOOL_ID) });
  let getCall = calls.find(c => c.url.includes('portal_students') && c.method === 'GET');
  ok(getCall && getCall.url.includes('school_id=eq.' + SCHOOL_ID), 'school staff query is scoped', getCall && getCall.url);

  clearRoutes();
  route('portal_students', () => ({ status: 200, body: [] }));
  await call(handleStudents, { method: 'GET', token: adminToken(null) });
  getCall = calls.find(c => c.url.includes('portal_students') && c.method === 'GET');
  ok(getCall && getCall.url.includes('school_id=is.null'), 'legacy staff see only unscoped rows', getCall && getCall.url);

  console.log('\n=== login/staff attaches the school ===');
  clearRoutes();
  route('auth/v1/token', () => ({ status: 200, body: { user: { id: ADMIN_UID } } }));
  route('mia_accounts', () => ({ status: 200, body: [{ user_id: ADMIN_UID, display_name: 'Aisha', role: 'admin' }] }));
  route('portal_school_members', () => ({ status: 200, body: [{ school_id: SCHOOL_ID }] }));
  r = await call(handleStaffLogin, { method: 'POST', body: { email: 'a@b.c', password: 'secret1' } });
  ok(r.statusCode === 200 && r.payload.schoolId === SCHOOL_ID, 'login response carries schoolId', r.payload);
  const loginClaims = lib.verifyToken(r.payload.token);
  ok(loginClaims && loginClaims.school === SCHOOL_ID, 'login token carries the school claim', loginClaims);

  console.log('\n=== schools/me ===');
  clearRoutes();
  route('portal_schools', () => ({ status: 200, body: [{ id: SCHOOL_ID, name: 'Grace Academy', slug: 'grace-academy' }] }));
  route('portal_subscriptions', () => ({ status: 200, body: [subRow()] }));
  route('portal_students', () => ({ status: 200, body: [{ id: 'a' }, { id: 'b' }] }));
  r = await call(handleSchoolMe, { token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.school.name === 'Grace Academy', 'school returned', r.payload);
  ok(r.payload.subscription && r.payload.subscription.state === 'trialing', 'state computed', r.payload.subscription);
  ok(r.payload.usage && r.payload.usage.students === 2, 'usage counted', r.payload.usage);

  console.log('\n=== billing helper unit checks ===');
  const now = Date.now();
  ok(billing.subscriptionState(null, now).state === 'none', 'no row -> none');
  ok(billing.subscriptionState(subRow({ status: 'trialing', trial_ends_at: new Date(now - 86400000).toISOString() }), now).allowed === false, 'ended trial blocks writes');
  ok(billing.subscriptionState(subRow({ status: 'active', current_period_end: new Date(now + 86400000).toISOString() }), now).state === 'active', 'future period -> active');
  ok(billing.subscriptionState(subRow({ status: 'active', current_period_end: new Date(now - 3 * 86400000).toISOString() }), now).state === 'grace', '3 days late -> grace');
  ok(billing.subscriptionState(subRow({ status: 'active', current_period_end: new Date(now - 40 * 86400000).toISOString() }), now).allowed === false, '40 days late -> blocked');

  console.log('\n' + (fail ? 'FAILURES: ' + fail : 'ALL TESTS PASSED') + '  (' + pass + ' passed)');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
