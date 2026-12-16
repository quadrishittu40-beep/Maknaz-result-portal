// GET /api/billing/plans  (public)
//
// The pricing table. Served from code (api/_billing.js) so the landing and
// billing pages always agree with what /api/billing/checkout charges.
const lib = require('../_lib');
const billing = require('../_billing');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'GET') return lib.fail(res, 405, 'Method not allowed');

  const plans = Object.keys(billing.PLANS).map(function (k) {
    return billing.publicPlan(billing.PLANS[k]);
  });
  return lib.send(res, 200, {
    plans,
    currency: 'NGN',
    billing: 'per school, per term',
    trialDays: billing.trialDays(),
    termDays: billing.termDays(),
  });
};
