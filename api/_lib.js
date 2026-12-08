// Shared helpers for the portal API (Vercel serverless functions).
//
// Deliberately dependency-free: uses the global fetch in the Node runtime,
// so there is no package.json / node_modules to deploy.
//
// Environment variables required in Vercel (Production + Preview):
//   SUPABASE_URL               https://<ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  service_role key  (server only, never shipped)
//   PORTAL_JWT_SECRET          long random string, e.g. `openssl rand -hex 32`

'use strict';

const crypto = require('crypto');

const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error('Server misconfigured: ' + name + ' is not set');
  return v;
}

// Result reminder emails are on unless explicitly switched off. They stay a
// no-op until RESEND_API_KEY exists, so this flag only controls whether the
// hook runs at all.
function emailRemindersEnabled() {
  return String(process.env.EMAIL_REMINDERS_ENABLED || 'true').toLowerCase() !== 'false';
}

// ---------------------------------------------------------------- responses

function setBaseHeaders(res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function send(res, status, payload) {
  setBaseHeaders(res);
  res.status(status).send(JSON.stringify(payload));
}

function fail(res, status, message) {
  send(res, status, { message });
}

// ---------------------------------------------------------------- request

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) {
    try { return JSON.parse(req.body); } catch (e) { return {}; }
  }
  return {};
}

function bearer(req) {
  const raw = req.headers.authorization || req.headers.Authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(String(raw));
  return m ? m[1].trim() : '';
}

// ---------------------------------------------------------------- supabase

function sbHeaders(extra) {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  return Object.assign(
    {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
    },
    extra || {}
  );
}

// PostgREST query. `path` is e.g. 'portal_students?select=*&order=name'
async function sb(path, options) {
  const opts = options || {};
  const url = env('SUPABASE_URL').replace(/\/$/, '') + '/rest/v1/' + path;
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers: sbHeaders(opts.headers),
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = text; } }
  if (!res.ok) {
    const detail = data && data.message ? data.message : 'database request failed';
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------- sessions

function b64url(input) {
  return Buffer.from(input).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sign(payloadB64) {
  return crypto
    .createHmac('sha256', env('PORTAL_JWT_SECRET'))
    .update(payloadB64)
    .digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Minimal, self-contained HS256 JWT. Avoids adding a dependency for the
// single thing we need it for.
function issueToken(claims) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify(Object.assign({}, claims, {
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
    iss: 'maknaz-portal',
  })));
  return header + '.' + body + '.' + sign(header + '.' + body);
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, mac] = parts;
  if (!safeEqual(mac, sign(header + '.' + body))) return null;
  let claims;
  try {
    claims = JSON.parse(Buffer.from(body, 'base64').toString('utf8'));
  } catch (e) {
    return null;
  }
  if (!claims || claims.iss !== 'maknaz-portal') return null;
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < now) return null;
  return claims;
}

// Resolve the caller. Returns null when unauthenticated.
function currentUser(req) {
  return verifyToken(bearer(req));
}

// Guard for endpoints that require a signed-in staff member.
function requireStaff(req, res) {
  const user = currentUser(req);
  if (!user) {
    fail(res, 401, 'Your session has expired. Please sign in again.');
    return null;
  }
  if (user.r !== 'admin' && user.r !== 'teacher') {
    fail(res, 403, 'Staff access only.');
    return null;
  }
  return user;
}

// Stricter guard for account management: only admins may add staff or
// change another user's role.
function requireAdmin(req, res) {
  const user = currentUser(req);
  if (!user) {
    fail(res, 401, 'Your session has expired. Please sign in again.');
    return null;
  }
  if (user.r !== 'admin') {
    fail(res, 403, 'Administrator access only.');
    return null;
  }
  return user;
}

// ---------------------------------------------------------------- auth

// Supabase Auth (GoTrue) password grant. Used for staff email/password and
// for students, whose synthetic address is <student-id>@students.maknaz.local
const SYNTHETIC_DOMAIN = 'students.maknaz.local';

function studentEmail(studentId) {
  const clean = String(studentId || '').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return clean + '@' + SYNTHETIC_DOMAIN;
}

