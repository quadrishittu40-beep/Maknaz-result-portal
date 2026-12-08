// End-to-end test of the portal API against a live Supabase project.
//
// It exercises the real handlers as Vercel would call them, then removes
// everything it created, so it can be run repeatedly.
//
//   SUPABASE_URL=... \
//   SUPABASE_SERVICE_ROLE_KEY=... \
//   PORTAL_JWT_SECRET=test-secret \
//   node tests/e2e.mjs
//
// The service-role key is read from the environment and never printed.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const ROOT = new URL('../api/', import.meta.url).pathname;
const lib = require(ROOT + '_lib.js');

let pass = 0, fail = 0;
const created = [];

function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  PASS  ' + label); }
  else { fail++; console.log('  FAIL  ' + label + (extra ? '  -> ' + JSON.stringify(extra) : '')); }
}

function mockRes() {
  return {
    statusCode: 200,
    payload: null,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    send(s) { this.payload = s ? JSON.parse(s) : null; return this; },
  };
}

async function call(handlerPath, { method = 'GET', body, token, query } = {}) {
  const handler = require(ROOT + handlerPath);
  const res = mockRes();
  const headers = {};
  if (token) headers.authorization = 'Bearer ' + token;
  const req = { method, headers, body: body || {}, query: query || {} };
  await handler(req, res);
  return res;
}

const SB = process.env.SUPABASE_URL.replace(/\/$/, '');
async function sql(q) {
  const r = await fetch(SB + '/rest/v1/' + q, {
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: 'Bearer ' + process.env.SUPABASE_SERVICE_ROLE_KEY,
    },
  });
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function del(table, filter) {
  await fetch(SB + '/rest/v1/' + table + '?' + filter, {
    method: 'DELETE',
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: 'Bearer ' + process.env.SUPABASE_SERVICE_ROLE_KEY,
    },
  });
}

const STAFF_EMAIL = process.env.TEST_STAFF_EMAIL;
const STAFF_PASSWORD = process.env.TEST_STAFF_PASSWORD;

