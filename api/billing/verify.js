// GET /api/billing/verify?reference=mkb-...  (staff, admin)
//
// Settles a checkout after Paystack sends the browser back. The decision
// is never taken from the client: Paystack's verify endpoint is asked
// whether the transaction really succeeded and for how much. Idempotent —
// a reference that is already paid simply returns the current state.
const lib = require('../_lib');
const billing = require('../_billing');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'GET' && req.method !== 'POST') {
    return lib.fail(res, 405, 'Method not allowed');
  }

  const admin = lib.requireAdmin(req, res);
  if (!admin) return;

  try {
    const reference = String(
      (req.query && req.query.reference) ||
      (req.body && (await lib.readBody(req)).reference) ||
      ''
    ).trim();
    if (!reference) return lib.fail(res, 400, 'Payment reference is required.');

    const payments = await lib.sb(
      'portal_payments?select=*&reference=eq.' + encodeURIComponent(reference)
    );
    const payment = (Array.isArray(payments) && payments[0]) || null;
    if (!payment) return lib.fail(res, 404, 'Unknown payment reference.');
    if (payment.school_id !== admin.school) {
      return lib.fail(res, 403, 'That payment belongs to a different school.');
    }

    if (payment.status === 'paid') {
      // Already settled (webhook or a previous call) — do not double-extend.
      const sub0 = await billing.subscriptionFor(admin.school);
      return lib.send(res, 200, {
        status: 'paid',
        alreadyPaid: true,
        subscription: sub0,
      });
    }

    const tx = await billing.paystackVerify(reference);
    const ok = tx && tx.status === 'success' && Number(tx.amount) >= Number(payment.amount_kobo);
    if (!ok) {
      await lib.sb('portal_payments?id=eq.' + encodeURIComponent(payment.id), {
        method: 'PATCH',
        body: {
          status: tx && tx.status === 'failed' ? 'failed' : payment.status,
          channel: (tx && tx.channel) || payment.channel || null,
        },
      });
      return lib.send(res, 200, {
        status: (tx && tx.status) || 'pending',
        message:
          tx && tx.status === 'failed'
            ? 'The payment did not go through. You can try again.'
            : 'The payment is not confirmed yet. This page will settle it once Paystack confirms.',
        subscription: await billing.subscriptionFor(admin.school),
      });
    }

    const applied = await billing.applyPaidPayment(payment, tx);
    return lib.send(res, 200, {
      status: 'paid',
      alreadyPaid: applied.payment,
      subscription: applied.subscription,
    });
  } catch (err) {
    console.error('billing/verify failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(res, status, status === 500 ? 'Could not verify the payment. Try again.' : err.message);
  }
};
