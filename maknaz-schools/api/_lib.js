// Shared helpers for the Maknaz Schools Portal API (Vercel serverless
// functions). Dependency-free: uses the global fetch in the Node runtime,
// so there is no package.json / node_modules to deploy.
//
// This app is standalone. It never touches the private result portal's
// tables; everything lives in the msp_* tables created by
// supabase/migrations/001_maknaz_schools.sql.
//
// Environment variables (Vercel — Production + Preview):
//   SUPABASE_URL               https://<ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  service_role key  (server only, never shipped)
//   MSP_JWT_SECRET             long random string, e.g. `openssl rand -hex 32`

'use strict';

const crypto = require('crypto');

const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error('Server misconfigured: ' + name + ' is not set');
  return v;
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

// PostgREST query. `path` is e.g. 'msp_students?select=*&order=name'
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
    .createHmac('sha256', env('MSP_JWT_SECRET'))
    .update(payloadB64)
    .digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Minimal, self-contained HS256 JWT. Claims: sub (auth user id), r (role),
// school (school uuid). Every session is tied to one school.
function issueToken(claims) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify(Object.assign({}, claims, {
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
    iss: 'maknaz-schools',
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
  if (!claims || claims.iss !== 'maknaz-schools') return null;
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < now) return null;
  return claims;
}

function currentUser(req) {
  return verifyToken(bearer(req));
}

// Guard for endpoints that require a signed-in staff member of a school.
function requireStaff(req, res) {
  const user = currentUser(req);
  if (!user) {
    fail(res, 401, 'Your session has expired. Please sign in again.');
    return null;
  }
  if ((user.r !== 'admin' && user.r !== 'teacher') || !user.school) {
    fail(res, 403, 'Staff access only.');
    return null;
  }
  return user;
}

// Stricter guard for account and billing management.
function requireAdmin(req, res) {
  const user = currentUser(req);
  if (!user) {
    fail(res, 401, 'Your session has expired. Please sign in again.');
    return null;
  }
  if (user.r !== 'admin' || !user.school) {
    fail(res, 403, 'Administrator access only.');
    return null;
  }
  return user;
}

// ---------------------------------------------------------------- auth

// Supabase Auth (GoTrue) password grant.
//
// Returns the auth user on success, or null when Supabase says the
// credentials are wrong (400/401 - a normal "bad login").
//
// Anything else (5xx, rate limiting, a misconfigured key) is NOT a bad
// password and must not be reported as one; those cases throw 502.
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
      'The sign-in service is temporarily unavailable. Please try again in a moment.'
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

// ---------------------------------------------------------------- grades

// The academy's grading scale.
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

// DB row -> the shape the front-end expects.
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
    status: row.status || 'Active',
  };
}

function toResult(row) {
  if (!row) return null;
  return {
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name || '',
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
  authLogin,
  authAdmin,
  gradeForScore,
  toStudent,
  toResult,
  env,
};