async function main() {
  console.log('\n== 1. unauthenticated access is refused ==');
  let r = await call('students.js');
  ok(r.statusCode === 401, 'GET /api/students without a token -> 401', r.payload);
  r = await call('me.js');
  ok(r.statusCode === 401, 'GET /api/me without a token -> 401', r.payload);

  console.log('\n== 2. staff login ==');
  r = await call('login/staff.js', {
    method: 'POST',
    body: { email: STAFF_EMAIL, password: 'definitely-the-wrong-password' },
  });
  ok(r.statusCode === 401, 'wrong password -> 401', r.payload);
  ok(!/user|email.*not.*found|no.*account/i.test(r.payload?.message || ''),
     'wrong password does not reveal whether the account exists', r.payload);

  r = await call('login/staff.js', {
    method: 'POST',
    body: { email: STAFF_EMAIL, password: STAFF_PASSWORD },
  });
  ok(r.statusCode === 200, 'correct password -> 200', r.payload);
  const staffToken = r.payload?.token;
  ok(!!staffToken, 'a token is issued');
  ok(r.payload?.name === 'MAKNAZUL \'IRFAN ACADEMY', 'display name comes from mia_accounts', r.payload);

  console.log('\n== 3. register a student ==');
  const stamp = Date.now();
  r = await call('students.js', {
    method: 'POST',
    token: staffToken,
    body: {
      name: 'E2E Test Student',
      className: 'Primary 5',
      session: '2026/2027',
      guardian: 'Test Guardian',
      phone: '08000000000',
      password: 'student-pass-123',
      gender: 'Male',
      dateOfBirth: '2011-04-02',
    },
  });
  ok(r.statusCode === 201, 'POST /api/students -> 201', r.payload);
  const studentId = r.payload?.student?.id;
  if (studentId) created.push(['portal_students', 'id=eq.' + studentId]);
  ok(/^MIA-\d{4}-\d{4}$/.test(studentId || ''), 'Student ID has the MIA-YYYY-NNNN shape: ' + studentId);
  ok(r.payload?.student?.className === 'Primary 5', 'DB class_name maps to className');

  console.log('\n== 4. rejected inputs ==');
  r = await call('students.js', {
    method: 'POST', token: staffToken,
    body: { name: 'No Class', session: '2026/2027', password: 'password1' },
  });
  ok(r.statusCode === 400, 'missing class -> 400', r.payload);
  r = await call('students.js', {
    method: 'POST', token: staffToken,
    body: { name: 'Short Pass', className: 'P1', session: '2026/2027', password: '123' },
  });
  ok(r.statusCode === 400, 'password under 6 chars -> 400', r.payload);

  console.log('\n== 5. add a result, score + grade are server-derived ==');
  r = await call('results.js', {
    method: 'POST', token: staffToken,
    body: {
      studentId, session: '2026/2027', term: 'First Term', className: 'Primary 5',
      subject: 'Tawheed', examination: 'Tawheed CBT',
      totalQuestions: 50, correctAnswers: 45,
      score: 12,          // deliberately wrong: must be ignored
      grade: 'F',         // deliberately wrong: must be ignored
    },
  });
  ok(r.statusCode === 201, 'POST /api/results -> 201', r.payload);
  ok(r.payload?.score === 90, 'score recomputed from 45/50 = 90 (client value ignored)');
  ok(r.payload?.grade === 'A', 'grade derived from 90 = A (client value ignored)');
  if (r.payload?.result?.id) created.push(['portal_results', 'id=eq.' + r.payload.result.id]);

  console.log('\n== 6. results are readable by staff ==');
  r = await call('results.js', { token: staffToken });
  ok(r.statusCode === 200, 'GET /api/results -> 200');
  const mine = (r.payload || []).find(x => x.studentId === studentId);
  ok(!!mine, 'the new result appears in the list');
  ok(mine?.studentName === 'E2E Test Student', 'studentName is joined in');

  console.log('\n== 7. student login and scoping ==');
  r = await call('login/student.js', {
    method: 'POST', body: { studentId, password: 'wrong-password' },
  });
  ok(r.statusCode === 401, 'student wrong password -> 401');
  r = await call('login/student.js', {
    method: 'POST', body: { studentId: 'MIA-1999-9999', password: 'whatever' },
  });
  ok(r.statusCode === 401, 'unknown student id -> 401');
  ok(r.payload?.message === 'Incorrect Student ID or password.',
     'unknown id and bad password give the same message (no enumeration)');

  r = await call('login/student.js', {
    method: 'POST', body: { studentId, password: 'student-pass-123' },
  });
  ok(r.statusCode === 200, 'student correct password -> 200', r.payload);
  const studentToken = r.payload?.token;
  ok(r.payload?.student?.id === studentId, 'response carries the right student');

  r = await call('me.js', { token: studentToken });
  ok(r.statusCode === 200, 'GET /api/me -> 200');
  ok((r.payload?.results || []).length === 1, 'student sees exactly their 1 result');
  ok(r.payload?.results?.[0]?.grade === 'A', 'student sees the derived grade');

  console.log('\n== 8. privilege boundaries ==');
  r = await call('students.js', { token: studentToken });
  ok(r.statusCode === 403, 'student cannot list all students -> 403', r.payload);
  r = await call('results.js', { token: studentToken });
  ok(r.statusCode === 403, 'student cannot list all results -> 403', r.payload);
  r = await call('results.js', {
    method: 'POST', token: studentToken,
    body: { studentId, session: 's', term: 't', className: 'c', subject: 'x', score: 50 },
  });
  ok(r.statusCode === 403, 'student cannot add results -> 403', r.payload);

  console.log('\n== 9. grade boundaries ==');
  const cases = [[70,'A'],[69,'B'],[60,'B'],[59,'C'],[50,'C'],[49,'D'],[45,'D'],[44,'E'],[40,'E'],[39,'F'],[0,'F']];
  const bad = cases.filter(([s, g]) => lib.gradeForScore(s) !== g);
  ok(bad.length === 0, 'all grade boundaries correct', bad);

  await cleanup();
  report();
}

async function cleanup() {
  console.log('\n== cleanup ==');
  const users = await sql('portal_students?select=auth_user_id');
  // remove the auth user(s) backing the test student(s) we just made
  for (const [table, filter] of created.reverse()) await del(table, filter);
  const leftover = await sql('portal_students?select=id&name=eq.E2E%20Test%20Student');
  ok(!leftover || !leftover.length, 'test student removed from the database');
  const authIds = (users || []).map(u => u.auth_user_id).filter(Boolean);
  for (const idv of authIds) {
    await fetch(SB + '/auth/v1/admin/users/' + idv, {
      method: 'DELETE',
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: 'Bearer ' + process.env.SUPABASE_SERVICE_ROLE_KEY,
      },
    }).catch(() => {});
  }
}

function report() {
  console.log('\n' + '-'.repeat(46));
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exitCode = fail ? 1 : 0;
}

main().catch(err => {
  console.error('\nE2E ABORTED:', err.message);
  process.exitCode = 1;
});
