// POST /api/login/student  { studentId, password }
const lib = require('../_lib');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'POST') return lib.fail(res, 405, 'Method not allowed');

  try {
    const body = await lib.readBody(req);
    const studentId = String(body.studentId || '').trim().toUpperCase();
    const password = String(body.password || '');

    if (!studentId || !password) {
      return lib.fail(res, 400, 'Student ID and password are required.');
    }

    // 1. Confirm the student exists before touching auth, so unknown IDs and
    //    wrong passwords return the same message (no account enumeration).
    const rows = await lib.sb(
      'portal_students?select=*&id=eq.' + encodeURIComponent(studentId)
    );
    const student = Array.isArray(rows) ? rows[0] : null;

    if (!student || !student.auth_user_id) {
      return lib.fail(res, 401, 'Incorrect Student ID or password.');
    }

    // 2. Verify the password.
    const authUser = await lib.authLogin(lib.studentEmail(studentId), password);
    if (!authUser) {
      return lib.fail(res, 401, 'Incorrect Student ID or password.');
    }

    // 3. Issue a session token bound to this student.
    const token = lib.issueToken({ sub: student.auth_user_id, r: 'student', sid: student.id });

    return lib.send(res, 200, {
      token,
      student: lib.toStudent(student),
      expiresIn: lib.SESSION_TTL_SECONDS,
    });
  } catch (err) {
    console.error('login/student failed:', err);
    // 502 means the auth service answered but failed; keep its message so the
    // user is not told to keep retrying a password that is actually correct.
    if (err.status === 502) {
      return lib.fail(res, 502, err.message);
    }
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(
      res,
      status,
      status === 500 ? 'The server could not reach the database. Try again shortly.' : err.message
    );
  }
};
