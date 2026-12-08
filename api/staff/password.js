// /api/staff/password
//   POST { currentPassword, newPassword } -> change your own password
//
// Anyone signed in may change their own password. The current password is
// re-verified against Supabase Auth first, so a stolen session token alone
// cannot be used to lock the real owner out of their account.
const lib = require('../_lib');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'POST') return lib.fail(res, 405, 'Method not allowed');

  const user = lib.currentUser(req);
  if (!user) {
    return lib.fail(res, 401, 'Your session has expired. Please sign in again.');
  }

  try {
    const body = await lib.readBody(req);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');

    if (!currentPassword) {
      return lib.fail(res, 400, 'Enter your current password.');
    }
    if (newPassword.length < 6) {
      return lib.fail(res, 400, 'New password must be at least 6 characters.');
    }
    if (newPassword === currentPassword) {
      return lib.fail(res, 400, 'New password must be different from the current one.');
    }

    const account = await lib.authUserById(user.sub);
    const email = account && account.email;
    if (!email) {
      return lib.fail(res, 404, 'Your account could not be found.');
    }

    // Re-authenticate before allowing the change.
    const verified = await lib.authLogin(email, currentPassword);
    if (!verified) {
      return lib.fail(res, 401, 'Your current password is incorrect.');
    }

    await lib.authAdmin('users/' + user.sub, 'PUT', { password: newPassword });

    return lib.send(res, 200, {
      message: 'Password changed. Use the new password next time you sign in.',
    });
  } catch (err) {
    console.error('staff/password failed:', err);
    if (err.status === 502) return lib.fail(res, 502, err.message);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(
      res,
      status,
      status === 500 ? 'Could not change the password. Try again.' : err.message
    );
  }
};
