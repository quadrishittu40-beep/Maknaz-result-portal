// Offline tests for the portal API handlers.
//
// Mocks global fetch, so every handler branch can be exercised without a
// database or any credentials:  node tests/handlers.test.cjs
'use strict';

process.env.SUPABASE_URL = 'https://proj.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
process.env.PORTAL_JWT_SECRET = 'unit-test-secret';

const lib = require('../api/_lib');
const handleStaffLogin = require('../api/login/staff');
const handleStudentLogin = require('../api/login/student');
const handleStudents = require('../api/students');
const handleStudentAction = require('../api/students/[...path]');
const handleResults = require('../api/results');
const handleMe = require('../api/me');
const handleStaff = require('../api/staff');
const handlePassword = require('../api/staff/password');

let pass = 0, fail = 0;
const ok = (c, label, extra) => {
  if (c) { pass++; console.log('  PASS  ' + label); }
  else { fail++; console.log('  FAIL  ' + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};

// ---------------------------------------------------------------- mocks

const STAFF_UID = 'aaaaaaaa-0000-0000-0000-000000000001';
const STUDENT_UID = 'bbbbbbbb-0000-0000-0000-000000000002';

let calls = [];
let routes = {};
function route(match, respond) { routes[match] = respond; }

global.fetch = async (url, opts) => {
  const u = String(url);
  const o = opts || {};
  calls.push({ url: u, method: o.method || 'GET', body: o.body, headers: o.headers || {} });
  // Match on the request path only. A join URL such as
  // portal_results?select=*,portal_students(name) mentions both tables in
  // its query string, but only portal_results is the resource being fetched.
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
async function call(handler, { method = 'GET', body, token, query } = {}) {
  const res = mockRes();
  const headers = {};
  if (token) headers.authorization = 'Bearer ' + token;
  await handler({ method, headers, body: body || {}, query: query || {} }, res);
  return res;
}
const staffToken = () => lib.issueToken({ sub: STAFF_UID, r: 'admin' });
const studentToken = (sid) => lib.issueToken({ sub: STUDENT_UID, r: 'student', sid: sid || 'MIA-2026-0001' });

function studentRow(over) {
  return Object.assign({
    id: 'MIA-2026-0001', auth_user_id: STUDENT_UID, name: 'Aisha Bello',
    date_of_birth: '2011-04-02', gender: 'Female', class_name: 'Primary 5',
    session: '2026/2027', guardian: 'Mr Bello', phone: '0800',
    email: 'aisha@example.com', status: 'Active',
  }, over || {});
}

async function main() {
  console.log('\n=== login/staff ===');
  route('auth/v1/token', () => ({ status: 400, body: { error: 'invalid_grant' } }));
  let r = await call(handleStaffLogin, { method: 'POST', body: { email: 'a@b.c', password: 'x' } });
  ok(r.statusCode === 401, 'bad password -> 401');
  ok(r.payload.message === 'Incorrect email or password.', 'generic message, no enumeration', r.payload);

  // A broken auth service must not be reported as a wrong password. This
  // exact case (Supabase returning 500 "Database error querying schema")
  // made a real, valid login look like a bad password.
  route('auth/v1/token', () => ({
    status: 500,
    body: { code: 500, error_code: 'unexpected_failure', msg: 'Database error querying schema' },
  }));
  r = await call(handleStaffLogin, { method: 'POST', body: { email: 'a@b.c', password: 'x' } });
  ok(r.statusCode === 502, 'auth service 500 -> 502, not a fake bad password', r.payload);
  ok(
    !/incorrect email or password/i.test(r.payload.message),
    'upstream failure is not reported as wrong credentials',
    r.payload
  );

  route('auth/v1/token', () => ({ status: 429, body: { msg: 'Too many requests' } }));
  r = await call(handleStaffLogin, { method: 'POST', body: { email: 'a@b.c', password: 'x' } });
  ok(r.statusCode === 502, 'auth rate limit -> 502, not a fake bad password', r.payload);

  route('auth/v1/token', () => ({ status: 401, body: { msg: 'Invalid login credentials' } }));
  r = await call(handleStaffLogin, { method: 'POST', body: { email: 'a@b.c', password: 'x' } });
  ok(r.statusCode === 401, '401 from auth is still a normal bad password');

  route('auth/v1/token', () => ({ status: 200, body: { user: { id: STAFF_UID } } }));
  route('mia_accounts', () => ({ status: 200, body: [] }));
  r = await call(handleStaffLogin, { method: 'POST', body: { email: 'a@b.c', password: 'x' } });
  ok(r.statusCode === 403, 'valid password but no mia_accounts row -> 403', r.payload);

  route('mia_accounts', () => ({ status: 200, body: [{ user_id: STAFF_UID, display_name: 'Admin', role: 'student' }] }));
  r = await call(handleStaffLogin, { method: 'POST', body: { email: 'a@b.c', password: 'x' } });
  ok(r.statusCode === 403, 'role=student is refused staff login -> 403', r.payload);

  route('mia_accounts', () => ({ status: 200, body: [{ user_id: STAFF_UID, display_name: 'Academy', role: 'admin' }] }));
  r = await call(handleStaffLogin, { method: 'POST', body: { email: '  ADMIN@Example.COM ', password: 'x' } });
  ok(r.statusCode === 200, 'admin role -> 200');
  ok(!!r.payload.token && r.payload.name === 'Academy', 'token + display name returned', r.payload);
  const tokenCall = calls.filter(c => c.url.includes('auth/v1/token')).pop();
  ok(JSON.parse(tokenCall.body).email === 'admin@example.com', 'email is trimmed and lowercased before auth');

  r = await call(handleStaffLogin, { method: 'POST', body: { email: '', password: '' } });
  ok(r.statusCode === 400, 'empty credentials -> 400');
  r = await call(handleStaffLogin, { method: 'GET' });
  ok(r.statusCode === 405, 'GET -> 405');

  console.log('\n=== login/student ===');
  route('portal_students', () => ({ status: 200, body: [] }));
  r = await call(handleStudentLogin, { method: 'POST', body: { studentId: 'MIA-2026-0009', password: 'x' } });
  ok(r.statusCode === 401 && r.payload.message === 'Incorrect Student ID or password.',
     'unknown student -> same generic 401', r.payload);

  route('portal_students', () => ({ status: 200, body: [studentRow({ auth_user_id: null })] }));
  r = await call(handleStudentLogin, { method: 'POST', body: { studentId: 'MIA-2026-0001', password: 'x' } });
  ok(r.statusCode === 401, 'student with no auth user -> 401 (not a 500)');

  route('portal_students', () => ({ status: 200, body: [studentRow()] }));
  route('auth/v1/token', () => ({ status: 400, body: {} }));
  r = await call(handleStudentLogin, { method: 'POST', body: { studentId: 'MIA-2026-0001', password: 'wrong' } });
  ok(r.statusCode === 401, 'wrong student password -> 401');

  route('auth/v1/token', () => ({ status: 200, body: { user: { id: STUDENT_UID } } }));
  r = await call(handleStudentLogin, { method: 'POST', body: { studentId: 'mia-2026-0001', password: 'right' } });
  ok(r.statusCode === 200, 'correct credentials -> 200 (id case-insensitive)');
  ok(r.payload.student.className === 'Primary 5', 'returns the mapped student shape', r.payload);
  const tokCall = calls.filter(c => c.url.includes('auth/v1/token')).pop();
  ok(JSON.parse(tokCall.body).email === 'mia-2026-0001@students.maknaz.local', 'uses the synthetic email');

  console.log('\n=== auth guards ===');
  r = await call(handleStudents, {});
  ok(r.statusCode === 401, 'students list needs a token');
  r = await call(handleStudents, { token: studentToken() });
  ok(r.statusCode === 403, 'student token refused on staff route');
  r = await call(handleResults, { token: studentToken() });
  ok(r.statusCode === 403, 'student token refused on results route');
  r = await call(handleMe, { token: staffToken() });
  ok(r.statusCode === 403, 'staff token refused on /api/me');
  r = await call(handleMe, { token: 'not-a-token' });
  ok(r.statusCode === 401, 'garbage token -> 401');

  console.log('\n=== GET /api/students ===');
  route('portal_students', () => ({ status: 200, body: [studentRow(), studentRow({ id: 'MIA-2026-0002', status: 'Graduated' })] }));
  r = await call(handleStudents, { token: staffToken() });
  ok(r.statusCode === 200 && r.payload.length === 2, 'returns both students');
  ok(r.payload[0].className === 'Primary 5' && r.payload[1].status === 'Graduated', 'mapped correctly');

  console.log('\n=== POST /api/students ===');
  r = await call(handleStudents, { method: 'POST', token: staffToken(), body: { name: 'X', session: 's', password: 'password1' } });
  ok(r.statusCode === 400 && /class/i.test(r.payload.message), 'missing class -> 400');
  r = await call(handleStudents, { method: 'POST', token: staffToken(), body: { name: 'X', className: 'P5', session: 's', password: '123' } });
  ok(r.statusCode === 400 && /6 characters/.test(r.payload.message), 'short password -> 400');

  route('rpc/portal_next_student_id', () => ({ status: 200, body: 'MIA-2026-0007' }));
  route('auth/v1/admin/users', () => ({ status: 200, body: { id: STUDENT_UID, email: 'x' } }));
  route('portal_students', (u, o) => {
    if ((o.method || 'GET') === 'POST') return { status: 201, body: [studentRow({ id: 'MIA-2026-0007', name: 'New Kid' })] };
    return { status: 200, body: [] };
  });
  r = await call(handleStudents, {
    method: 'POST', token: staffToken(),
    body: { name: 'New Kid', className: 'P5', session: '2026/2027', password: 'password1' },
  });
  ok(r.statusCode === 201, 'valid registration -> 201', r.payload);
  ok(r.payload.student.id === 'MIA-2026-0007', 'id comes from the DB function, not the client');
  const insert = calls.filter(c => c.url.includes('portal_students') && c.method === 'POST').pop();
  ok(JSON.parse(insert.body).auth_user_id === STUDENT_UID, 'student row links the auth user');
  ok(!JSON.stringify(insert.body).includes('password1'), 'the password is never stored in the students table');

  // duplicate id -> 409
  route('portal_students', (u, o) => ((o.method || 'GET') === 'POST' ? { status: 409, body: { message: 'duplicate key' } } : { status: 200, body: [] }));
  r = await call(handleStudents, {
    method: 'POST', token: staffToken(),
    body: { name: 'Dup', className: 'P5', session: 's', password: 'password1' },
  });
  ok(r.statusCode === 409, 'duplicate student id -> 409', r.payload);

  console.log('\n=== POST /api/results ===');
  route('portal_students', () => ({ status: 200, body: [{ id: 'MIA-2026-0001' }] }));
  route('portal_results', (u, o) => {
    const b = JSON.parse(o.body);
    return { status: 201, body: [Object.assign({ id: 'r1' }, b)] };
  });
  r = await call(handleResults, {
    method: 'POST', token: staffToken(),
    body: { studentId: 'MIA-2026-0001', session: '2026/2027', term: 'First Term', className: 'P5',
            subject: 'Tawheed', totalQuestions: 50, correctAnswers: 45, score: 5, grade: 'F' },
  });
  ok(r.statusCode === 201 && r.payload.score === 90 && r.payload.grade === 'A',
     'server overrides client score and grade (45/50 -> 90, A)', r.payload);
  const ins = calls.filter(c => c.url.includes('portal_results') && c.method === 'POST').pop();
  ok(JSON.parse(ins.body).author_id === STAFF_UID, 'author_id is the signed-in staff member');
  ok(JSON.parse(ins.body).date === undefined, 'date is set by the database, not the client');

  r = await call(handleResults, {
    method: 'POST', token: staffToken(),
    body: { studentId: 'MIA-2026-0001', session: 's', term: 't', className: 'c', subject: 'x', score: 250 },
  });
  ok(r.statusCode === 400, 'score over 100 -> 400', r.payload);
  r = await call(handleResults, { method: 'POST', token: staffToken(), body: { studentId: 'MIA-2026-0001' } });
  ok(r.statusCode === 400, 'missing session/term/class/subject -> 400');

  route('portal_students', () => ({ status: 200, body: [] }));
  r = await call(handleResults, {
    method: 'POST', token: staffToken(),
    body: { studentId: 'MIA-9999-9999', session: 's', term: 't', className: 'c', subject: 'x', score: 50 },
  });
  ok(r.statusCode === 404, 'unknown student -> 404', r.payload);

  console.log('\n=== GET /api/results (join) ===');
  route('portal_results', () => ({ status: 200, body: [
    { id: 'r1', student_id: 'MIA-2026-0001', portal_students: { name: 'Aisha Bello' },
      session: '2026/2027', term: 'First Term', class_name: 'Primary 5', subject: 'Tawheed',
      examination: 'CBT', total_questions: 50, correct_answers: 45, score: '90.00', grade: 'A',
      date: '2026-11-01T00:00:00Z' },
  ] }));
  r = await call(handleResults, { token: staffToken() });
  ok(r.statusCode === 200 && r.payload[0].studentName === 'Aisha Bello', 'embeds studentName from the join');
  ok(r.payload[0].score === 90 && r.payload[0].className === 'Primary 5', 'numeric score + className');
  ok(!('portal_students' in r.payload[0]), 'raw join object is stripped from the response');

  console.log('\n=== GET /api/me ===');
  route('portal_students', () => ({ status: 200, body: [studentRow()] }));
  route('portal_results', () => ({ status: 200, body: [
    { id: 'r2', student_id: 'MIA-2026-0001', session: '2026/2027', term: 'First Term',
      class_name: 'Primary 5', subject: 'Fiqh', score: 88, grade: 'A', date: '2026-11-02T00:00:00Z' },
  ] }));
  r = await call(handleMe, { token: studentToken() });
  ok(r.statusCode === 200, 'student me -> 200');
  ok(r.payload.student.id === 'MIA-2026-0001' && r.payload.results.length === 1, 'returns own record + results');
  const meQuery = calls.filter(c => c.url.includes('portal_results')).pop();
  ok(meQuery.url.includes('student_id=eq.MIA-2026-0001'), 'scoped to the token holder, never a query param');

  console.log('\n=== PUT promote / graduate ===');
  route('portal_students', () => ({ status: 200, body: [studentRow({ class_name: 'Primary 6', session: '2027/2028' })] }));
  r = await call(handleStudentAction, {
    method: 'PUT', token: staffToken(),
    query: { path: ['MIA-2026-0001', 'promote'] },
    body: { className: 'Primary 6', session: '2027/2028' },
  });
  ok(r.statusCode === 200 && r.payload.student.className === 'Primary 6', 'promote updates class + session');
  const patch = calls.filter(c => c.method === 'PATCH').pop();
  ok(JSON.parse(patch.body).session === '2027/2028', 'session is updated too');

  r = await call(handleStudentAction, { method: 'PUT', token: staffToken(), query: { path: ['MIA-2026-0001', 'promote'] }, body: {} });
  ok(r.statusCode === 400, 'promote without a class -> 400');
  r = await call(handleStudentAction, { method: 'PUT', token: staffToken(), query: { path: ['MIA-2026-0001', 'explode'] } });
  ok(r.statusCode === 404, 'unknown action -> 404');
  r = await call(handleStudentAction, { method: 'PUT', token: studentToken(), query: { path: ['MIA-2026-0001', 'graduate'] } });
  ok(r.statusCode === 403, 'student cannot graduate themselves');

  console.log('\n=== robustness ===');
  route('portal_students', () => ({ status: 500, body: { message: 'boom', details: 'secret' } }));
  r = await call(handleStudents, { token: staffToken() });
  ok(r.statusCode === 500, 'upstream 500 -> 500');
  ok(!JSON.stringify(r.payload).includes('secret'), 'internal details are not leaked to the client');

  console.log('\n=== staff accounts (admin only) ===');
  route('mia_accounts', () => ({ status: 200, body: [
    { user_id: STAFF_UID, display_name: 'Academy', role: 'admin' },
  ] }));
  route('auth/v1/admin/users', () => ({ status: 200, body: [
    { id: STAFF_UID, email: 'maknazulirfanacademy@gmail.com' },
  ] }));

  const teacherToken = () => lib.issueToken({ sub: STAFF_UID, r: 'teacher' });

  r = await call(handleStaff, { token: teacherToken() });
  ok(r.statusCode === 403, 'teacher cannot list staff accounts');
  r = await call(handleStaff, { token: studentToken() });
  ok(r.statusCode === 403, 'student cannot list staff accounts');
  r = await call(handleStaff, {});
  ok(r.statusCode === 401, 'anonymous cannot list staff accounts');

  r = await call(handleStaff, { token: staffToken() });
  ok(r.statusCode === 200, 'admin can list staff accounts');
  ok(r.payload[0].email === 'maknazulirfanacademy@gmail.com', 'email is joined from auth.users', r.payload);
  ok(!('password' in r.payload[0]) && !('hash' in r.payload[0]), 'no secrets in the staff list');

  const addBody = { email: 'new.teacher@example.com', name: 'Ustadh Ibrahim', password: 'secret123', role: 'teacher' };

  r = await call(handleStaff, { method: 'POST', token: teacherToken(), body: addBody });
  ok(r.statusCode === 403, 'teacher cannot create staff accounts');

  route('auth/v1/admin/users', () => ({ status: 200, body: { id: 'cccccccc-0000-0000-0000-000000000003', email: 'new.teacher@example.com' } }));
  r = await call(handleStaff, { method: 'POST', token: staffToken(), body: addBody });
  ok(r.statusCode === 201, 'admin creates a staff account');
  const createCall = calls.filter(c => c.url.includes('auth/v1/admin/users') && c.method === 'POST').pop();
  const createPayload = JSON.parse(createCall.body);
  ok(createPayload.email_confirm === true, 'new staff are email-confirmed so they can sign in');

  const linkCall = calls.filter(c => c.url.includes('mia_accounts') && c.method === 'POST').pop();
  ok(JSON.parse(linkCall.body).role === 'teacher', 'role is stored in mia_accounts');

  r = await call(handleStaff, { method: 'POST', token: staffToken(), body: Object.assign({}, addBody, { email: 'not-an-email' }) });
  ok(r.statusCode === 400, 'invalid email -> 400');
  r = await call(handleStaff, { method: 'POST', token: staffToken(), body: Object.assign({}, addBody, { password: '123' }) });
  ok(r.statusCode === 400, 'short password -> 400');
  r = await call(handleStaff, { method: 'POST', token: staffToken(), body: Object.assign({}, addBody, { role: 'owner' }) });
  ok(r.statusCode === 400, 'unknown role -> 400');
  r = await call(handleStaff, { method: 'POST', token: staffToken(), body: Object.assign({}, addBody, { name: '' }) });
  ok(r.statusCode === 400, 'missing name -> 400');

  route('auth/v1/admin/users', () => ({ status: 422, body: { msg: 'User already registered' } }));
  r = await call(handleStaff, { method: 'POST', token: staffToken(), body: addBody });
  ok(r.statusCode === 409, 'duplicate email -> 409');

  console.log('\n=== change own password ===');
  route('auth/v1/admin/users', (u, o) => {
    if (o.method === 'GET') return { status: 200, body: { id: STAFF_UID, email: 'me@example.com' } };
    return { status: 200, body: { id: STAFF_UID } };
  });
  route('auth/v1/token', () => ({ status: 400, body: { msg: 'Invalid login credentials' } }));
  r = await call(handlePassword, { method: 'POST', token: staffToken(), body: { currentPassword: 'wrong', newPassword: 'brandnew123' } });
  ok(r.statusCode === 401, 'wrong current password -> 401');
  ok(/current password is incorrect/i.test(r.payload.message), 'says the current password was wrong', r.payload);

  route('auth/v1/token', () => ({ status: 200, body: { user: { id: STAFF_UID } } }));
  r = await call(handlePassword, { method: 'POST', token: staffToken(), body: { currentPassword: 'rightpass', newPassword: 'brandnew123' } });
  ok(r.statusCode === 200, 'correct current password changes it');
  const putCall = calls.filter(c => c.url.includes('auth/v1/admin/users/') && c.method === 'PUT').pop();
  ok(putCall && JSON.parse(putCall.body).password === 'brandnew123', 'new password sent to Auth');

  r = await call(handlePassword, { method: 'POST', token: staffToken(), body: { currentPassword: 'x', newPassword: 'short' } });
  ok(r.statusCode === 400, 'new password too short -> 400');
  r = await call(handlePassword, { method: 'POST', token: staffToken(), body: { currentPassword: 'same', newPassword: 'same' } });
  ok(r.statusCode === 400, 'new password identical to old -> 400');
  r = await call(handlePassword, { method: 'POST', body: { currentPassword: 'a', newPassword: 'abcdef' } });
  ok(r.statusCode === 401, 'anonymous cannot change a password');

  route('auth/v1/admin/users', () => ({ status: 500, body: { msg: 'boom' } }));
  r = await call(handlePassword, { method: 'POST', token: staffToken(), body: { currentPassword: 'a', newPassword: 'abcdef' } });
  ok(r.statusCode === 500, 'upstream failure -> 500');
  ok(!/boom/.test(r.payload.message), 'internal auth detail not leaked');

  console.log('\n=== result reminders ===');
  const reminders = require('../api/_reminders');

  // The email body must carry the real figures and never raw HTML.
  const mail = reminders.buildEmail(
    { id: 'MIA-2026-0001', name: 'Aisha <script>bello</script>' },
    { subject: 'Tawheed', session: '2026/2027', term: 'First Term', score: 82, grade: 'A', examination: 'CBT' }
  );
  ok(/Tawheed/.test(mail.subject), 'subject names the subject');
  ok(/82%/.test(mail.html) && />A</.test(mail.html), 'html shows score and grade');
  ok(!/<script>/.test(mail.html), 'student name is HTML-escaped');
  ok(/MIA-2026-0001/.test(mail.text), 'text version includes the Student ID');

  // No address on file: nothing is sent and no row is written.
  delete process.env.RESEND_API_KEY;
  route('portal_reminders', () => ({ status: 201, body: { id: 'r1' } }));
  let out = await reminders.notifyNewResult({ id: 'MIA-2026-0001', name: 'Aisha', email: '' }, { id: 'res1', subject: 'Tawheed' });
  ok(out.status === 'no-email', 'student without an email -> no reminder', out);

  // Address present but provider not configured: recorded, not lost.
  let recordBody = null;
  route('portal_reminders', (u, o) => {
    if (o.method === 'POST') { recordBody = JSON.parse(o.body); return { status: 201, body: { id: 'rec-1', ...recordBody } }; }
    return { status: 200, body: [] };
  });
  out = await reminders.notifyNewResult({ id: 'MIA-2026-0001', name: 'Aisha', email: 'aisha@example.com' }, { id: 'res1', subject: 'Tawheed' });
  ok(out.status === 'not-configured', 'missing API key -> skipped, not silently dropped', out);
  ok(recordBody && recordBody.status === 'skipped', 'skip is recorded in portal_reminders', recordBody);
  ok(recordBody && recordBody.result_id === 'res1', 'reminder is tied to the result');

  // Configured: a real send is attempted and marked sent.
  process.env.RESEND_API_KEY = 'test-key';
  let sentTo = null;
  route('api.resend.com/emails', (u, o) => {
    const b = JSON.parse(o.body);
    sentTo = b.to && b.to[0];
    return { status: 200, body: { id: 'msg_123' } };
  });
  let patched = null;
  route('portal_reminders', (u, o) => {
    if (o.method === 'POST') return { status: 201, body: { id: 'rec-2' } };
    if (o.method === 'PATCH') { patched = JSON.parse(o.body); return { status: 200, body: [] }; }
    return { status: 200, body: [] };
  });
  out = await reminders.notifyNewResult({ id: 'MIA-2026-0001', name: 'Aisha', email: 'aisha@example.com' }, { id: 'res1', subject: 'Tawheed', score: 82, grade: 'A' });
  ok(out.status === 'sent', 'reminder sent when configured', out);
  ok(sentTo === 'aisha@example.com', 'sent to the student address');
  ok(patched && patched.status === 'sent' && patched.provider_id === 'msg_123', 'provider id recorded', patched);

  // Duplicate claim: the unique index refuses, so no second email goes out.
  route('portal_reminders', () => ({ status: 409, body: { code: '23505', message: 'duplicate key' } }));
  out = await reminders.notifyNewResult({ id: 'MIA-2026-0001', name: 'Aisha', email: 'aisha@example.com' }, { id: 'res1', subject: 'Tawheed' });
  ok(out.status === 'already-sent', 'same result is never emailed twice', out);

  // Provider rejects: recorded as failed, and the caller is told.
  route('portal_reminders', (u, o) => {
    if (o.method === 'POST') return { status: 201, body: { id: 'rec-3' } };
    return { status: 200, body: [] };
  });
  route('api.resend.com/emails', () => ({ status: 422, body: { message: 'Invalid from address' } }));
  let failPatch = null;
  route('portal_reminders', (u, o) => {
    if (o.method === 'POST') return { status: 201, body: { id: 'rec-3' } };
    if (o.method === 'PATCH') { failPatch = JSON.parse(o.body); return { status: 200, body: [] }; }
    return { status: 200, body: [] };
  });
  out = await reminders.notifyNewResult({ id: 'MIA-2026-0001', name: 'Aisha', email: 'aisha@example.com' }, { id: 'res2', subject: 'Fiqh' });
  ok(out.status === 'failed', 'provider rejection -> failed', out);
  ok(failPatch && failPatch.status === 'failed' && /Invalid from/.test(failPatch.error), 'failure reason recorded', failPatch);

  delete process.env.RESEND_API_KEY;

  console.log('\n=== result save is not broken by email problems ===');
  // A student WITH an email, saved while the mail provider is unreachable.
  route('portal_students', () => ({ status: 200, body: [
    { id: 'MIA-2026-0001', name: 'Aisha Bello', email: 'aisha@example.com' },
  ] }));
  route('portal_results', () => ({ status: 201, body: {
    id: 'res-9', student_id: 'MIA-2026-0001', student_name: 'Aisha Bello',
    session: '2026/2027', term: 'First Term', class_name: 'Primary 5',
    subject: 'Tawheed', examination: 'CBT', score: 80, grade: 'A',
  } }));
  route('portal_reminders', () => ({ status: 201, body: { id: 'rec-9' } }));
  process.env.RESEND_API_KEY = 'test-key';
  route('api.resend.com/emails', () => ({ status: 500, body: { message: 'provider down' } }));
  r = await call(handleResults, { method: 'POST', token: staffToken(), body: {
    studentId: 'MIA-2026-0001', session: '2026/2027', term: 'First Term',
    className: 'Primary 5', subject: 'Tawheed', totalQuestions: 10, correctAnswers: 8,
  } });
  ok(r.statusCode === 201, 'result still saves when the email provider fails', r.payload);
  ok(r.payload.reminder === 'failed', 'the failure is reported, not hidden', r.payload.reminder);

  // Same save with the provider working.
  route('api.resend.com/emails', () => ({ status: 200, body: { id: 'msg_x' } }));
  r = await call(handleResults, { method: 'POST', token: staffToken(), body: {
    studentId: 'MIA-2026-0001', session: '2026/2027', term: 'First Term',
    className: 'Primary 5', subject: 'Fiqh', totalQuestions: 10, correctAnswers: 9,
  } });
  ok(r.statusCode === 201 && r.payload.reminder === 'sent', 'reminder reported as sent', r.payload.reminder);
  delete process.env.RESEND_API_KEY;

  console.log('\n' + '-'.repeat(46));
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exitCode = fail ? 1 : 0;
}

main().catch(e => { console.error('ABORTED', e); process.exitCode = 1; });
