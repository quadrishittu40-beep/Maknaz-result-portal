// Offline tests for the Maknaz Schools Portal API.
//
// Mocks global fetch, so every handler branch can be exercised without a
// database, credentials or a Paystack account:
//   node tests/handlers.test.cjs
'use strict';

process.env.SUPABASE_URL = 'https://proj.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
process.env.MSP_JWT_SECRET = 'unit-test-secret';
delete process.env.PAYSTACK_SECRET_KEY;

const lib = require('../api/_lib');
const billing = require('../api/_billing');
const handleRegister = require('../api/register');
const handleLogin = require('../api/login');
const handleMe = require('../api/me');
const handleStudents = require('../api/students');
const handleResults = require('../api/results');
const handlePlans = require('../api/billing/plans');
const handleCheckout = require('../api/billing/checkout');
const handleVerify = require('../api/billing/verify');
const handleWebhook = require('../api/billing/webhook');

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
    id: 'pay-1', school_id: SCHOOL_ID, reference: 'msp-ref-1',
    plan: 'starter', amount_kobo: 30000 * 100, status: 'pending', channel: null,
  }, over || {});
}

async function main() {
  console.log('\n=== billing/plans ===');
  let r = await call(handlePlans);
  ok(r.statusCode === 200, 'plans are public');
  ok(Array.isArray(r.payload.plans) && r.payload.plans.length === 3, 'three plans', r.payload);
  ok(r.payload.plans[0].priceKobo === 3000000, 'starter is ₦30,000 in kobo', r.payload.plans[0]);

  console.log('\n=== register ===');
  r = await call(handleRegister, { method: 'POST', body: { schoolName: '', name: 'A', email: 'a@b.c', password: 'secret1' } });
  ok(r.statusCode === 400 && /school name/i.test(r.payload.message), 'school name required');

  r = await call(handleRegister, { method: 'POST', body: { schoolName: 'S', name: 'A', email: 'nope', password: 'secret1' } });
  ok(r.statusCode === 400 && /valid email/i.test(r.payload.message), 'valid email required');

  r = await call(handleRegister, { method: 'POST', body: { schoolName: 'S', name: 'A', email: 'a@b.c', password: '123' } });
  ok(r.statusCode === 400 && /at least 6/i.test(r.payload.message), 'password length enforced');

  clearRoutes();
  route('auth/v1/admin/users', () => ({ status: 200, body: { id: ADMIN_UID } }));
  route('msp_schools', () => ({ status: 201, body: [{ id: SCHOOL_ID, name: 'Grace Academy', slug: 'grace-academy' }] }));
  route('msp_staff', () => ({ status: 201, body: {} }));
  route('msp_subscriptions', () => ({ status: 201, body: {} }));
  r = await call(handleRegister, {
    method: 'POST',
    body: { schoolName: 'Grace Academy', name: 'Aisha', email: 'aisha@grace.edu', password: 'secret1' },
  });
  ok(r.statusCode === 201, 'register happy path -> 201', r.payload);
  ok(r.payload.subscription && r.payload.subscription.status === 'trialing', 'trial subscription created', r.payload);
  const claims = lib.verifyToken(r.payload.token);
  ok(claims && claims.school === SCHOOL_ID, 'token carries the school claim', claims);
  ok(claims && claims.r === 'admin', 'token role is admin', claims);

  // Failure after the auth user is created must delete it again.
  clearRoutes();
  let deleted = false;
  route('auth/v1/admin/users', (u, o) => {
    if ((o.method || 'GET') === 'DELETE') { deleted = true; return { status: 200, body: {} }; }
    return { status: 200, body: { id: ADMIN_UID } };
  });
  route('msp_schools', () => ({ status: 500, body: { message: 'boom' } }));
  r = await call(handleRegister, {
    method: 'POST',
    body: { schoolName: 'Grace Academy', name: 'Aisha', email: 'aisha@grace.edu', password: 'secret1' },
  });
  ok(r.statusCode === 500, 'school insert failure -> 500', r.payload);
  ok(deleted, 'orphaned auth user is deleted on rollback');

  console.log('\n=== login ===');
  clearRoutes();
  route('auth/v1/token', () => ({ status: 400, body: { error: 'invalid_grant' } }));
  r = await call(handleLogin, { method: 'POST', body: { email: 'a@b.c', password: 'wrong' } });
  ok(r.statusCode === 401 && /incorrect email or password/i.test(r.payload.message), 'bad password -> 401');

  clearRoutes();
  route('auth/v1/token', () => ({ status: 200, body: { user: { id: ADMIN_UID } } }));
  route('msp_staff', () => ({ status: 200, body: [{ user_id: ADMIN_UID, display_name: 'Aisha', role: 'admin', school_id: SCHOOL_ID }] }));
  r = await call(handleLogin, { method: 'POST', body: { email: 'a@b.c', password: 'secret1' } });
  ok(r.statusCode === 200 && r.payload.schoolId === SCHOOL_ID, 'login returns the school', r.payload);
  const loginClaims = lib.verifyToken(r.payload.token);
  ok(loginClaims && loginClaims.school === SCHOOL_ID && loginClaims.r === 'admin', 'token scoped to the school');

  clearRoutes();
  route('auth/v1/token', () => ({ status: 200, body: { user: { id: ADMIN_UID } } }));
  route('msp_staff', () => ({ status: 200, body: [] }));
  r = await call(handleLogin, { method: 'POST', body: { email: 'a@b.c', password: 'secret1' } });
  ok(r.statusCode === 403, 'valid password but no staff row -> 403', r.payload);

  console.log('\n=== me ===');
  clearRoutes();
  route('msp_schools', () => ({ status: 200, body: [{ id: SCHOOL_ID, name: 'Grace Academy', slug: 'grace-academy' }] }));
  route('msp_staff', () => ({ status: 200, body: [{ display_name: 'Aisha', role: 'admin' }] }));
  route('msp_subscriptions', () => ({ status: 200, body: [subRow()] }));
  route('msp_students', () => ({ status: 200, body: [{ id: 'a' }, { id: 'b' }] }));
  r = await call(handleMe, { token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.school.name === 'Grace Academy', 'school returned', r.payload);
  ok(r.payload.subscription && r.payload.subscription.state === 'trialing', 'state computed', r.payload.subscription);
  ok(r.payload.usage && r.payload.usage.students === 2, 'usage counted', r.payload.usage);

  console.log('\n=== students ===');
  // Reads are scoped.
  clearRoutes();
  route('msp_students', () => ({ status: 200, body: [] }));
  await call(handleStudents, { method: 'GET', token: adminToken(SCHOOL_ID) });
  let getCall = calls.find(c => c.url.includes('msp_students') && c.method === 'GET');
  ok(getCall && getCall.url.includes('school_id=eq.' + SCHOOL_ID), 'students query is scoped', getCall && getCall.url);

  // Lapsed subscription -> 402 on writes.
  clearRoutes();
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active', current_period_end: new Date(Date.now() - 40 * 86400000).toISOString(), trial_ends_at: null })] }));
  r = await call(handleStudents, { method: 'POST', body: { name: 'X', className: 'P1', session: '2026/2027' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 402 && /subscription/i.test(r.payload.message), 'lapsed subscription -> 402', r.payload);

  // Plan limit -> 402 with upgrade hint.
  clearRoutes();
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ plan: 'starter' })] }));
  route('msp_students', () => ({ status: 200, body: new Array(150).fill({ id: 'x' }) }));
  r = await call(handleStudents, { method: 'POST', body: { name: 'X', className: 'P1', session: '2026/2027' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 402 && /upgrade/i.test(r.payload.message), 'plan limit -> 402 with upgrade hint', r.payload);

  // Active subscription -> student created with generated id, stamped.
  clearRoutes();
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active', current_period_end: new Date(Date.now() + 40 * 86400000).toISOString() })] }));
  route('msp_students', (u, o) => {
    if ((o.method || 'GET') === 'POST') return { status: 201, body: [{ id: 'GRACE-2026-0001', school_id: SCHOOL_ID }] };
    return { status: 200, body: [] };
  });
  route('msp_schools', () => ({ status: 200, body: [{ slug: 'grace-academy' }] }));
  route('rpc/msp_next_student_id', () => ({ status: 200, body: 'GRACE-2026-0001' }));
  r = await call(handleStudents, { method: 'POST', body: { name: 'X', className: 'P1', session: '2026/2027' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 201, 'active subscription -> student created', r.payload);
  const insertCall = calls.find(c => c.url.includes('msp_students') && c.method === 'POST');
  ok(insertCall && JSON.parse(insertCall.body).school_id === SCHOOL_ID, 'student stamped with school_id');
  const rpcCall = calls.find(c => c.url.includes('rpc/msp_next_student_id'));
  ok(rpcCall && JSON.parse(rpcCall.body).prefix === 'GRACE', 'student id prefix derived from the school slug', rpcCall && rpcCall.body);

  console.log('\n=== results ===');
  // Cross-school student -> 404 (scoped lookup).
  clearRoutes();
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active' })] }));
  route('msp_students', () => ({ status: 200, body: [] }));
  r = await call(handleResults, {
    method: 'POST',
    body: { studentId: 'OTHER-2026-0001', session: '2026/2027', term: 'First Term', className: 'P1', subject: 'Maths', score: 50 },
    token: adminToken(SCHOOL_ID),
  });
  ok(r.statusCode === 404, "student outside the school -> 404", r.payload);
  const lookupCall = calls.find(c => c.url.includes('msp_students') && c.method === 'GET');
  ok(lookupCall && lookupCall.url.includes('school_id=eq.' + SCHOOL_ID), 'student lookup is scoped', lookupCall && lookupCall.url);

  // Happy path: grade derived server-side, row stamped.
  clearRoutes();
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active' })] }));
  route('msp_students', () => ({ status: 200, body: [{ id: 'GRACE-2026-0001', name: 'Aisha' }] }));
  route('msp_results', (u, o) => {
    if ((o.method || 'GET') === 'POST') return { status: 201, body: [{ id: 'r1', student_id: 'GRACE-2026-0001', score: 75, grade: 'A' }] };
    return { status: 200, body: [] };
  });
  r = await call(handleResults, {
    method: 'POST',
    body: { studentId: 'GRACE-2026-0001', session: '2026/2027', term: 'First Term', className: 'P1', subject: 'Maths', totalQuestions: 20, correctAnswers: 15, score: 99 },
    token: adminToken(SCHOOL_ID),
  });
  ok(r.statusCode === 201 && r.payload.score === 75 && r.payload.grade === 'A', 'score computed from question counts, grade derived', r.payload);
  const resultInsert = calls.find(c => c.url.includes('msp_results') && c.method === 'POST');
  ok(resultInsert && JSON.parse(resultInsert.body).school_id === SCHOOL_ID, 'result stamped with school_id');
  ok(resultInsert && JSON.parse(resultInsert.body).grade === 'A', 'grade stored server-side');

  console.log('\n=== billing/checkout + verify ===');
  clearRoutes();
  r = await call(handleCheckout, { method: 'POST', body: { plan: 'growth' } });
  ok(r.statusCode === 401, 'checkout requires sign-in', r.payload);

  r = await call(handleCheckout, { method: 'POST', body: { plan: 'growth' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 503 && /not configured/i.test(r.payload.message), 'no PAYSTACK_SECRET_KEY -> 503 explains it', r.payload);

  process.env.PAYSTACK_SECRET_KEY = 'sk_test_secret';
  clearRoutes();
  route('msp_schools', () => ({ status: 200, body: [{ id: SCHOOL_ID, name: 'Grace Academy', email: 'aisha@grace.edu' }] }));
  route('msp_payments', () => ({ status: 201, body: {} }));
  route('transaction/initialize', () => ({ status: 200, body: { status: true, data: { authorization_url: 'https://checkout.paystack.com/abc', reference: 'msp-ref-1' } } }));
  r = await call(handleCheckout, { method: 'POST', body: { plan: 'growth' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.authorization_url === 'https://checkout.paystack.com/abc', 'checkout returns Paystack URL', r.payload);
  ok(r.payload.amountKobo === 60000 * 100, 'growth price charged', r.payload);

  clearRoutes();
  route('msp_payments', () => ({ status: 200, body: [paymentRow()] }));
  route('transaction/verify', () => ({ status: 200, body: { status: true, data: { status: 'success', amount: 3000000, reference: 'msp-ref-1', channel: 'card', customer: { customer_code: 'CUS_1' } } } }));
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active', current_period_end: new Date(Date.now() + 90 * 86400000).toISOString() })] }));
  r = await call(handleVerify, { method: 'GET', query: { reference: 'msp-ref-1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.status === 'paid', 'successful payment activates', r.payload);
  const subPatch = calls.filter(c => c.url.includes('msp_subscriptions') && c.method === 'PATCH').pop();
  ok(subPatch && JSON.parse(subPatch.body).status === 'active', 'subscription activated');

  // Idempotent.
  clearRoutes();
  route('msp_payments', () => ({ status: 200, body: [paymentRow({ status: 'paid' })] }));
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active' })] }));
  r = await call(handleVerify, { method: 'GET', query: { reference: 'msp-ref-1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 200 && r.payload.alreadyPaid === true, 'verify is idempotent', r.payload);
  ok(!calls.some(c => c.url.includes('transaction/verify')), 'Paystack not asked again when already paid');

  // Cross-school.
  clearRoutes();
  route('msp_payments', () => ({ status: 200, body: [paymentRow({ school_id: 'other-school' })] }));
  r = await call(handleVerify, { method: 'GET', query: { reference: 'msp-ref-1' }, token: adminToken(SCHOOL_ID) });
  ok(r.statusCode === 403, 'cross-school payment rejected', r.payload);

  console.log('\n=== billing/webhook ===');
  clearRoutes();
  route('transaction/verify', () => ({ status: 200, body: { status: true, data: { status: 'success', amount: 3000000, channel: 'card' } } }));
  route('msp_payments', () => ({ status: 200, body: [paymentRow()] }));
  route('msp_subscriptions', () => ({ status: 200, body: [subRow({ status: 'active' })] }));

  r = await call(handleWebhook, {
    method: 'POST',
    headers: { 'x-paystack-signature': 'deadbeef' },
    body: { event: 'invoice.create', data: {} },
  });
  ok(r.statusCode === 401, 'unsigned non-charge event -> 401', r.payload);

  r = await call(handleWebhook, {
    method: 'POST',
    headers: { 'x-paystack-signature': 'deadbeef' },
    body: { event: 'charge.success', data: { reference: 'msp-ref-1' } },
  });
  ok(r.statusCode === 200 && /activated|settled/i.test(r.payload.message), 'charge.success settled via verify API even unsigned', r.payload);

  const crypto = require('crypto');
  const raw = JSON.stringify({ event: 'invoice.payment_failed', data: { reference: 'msp-ref-1' } });
  const sig = crypto.createHmac('sha512', 'sk_test_secret').update(raw).digest('hex');
  r = await call(handleWebhook, {
    method: 'POST',
    headers: { 'x-paystack-signature': sig },
    body: JSON.parse(raw),
  });
  ok(r.statusCode === 200 && /past_due/i.test(r.payload.message), 'signed payment_failed marks past_due', r.payload);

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
