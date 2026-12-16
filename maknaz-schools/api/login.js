// POST /api/login  { email, password }
//
// Staff sign-in. The session is always tied to the school the staff
// member belongs to (msp_staff), so every later query is scoped to it.
const lib = require('./_lib');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'POST') return lib.fail(res, 405, 'Method not allowed');

  try {
    const body = await lib.readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email || !password) {
      return lib.fail(res, 400, 'Email and password are required.');
    }

    // 1. Verify the password with Supabase Auth.
    const authUser = await lib.authLogin(email, password);
    if (!authUser) {
      return lib.fail(res, 401, 'Incorrect email or password.');
    }

    // 2. Confirm this user is staff of a school on this app.
    const rows = await lib.sb(
      'msp_staff?select=user_id,display_name,role,school_id&user_id=eq.' +
        encodeURIComponent(authUser.id)
    );
    const staff = Array.isArray(rows) ? rows[0] : null;

    if (!staff) {
      return lib.fail(
        res,
        403,
        'This account is not registered on this portal. Ask your school administrator to add it.'
      );
    }

    // 3. Issue our own session token.
    const token = lib.issueToken({
      sub: authUser.id,
      r: staff.role,
      school: staff.school_id,
    });

    return lib.send(res, 200, {
      token,
      id: authUser.id,
      name: staff.display_name || email,
      role: staff.role,
      email,
      schoolId: staff.school_id,
      expiresIn: lib.SESSION_TTL_SECONDS,
    });
  } catch (err) {
    console.error('login failed:', err);
    // 502 means the auth service answered but failed; keep its message so
    // the user is not told to keep retrying a password that is correct.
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
