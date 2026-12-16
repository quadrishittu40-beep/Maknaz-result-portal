// POST /api/billing/checkout  (staff, admin)
//   { plan: 'starter' | 'growth' | 'premium' }
//
// Starts a Paystack transaction for one term of the chosen plan and stores
// a pending portal_payments row. The browser is redirected to
// `authorization_url`; Paystack sends the user back to the callback URL
// (billing.html?reference=...), where /api/billing/verify settles it.
const lib = require('../_lib');
const billing = require('../_billing');

function callbackOrigin(req) {
  // Prefer the browser's own origin so previews and custom domains work;
  // PUBLIC_APP_URL is the fallback for weird clients.
  const origin = String(req.headers.origin || req.headers.referer || '')
    .replace(/\/+$/, '')
    .replace(/\/(billing|signup)\.html.*$/i, '');
  if (/^https?:\/\/[^\/]+$/.test(origin)) return origin;
  const fallback = String(process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
  return /^https?:\/\/[^\/]+$/.test(fallback) ? fallback : '';
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'POST') return lib.fail(res, 405, 'Method not allowed');

  const admin = lib.requireAdmin(req, res);
  if (!admin) return;

  try {
    if (!admin.school) {
      return lib.fail(res, 400, 'This account is not attached to a school, so there is nothing to bill.');
    }
    if (!billing.paystackConfigured()) {
      return lib.fail(
        res,
        503,
        'Payments are not configured yet. Set PAYSTACK_SECRET_KEY on the server, or contact support to activate your school.'
      );
    }

    const body = await lib.readBody(req);
    const plan = billing.planFor(body.plan);
    if (!plan) {
      return lib.fail(res, 400, 'Choose a valid plan: starter, growth or premium.');
    }

    const schools = await lib.sb(
      'portal_schools?select=*&id=eq.' + encodeURIComponent(admin.school)
    );
    const school = (Array.isArray(schools) && schools[0]) || null;
    if (!school) return lib.fail(res, 404, 'School not found.');

    // Reference is unique per attempt so retries never clash.
    const reference =
      'mkb-' + String(admin.school).replace(/-/g, '').slice(0, 8) + '-' +
      Date.now().toString(36) + '-' +
      require('crypto').randomBytes(3).toString('hex');

    await lib.sb('portal_payments', {
      method: 'POST',
      body: {
        school_id: admin.school,
        reference,
        plan: plan.key,
        amount_kobo: plan.priceKobo,
        status: 'pending',
      },
    });

    const origin = callbackOrigin(req);
    const tx = await billing.paystackInit({
      email: school.email || '',
      amountKobo: plan.priceKobo,
      reference,
      callbackUrl: origin ? origin + '/billing.html?reference=' + encodeURIComponent(reference) : undefined,
      metadata: { school_id: admin.school, school_name: school.name, plan: plan.key },
    });

    return lib.send(res, 200, {
      authorization_url: tx && tx.authorization_url,
      reference,
      amountKobo: plan.priceKobo,
      plan: plan.key,
    });
  } catch (err) {
    console.error('billing/checkout failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(res, status, status === 500 ? 'Could not start the payment. Try again.' : err.message);
  }
};
