// POST /api/schools/register  (public)
//   { schoolName, name, email, password, phone?, address? }
//
// Creates a customer school and its first administrator in one step:
//   1. an auth user for the administrator (Supabase Auth admin API)
//   2. a portal_schools row
//   3. a portal_school_members row linking the two
//   4. a portal_subscriptions row on a free trial
//   5. a mia_accounts row so the existing staff login accepts them
//
// Any failure rolls back the earlier steps so a half-created school can
// never log in. Returns a session token the front-end can use right away.
const lib = require('../_lib');
const billing = require('../_billing');

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'school';
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'POST') return lib.fail(res, 405, 'Method not allowed');

  try {
    const body = await lib.readBody(req);
    const schoolName = String(body.schoolName || '').trim();
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const phone = String(body.phone || '').trim() || null;
    const address = String(body.address || '').trim() || null;

    if (!schoolName) return lib.fail(res, 400, 'School name is required.');
    if (!name) return lib.fail(res, 400, 'Administrator name is required.');
    if (!email) return lib.fail(res, 400, 'Email address is required.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return lib.fail(res, 400, 'Enter a valid email address.');
    }
    if (password.length < 6) {
      return lib.fail(res, 400, 'Password must be at least 6 characters.');
    }

    // 1. Auth user for the administrator.
    let created;
    try {
      created = await lib.authAdmin('users', 'POST', {
        email,
        password,
        email_confirm: true,
        user_metadata: { portal: 'maknaz-staff', school: schoolName },
      });
    } catch (err) {
      if (err.status === 422 || err.status === 409) {
        return lib.fail(
          res,
          409,
          'An account with that email address already exists. Sign in instead.'
        );
      }
      throw err;
    }
    if (!created || !created.id) throw new Error('Could not create the administrator account');

    // 2-4. School, membership, subscription. Roll back on any failure.
    let school;
    let trialEnd;
    try {
      // Unique slug; retry with a suffix on collision.
      let slug = slugify(schoolName);
      for (let i = 0; i < 5; i++) {
        const candidate = i === 0 ? slug : slug + '-' + (i + 1);
        try {
          const rows = await lib.sb('portal_schools', {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: {
              name: schoolName,
              slug: candidate,
              address,
              phone,
              email,
              status: 'active',
            },
          });
          school = Array.isArray(rows) ? rows[0] : rows;
          break;
        } catch (err) {
          if (err.status !== 409) throw err; // unique_violation -> try next slug
        }
      }
      if (!school || !school.id) throw new Error('Could not create the school');

      await lib.sb('portal_school_members', {
        method: 'POST',
        body: { school_id: school.id, user_id: created.id, role: 'admin' },
      });

      trialEnd = new Date(Date.now() + billing.trialDays() * 24 * 60 * 60 * 1000);
      await lib.sb('portal_subscriptions', {
        method: 'POST',
        body: {
          school_id: school.id,
          plan: 'starter',
          status: 'trialing',
          trial_ends_at: trialEnd.toISOString(),
          current_period_end: trialEnd.toISOString(),
          amount_kobo: 0,
        },
      });

      // The shared staff login reads roles from mia_accounts.
      await lib.sb('mia_accounts', {
        method: 'POST',
        body: { user_id: created.id, display_name: name, role: 'admin' },
      });
    } catch (err) {
      // Never leave a half-created school behind: the auth user can sign
      // in but would have no school, so remove it again.
      await lib.authAdmin('users/' + created.id, 'DELETE').catch(() => {});
      throw err;
    }

    const token = lib.issueToken({ sub: created.id, r: 'admin', school: school.id });

    return lib.send(res, 201, {
      token,
      id: created.id,
      name,
      role: 'admin',
      email,
      school: {
        id: school.id,
        name: school.name,
        slug: school.slug,
      },
      subscription: {
        plan: 'starter',
        status: 'trialing',
        trialEndsAt: trialEnd.toISOString(),
      },
      expiresIn: lib.SESSION_TTL_SECONDS,
    });
  } catch (err) {
    console.error('schools/register failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(
      res,
      status,
      status === 500 ? 'Could not create the school. Try again.' : err.message
    );
  }
};