// Verify a password against Supabase Auth.
//
// Returns the auth user on success, or null when Supabase says the
// credentials are wrong (400/401 - a normal "bad login").
//
// Anything else (5xx, rate limiting, a misconfigured key) is NOT a bad
// password and must not be reported as one: doing so tells the user their
// password is wrong when the service is actually broken, and hides real
// outages. Those cases throw a 502 so the caller reports a server problem.
async function authLogin(email, password) {
  const url = env('SUPABASE_URL').replace(/\/$/, '') + '/auth/v1/token?grant_type=password';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: env('SUPABASE_SERVICE_ROLE_KEY'),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });

  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }

  if (res.status === 400 || res.status === 401) return null; // wrong credentials

  if (!res.ok) {
    const detail = (data && (data.msg || data.message || data.error_code)) || '';
    console.error('authLogin upstream failure:', res.status, detail);
    const err = new Error(
      "The sign-in service is temporarily unavailable. Please try again in a moment."
    );
    err.status = 502;
    throw err;
  }

  return data && data.user ? data.user : null;
}

async function authAdmin(path, method, body) {
  const url = env('SUPABASE_URL').replace(/\/$/, '') + '/auth/v1/admin/' + path;
  const res = await fetch(url, {
    method: method || 'GET',
    headers: sbHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = text; } }
  if (!res.ok) {
    const detail = (data && (data.msg || data.message)) || 'auth request failed';
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Fetch one auth user by id (used to look up the signed-in user's email).
async function authUserById(id) {
  try {
    return await authAdmin('users/' + encodeURIComponent(id), 'GET');
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

// Find or create the auth user backing a student, and return its id.
async function ensureStudentAuthUser(email, password) {
  try {
    const user = await authAdmin('users', 'POST', {
      email,
      password,
      email_confirm: true,
      user_metadata: { portal: 'maknaz-student' },
    });
    return user && user.id ? user.id : null;
  } catch (err) {
    if (err.status !== 422 && err.status !== 400) throw err;
    // Most likely "User already registered" - look it up instead.
    const list = await authAdmin('users?page=1&per_page=200', 'GET');
    const users = Array.isArray(list) ? list : (list && list.users) || [];
    const found = users.find(function (u) {
      return String(u.email || '').toLowerCase() === email.toLowerCase();
    });
    return found ? found.id : null;
  }
}

// ---------------------------------------------------------------- grades

// Mirrors the grading scale already used across the academy's portals.
function gradeForScore(score) {
  const s = Number(score);
  if (!isFinite(s)) return 'F';
  if (s >= 70) return 'A';
  if (s >= 60) return 'B';
  if (s >= 50) return 'C';
  if (s >= 45) return 'D';
  if (s >= 40) return 'E';
  return 'F';
}

// ---------------------------------------------------------------- shapes

// DB row -> the shape the front-end expects (a2.js / a4.js templates)
function toStudent(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    dateOfBirth: row.date_of_birth || '',
    gender: row.gender || '',
    className: row.class_name,
    session: row.session,
    guardian: row.guardian || '',
    phone: row.phone || '',
    email: row.email || '',
    status: row.status || 'Active',
  };
}

function toStaffAccount(row) {
  if (!row) return null;
  return {
    id: row.user_id,
    name: row.display_name || '',
    role: row.role,
  };
}

function toResult(row) {
  if (!row) return null;
  return {
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name || '',
    studentEmail: row.student_email || '',
    session: row.session,
    term: row.term,
    className: row.class_name,
    subject: row.subject,
    examination: row.examination || '',
    totalQuestions: row.total_questions,
    correctAnswers: row.correct_answers,
    score: Number(row.score),
    grade: row.grade,
    date: row.date,
  };
}

module.exports = {
  SESSION_TTL_SECONDS,
  SYNTHETIC_DOMAIN,
  send,
  fail,
  readBody,
  bearer,
  sb,
  issueToken,
  verifyToken,
  currentUser,
  requireStaff,
  requireAdmin,
  studentEmail,
  authLogin,
  authAdmin,
  authUserById,
  ensureStudentAuthUser,
  gradeForScore,
  emailRemindersEnabled,
  toStudent,
  toResult,
  toStaffAccount,
  env,
};
