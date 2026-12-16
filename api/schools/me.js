// GET /api/schools/me  (staff)
//
// The signed-in staff member's school, subscription state and usage —
// everything the billing page needs to render without extra round trips.
// Legacy staff (no school in their token) get school: null.
const lib = require('../_lib');
const billing = require('../_billing');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'GET') return lib.fail(res, 405, 'Method not allowed');

  const user = lib.requireStaff(req, res);
  if (!user) return;

  try {
    if (!user.school) {
      return lib.send(res, 200, {
        school: null,
        subscription: null,
        usage: null,
        message: 'This account is not attached to a school yet.',
      });
    }

    const schools = await lib.sb(
      'portal_schools?select=*&id=eq.' + encodeURIComponent(user.school)
    );
    const school = (Array.isArray(schools) && schools[0]) || null;
    if (!school) return lib.fail(res, 404, 'School not found.');

    const sub = await billing.subscriptionFor(user.school);
    const state = billing.subscriptionState(sub);
    const plan = billing.planFor(sub && sub.plan) || billing.PLANS.starter;

    const students = await lib.sb(
      'portal_students?select=id&school_id=eq.' + encodeURIComponent(user.school)
    );

    return lib.send(res, 200, {
      school: {
        id: school.id,
        name: school.name,
        slug: school.slug,
        address: school.address || '',
        phone: school.phone || '',
        email: school.email || '',
        createdAt: school.created_at,
      },
      subscription: sub
        ? {
            plan: sub.plan,
            status: sub.status,
            state: state.state,
            allowed: state.allowed,
            trialEndsAt: sub.trial_ends_at,
            currentPeriodEnd: sub.current_period_end,
            amountKobo: sub.amount_kobo,
          }
        : null,
      plan: billing.publicPlan(plan),
      usage: {
        students: Array.isArray(students) ? students.length : 0,
        maxStudents: plan.maxStudents === Infinity ? null : plan.maxStudents,
      },
    });
  } catch (err) {
    console.error('schools/me failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(res, status, status === 500 ? 'Could not load the school. Try again.' : err.message);
  }
};
