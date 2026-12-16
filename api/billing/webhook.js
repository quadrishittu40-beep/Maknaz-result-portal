// POST /api/billing/webhook  (Paystack)
//
// Receives Paystack events. Two safety rules:
//
//   1. charge events are settled through Paystack's verify API, so a
//      forged event cannot activate a subscription that was not really
//      paid. Activation is idempotent (portal_payments.status = 'paid' is
//      only ever applied once).
//   2. every other event type must carry a valid x-paystack-signature,
//      otherwise it is refused with 401. Signature checking uses the raw
//      request body when the runtime exposes it (see _billing.rawBodyOf).
const lib = require('../_lib');
const billing = require('../_billing');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'POST') return lib.fail(res, 405, 'Method not allowed');

  try {
    const raw = billing.rawBodyOf(req);
    const header = String(req.headers['x-paystack-signature'] || '');
    const sigOk = billing.verifyWebhookSignature(raw, header);

    const body = await lib.readBody(req);
    const event = String(body.event || '');
    const data = body.data || {};

    if (event === 'charge.success' || event === 'transaction.success') {
      // Safe without a signature: the verify API is the source of truth.
      const reference = String(data.reference || '');
      if (!reference) return lib.send(res, 200, { message: 'ignored: no reference' });

      const payments = await lib.sb(
        'portal_payments?select=*&reference=eq.' + encodeURIComponent(reference)
      );
      const payment = (Array.isArray(payments) && payments[0]) || null;
      if (!payment) return lib.send(res, 200, { message: 'ignored: unknown reference' });

      const tx = await billing.paystackVerify(reference);
      const ok = tx && tx.status === 'success' && Number(tx.amount) >= Number(payment.amount_kobo);
      if (!ok) return lib.send(res, 200, { message: 'ignored: not confirmed by Paystack' });

      const applied = await billing.applyPaidPayment(payment, tx);
      return lib.send(res, 200, {
        message: applied.payment ? 'already settled' : 'subscription activated',
      });
    }

    if (!sigOk) {
      return lib.fail(res, 401, 'Invalid webhook signature.');
    }

    if (event === 'invoice.payment_failed' || event === 'subscription.disable') {
      const reference = String(data.reference || (data.transaction && data.transaction.reference) || '');
      let schoolId = null;
      if (reference) {
        const payments = await lib.sb(
          'portal_payments?select=school_id&reference=eq.' + encodeURIComponent(reference)
        );
        const payment = (Array.isArray(payments) && payments[0]) || null;
        schoolId = payment ? payment.school_id : null;
      }
      if (!schoolId && data.metadata && data.metadata.school_id) {
        schoolId = String(data.metadata.school_id);
      }
      if (schoolId) {
        await lib.sb('portal_subscriptions?school_id=eq.' + encodeURIComponent(schoolId), {
          method: 'PATCH',
          body: { status: 'past_due', updated_at: new Date().toISOString() },
        });
        return lib.send(res, 200, { message: 'marked past_due' });
      }
      return lib.send(res, 200, { message: 'ignored: no matching school' });
    }

    // Anything else (invoice.create, subscription.create, ...) is acknowledged
    // so Paystack stops retrying, but nothing is changed.
    return lib.send(res, 200, { message: 'ignored: ' + (event || 'unknown event') });
  } catch (err) {
    console.error('billing/webhook failed:', err);
    return lib.fail(res, 500, 'Webhook processing failed.');
  }
};
