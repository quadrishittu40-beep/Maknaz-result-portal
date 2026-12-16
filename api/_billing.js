// Shared billing helpers for the school SaaS layer (Vercel serverless
// functions). Everything is dependency-free like api/_lib.js.
//
// Environment variables (all optional — without PAYSTACK_SECRET_KEY the
// portal runs normally and /api/billing/checkout reports that payments are
// not configured yet):
//   PAYSTACK_SECRET_KEY   sk_... — server only, never shipped to the browser
//   BILLING_TRIAL_DAYS    free trial length for a new school (default 30)
//   BILLING_TERM_DAYS     paid term length (default 90)
//   PUBLIC_APP_URL        fallback origin for the Paystack callback URL
//
// Pricing. A flat price per school per term, tiered by school size. This
// sits inside the range Nigerian schools actually pay (₦25,000-₦130,000
// per term for comparable products).

'use strict';

const crypto = require('crypto');
const lib = require('./_lib');

function timingSafeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ------------------------------------------------------------------ plans

const PLANS = {
  starter: {
    key: 'starter',
    name: 'Starter',
    priceKobo: 30000 * 100, // ₦30,000 per term
    maxStudents: 150,
    blurb: 'For small schools — up to 150 students.',
  },
  growth: {
    key: 'growth',
    name: 'Growth',
    priceKobo: 60000 * 100, // ₦60,000 per term
    maxStudents: 500,
    blurb: 'For growing schools — up to 500 students.',
  },
  premium: {
    key: 'premium',
    name: 'Premium',
    priceKobo: 100000 * 100, // ₦100,000 per term
    maxStudents: Infinity,
    blurb: 'Unlimited students, priority support.',
  },
};

function planFor(key) {
  return PLANS[String(key || '').trim().toLowerCase()] || null;
}

function publicPlan(p) {
  return {
    key: p.key,
    name: p.name,
    priceKobo: p.priceKobo,
    priceLabel: '₦' + p.priceKobo / 100,
    maxStudents: p.maxStudents === Infinity ? null : p.maxStudents,
    blurb: p.blurb,
    termDays: termDays(),
    trialDays: trialDays(),
  };
}

function trialDays() {
  const n = Number(process.env.BILLING_TRIAL_DAYS);
  return isFinite(n) && n > 0 ? n : 30;
}

function termDays() {
  const n = Number(process.env.BILLING_TERM_DAYS);
  return isFinite(n) && n > 0 ? n : 90;
}

// ------------------------------------------------------------------ state

// Subscription state as the write endpoints see it.
//
//   trialing  free trial still running
//   active    paid, inside the current term
//   grace     paid term expired in the last 14 days (card retries etc.)
//   expired   no trial, no paid term (or grace ran out)
//   canceled  explicitly stopped
//   none      the school has no subscription row at all
function subscriptionState(sub, nowMs) {
  const now = nowMs || Date.now();
  if (!sub) return { state: 'none', allowed: false };

  const end = sub.current_period_end ? Date.parse(sub.current_period_end) : 0;
  const trialEnd = sub.trial_ends_at ? Date.parse(sub.trial_ends_at) : 0;

  if (sub.status === 'canceled') return { state: 'canceled', allowed: false };

  if (sub.status === 'trialing') {
    if (trialEnd && trialEnd < now) return { state: 'expired', allowed: false };
    return { state: 'trialing', allowed: true, endsAt: sub.trial_ends_at };
  }

  // trialing fallback for rows that never got a period end
  if (!end) {
    if (trialEnd && trialEnd > now) return { state: 'trialing', allowed: true, endsAt: sub.trial_ends_at };
    return { state: 'expired', allowed: false };
  }

  if (end >= now) return { state: 'active', allowed: true, endsAt: sub.current_period_end };

  const graceMs = 14 * 24 * 60 * 60 * 1000;
  if (end + graceMs >= now) return { state: 'grace', allowed: true, endsAt: sub.current_period_end };
  return { state: 'expired', allowed: false };
}

async function subscriptionFor(schoolId) {
  const rows = await lib.sb(
    'portal_subscriptions?select=*&school_id=eq.' + encodeURIComponent(schoolId)
  );
  return (Array.isArray(rows) && rows[0]) || null;
}

// Can this staff user's school write (register students, add results,
// manage staff)? Legacy staff (no school in their token) are always
// allowed: the original single-tenant deployment has no subscription and
// must keep working exactly as before.
async function writeAccess(user) {
  if (!user || !user.school) return { allowed: true };
  const sub = await subscriptionFor(user.school);
  const s = subscriptionState(sub);
  if (!s.allowed) {
    return {
      allowed: false,
      reason:
        'Your school\'s ' +
        (s.state === 'none' ? 'subscription is missing' : 'subscription (' + s.state + ')') +
        '. Renew it on the billing page to keep adding records.',
    };
  }
  return { allowed: true, state: s, subscription: sub };
}

// Guard for write endpoints. Fails the response and returns false when the
// school is not allowed to write.
async function requireWriteAccess(user, res) {
  const access = await writeAccess(user);
  if (!access.allowed) return lib.fail(res, 402, access.reason) || false;
  return access;
}

