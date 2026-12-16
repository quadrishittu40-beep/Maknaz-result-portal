// /api/staff
//   GET  -> list staff accounts                      (admin)
//   POST -> create a staff account { email, name,
//           password, role }                         (admin)
//
// Only admins may manage staff, so a teacher cannot promote themselves
// or create new administrators.
//
// Staff are scoped to the admin's school (see api/_billing.js): a school
// admin sees and creates only their own school's staff. Legacy admins (no
// school) keep the original behaviour.
const lib = require('./_lib');
const billing = require('./_billing');

// Roles that can sign in to the staff portal.
const STAFF_ROLES = ['admin', 'teacher'];

function normaliseRole(value) {
  const role = String(value || 'teacher').trim().toLowerCase();
  return STAFF_ROLES.indexOf(role) >= 0 ? role : null;
}

function validatePassword(password) {
  if (password.length < 6) {
    return 'Password must be at least 6 characters.';
  }
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});

  try {
    if (req.method === 'GET') {
      const admin = lib.requireAdmin(req, res);
      if (!admin) return;

      // School admins only see their own school's staff.
      let memberIds = null;
      if (admin.school) {
        const members = await lib.sb(
          'portal_school_members?select=user_id&school_id=eq.' + encodeURIComponent(admin.school)
        );
        memberIds = {};
        (members || []).forEach(function (m) { memberIds[m.user_id] = true; });
      }

      let accounts = await lib.sb(
        'mia_accounts?select=user_id,display_name,role&order=display_name.asc'
      );
      if (memberIds) {
        accounts = (accounts || []).filter(function (row) { return memberIds[row.user_id]; });
      }

      // Emails live in auth.users, not in mia_accounts. One extra call,
      // and a failure here must not hide the accounts themselves.
      let byId = {};
      try {
        const list = await lib.authAdmin('users?page=1&per_page=200', 'GET');
        const users = Array.isArray(list) ? list : (list && list.users) || [];
        users.forEach(function (u) {
          if (u && u.id) byId[u.id] = u.email || '';
        });
      } catch (err) {
        console.error('staff email lookup failed:', err.message);
      }

      const out = (accounts || []).map(function (row) {
        const account = lib.toStaffAccount(row);
        account.email = byId[row.user_id] || '';
        return account;
      });
      return lib.send(res, 200, out);
    }

    if (req.method === 'POST') {
      const admin = lib.requireAdmin(req, res);
      if (!admin) return;
      if (!(await billing.requireWriteAccess(admin, res))) return;

      const body = await lib.readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim();
      const password = String(body.password || '');
      const role = normaliseRole(body.role);

      if (!email) return lib.fail(res, 400, 'Email address is required.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return lib.fail(res, 400, 'Enter a valid email address.');
      }
      if (!name) return lib.fail(res, 400, 'Full name is required.');
      if (!role) {
        return lib.fail(res, 400, 'Role must be either admin or teacher.');
      }
      const pwProblem = validatePassword(password);
      if (pwProblem) return lib.fail(res, 400, pwProblem);

      // Create through the Admin API, never raw SQL: it applies the column
      // defaults GoTrue needs. A row inserted directly into auth.users with
      // NULL token columns makes every login fail with a 500 database error.
      let created;
      try {
        created = await lib.authAdmin('users', 'POST', {
          email,
          password,
          email_confirm: true,
          user_metadata: { portal: 'maknaz-staff' },
        });
      } catch (err) {
        if (err.status === 422 || err.status === 409) {
          return lib.fail(
            res,
            409,
            'An account with that email address already exists.'
          );
        }
        throw err;
      }

      if (!created || !created.id) {
        throw new Error('Could not create the account');
      }

      try {
        await lib.sb('mia_accounts', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: { user_id: created.id, display_name: name, role },
        });
        // Link the new staff member to the admin's school, if any.
        if (admin.school) {
          await lib.sb('portal_school_members', {
            method: 'POST',
            body: { school_id: admin.school, user_id: created.id, role },
          });
        }
      } catch (err) {
        // Do not leave an orphaned auth user that could log in with no role.
        await lib.sb('portal_school_members?user_id=eq.' + encodeURIComponent(created.id), {
          method: 'DELETE',
        }).catch(() => {});
        await lib.authAdmin('users/' + created.id, 'DELETE').catch(() => {});
        throw err;
      }

      return lib.send(res, 201, {
        account: { email, name, role, id: created.id },
      });
    }

    return lib.fail(res, 405, 'Method not allowed');
  } catch (err) {
    console.error('staff failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(
      res,
      status,
      status === 500 ? 'Could not complete the request. Try again.' : err.message
    );
  }
};
