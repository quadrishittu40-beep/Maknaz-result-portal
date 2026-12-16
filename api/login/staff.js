// POST /api/login/staff  { email, password }
const lib = require('../_lib');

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

    // 2. Confirm this user is staff, and get their display name.
    const accounts = await lib.sb(
      'mia_accounts?select=user_id,display_name,role&user_id=eq.' +
        encodeURIComponent(authUser.id)
    );
    const account = Array.isArray(accounts) ? accounts[0] : null;

    if (!account) {
      return lib.fail(
        res,
        403,
        'This account is not registered as staff. Ask an administrator to add it.'
      );
    }
    if (account.role !== 'admin' && account.role !== 'teacher') {
      return lib.fail(res, 403, 'Staff access only.');
    }

    // 3. Attach the school this staff member belongs to, if any. Staff with
    // a school only ever see their school's rows (see _billing.scopeFilter);
    // staff without one are the legacy single-tenant deployment.
    let schoolId = null;
    try {
      const members = await lib.sb(
        'portal_school_members?select=school_id&user_id=eq.' + encodeURIComponent(authUser.id)
      );
      const member = Array.isArray(members) ? members[0] : null;
      schoolId = member ? member.school_id : null;
    } catch (err) {
      console.error('login/staff school lookup failed:', err.message);
    }

    // 4. Issue our own session token.
    const token = lib.issueToken(
      schoolId
        ? { sub: authUser.id, r: account.role, school: schoolId }
        : { sub: authUser.id, r: account.role }
    );

    return lib.send(res, 200, {
      token,
      name: account.display_name || email,
      role: account.role,
      email,
      id: authUser.id,
      schoolId,
      expiresIn: lib.SESSION_TTL_SECONDS,
    });
  } catch (err) {
    console.error('login/staff failed:', err);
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