// Plan student limit for a school (trial uses the starter limit).
async function studentLimit(schoolId, sub) {
  const plan = planFor(sub && sub.plan) || PLANS.starter;
  return plan.maxStudents;
}

// PostgREST filter fragment that keeps rows inside the caller's tenancy.
// Staff with a school see only that school's rows; legacy staff (no
// school) see only unscoped rows.
function scopeFilter(user) {
  return user && user.school
    ? 'school_id=eq.' + encodeURIComponent(user.school)
    : 'school_id=is.null';
}

// The value to stamp on new rows.
function scopeValue(user) {
  return user && user.school ? user.school : null;
}

// ------------------------------------------------------------------ paystack

function paystackKey() {
  return process.env.PAYSTACK_SECRET_KEY || '';
}

function paystackConfigured() {
  return Boolean(paystackKey());
}

async function paystack(path, method, body) {
  const res = await fetch('https://api.paystack.co' + path, {
    method: method || 'GET',
    headers: {
      Authorization: 'Bearer ' + paystackKey(),
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = text; } }
  if (!res.ok) {
    const detail = (data && (data.message || data.msg)) || 'payment provider request failed';
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Start a Paystack transaction. Returns { authorization_url, reference }.
async function paystackInit({ email, amountKobo, reference, callbackUrl, metadata }) {
  const data = await paystack('/transaction/initialize', 'POST', {
    email,
    amount: amountKobo, // kobo
    reference,
    callback_url: callbackUrl || undefined,
    metadata: metadata || undefined,
  });
  return data && data.data ? data.data : null;
}

// Authoritative check with Paystack: used by both /api/billing/verify and
// the webhook, so a forged webhook cannot activate anything that was not
// really paid.
async function paystackVerify(reference) {
  const data = await paystack(
    '/transaction/verify/' + encodeURIComponent(reference),
    'GET'
  );
  return data && data.data ? data.data : null;
}

// x-paystack-signature = hex HMAC-SHA512 of the raw request body.
function verifyWebhookSignature(rawBody, header) {
  const key = paystackKey();
  if (!key || !header) return false;
  const expected = crypto
    .createHmac('sha512', key)
    .update(rawBody || '')
    .digest('hex');
  return timingSafeEqual(expected, String(header));
}

// Best-effort raw body. Vercel parses JSON before the handler runs, so the
// exact bytes are not always recoverable; charge events do not depend on
// this (they are confirmed through Paystack's verify API instead).
function rawBodyOf(req) {
  if (typeof req.rawBody === 'string' || Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return req.body;
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  return '';
}

// ------------------------------------------------------------------ activation

// Activate (or extend) a school's subscription from a paid payment row.
// Idempotent: a payment row already marked 'paid' is never applied twice.
async function applyPaidPayment(payment, tx) {
  const now = new Date();
  const alreadyPaid = payment.status === 'paid';

  if (!alreadyPaid) {
    await lib.sb('portal_payments?id=eq.' + encodeURIComponent(payment.id), {
      method: 'PATCH',
      body: {
        status: 'paid',
        channel: (tx && tx.channel) || payment.channel || null,
        paystack_payload: tx ? {
          reference: tx.reference,
          status: tx.status,
          channel: tx.channel,
          paid_at: tx.paid_at,
          amount: tx.amount,
          customer_code: tx.customer && tx.customer.customer_code,
        } : null,
        paid_at: now.toISOString(),
      },
    });
  }

  const sub = await subscriptionFor(payment.school_id);
  if (!sub) return { payment: alreadyPaid, subscription: null };

  if (!alreadyPaid) {
    const ms = termDays() * 24 * 60 * 60 * 1000;
    const currentEnd = sub.current_period_end ? Date.parse(sub.current_period_end) : 0;
    // Renewal extends the running term; a lapsed subscription restarts now.
    const base = sub.status === 'active' && currentEnd > now.getTime() ? currentEnd : now.getTime();
    const newEnd = new Date(base + ms);

    await lib.sb('portal_subscriptions?school_id=eq.' + encodeURIComponent(payment.school_id), {
      method: 'PATCH',
      body: {
        plan: payment.plan,
        status: 'active',
        current_period_end: newEnd.toISOString(),
        amount_kobo: payment.amount_kobo,
        paystack_customer_code:
          (tx && tx.customer && tx.customer.customer_code) || sub.paystack_customer_code || null,
        updated_at: now.toISOString(),
      },
    });
  }

  const updated = await subscriptionFor(payment.school_id);
  return { payment: alreadyPaid, subscription: updated };
}

module.exports = {
  PLANS,
  planFor,
  publicPlan,
  trialDays,
  termDays,
  subscriptionState,
  subscriptionFor,
  writeAccess,
  requireWriteAccess,
  studentLimit,
  scopeFilter,
  scopeValue,
  paystackConfigured,
  paystackInit,
  paystackVerify,
  verifyWebhookSignature,
  rawBodyOf,
  applyPaidPayment,
};
