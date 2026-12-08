// Result reminder emails.
//
// Sending is deliberately best-effort: a result that saved successfully must
// not fail because an email bounced. Every attempt is recorded in
// portal_reminders so staff can see what happened and a result is never
// announced twice.
//
// Provider: Resend, configured with RESEND_API_KEY. When that variable is not
// set, reminders are recorded as 'skipped' rather than silently lost - the
// portal keeps working exactly as before, just without emails.
'use strict';

const lib = require('./_lib');

const FROM = process.env.REMINDER_FROM || 'Maknazul \'Irfan Academy <onboarding@resend.dev>';
const PORTAL_URL = 'https://maknaz-result-portal.vercel.app';

function providerConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildEmail(student, result) {
  const name = student.name || 'Student';
  const first = String(name).split(' ')[0];
  const subject = 'New result published: ' + result.subject;

  const rows = [
    ['Subject', result.subject],
    ['Examination', result.examination || '-'],
    ['Session', result.session],
    ['Term', result.term],
    ['Score', result.score + '%'],
    ['Grade', result.grade],
  ];

  const table = rows.map(function (pair) {
    return (
      '<tr>' +
      '<td style="padding:6px 12px;color:#5b6b7c;font-size:14px;">' + escapeHtml(pair[0]) + '</td>' +
      '<td style="padding:6px 12px;font-weight:bold;color:#17212b;font-size:14px;">' + escapeHtml(pair[1]) + '</td>' +
      '</tr>'
    );
  }).join('');

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;">',
    '<div style="background:#043b72;color:white;padding:20px;text-align:center;">',
    '<h2 style="margin:0;font-size:19px;">MAKNAZUL &#39;IRFAN ACADEMY</h2>',
    '<p style="margin:6px 0 0;font-size:13px;opacity:.85;">Student Academic Records Portal</p>',
    '</div>',
    '<div style="padding:22px 20px;background:#ffffff;">',
    '<p style="font-size:15px;color:#17212b;">As-salamu alaykum ' + escapeHtml(first) + ',</p>',
    '<p style="font-size:15px;color:#17212b;">A new result has been added to your academic record.</p>',
    '<table style="border-collapse:collapse;width:100%;margin:16px 0;background:#f2f6fa;border-radius:8px;">',
    table,
    '</table>',
    '<p style="text-align:center;margin:24px 0;">',
    '<a href="' + PORTAL_URL + '" style="background:#043b72;color:white;text-decoration:none;',
    'padding:12px 26px;border-radius:8px;font-size:15px;display:inline-block;">',
    'View my results</a>',
    '</p>',
    '<p style="font-size:13px;color:#5b6b7c;">Sign in with your Student ID: <strong>' +
      escapeHtml(student.id) + '</strong></p>',
    '</div>',
    '<div style="padding:14px 20px;text-align:center;color:#8595a6;font-size:12px;">',
    'You receive this because an email address is on file for your record. ',
    'Ask the academy office to remove it if you would rather not get these.',
    '</div>',
    '</div>',
  ].join('');

  const text =
    'As-salamu alaykum ' + first + ',\n\n' +
    'A new result has been added to your academic record.\n\n' +
    rows.map(function (p) { return p[0] + ': ' + p[1]; }).join('\n') + '\n\n' +
    'View your results: ' + PORTAL_URL + '\n' +
    'Sign in with your Student ID: ' + student.id + '\n';

  return { subject, html, text };
}

async function record(entry) {
  try {
    const rows = await lib.sb('portal_reminders', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: entry,
    });
    return Array.isArray(rows) ? rows[0] : rows;
  } catch (err) {
    // A 409 here means the unique index already claimed this result.
    if (err.status === 409) return null;
    console.error('reminder record failed:', err.message);
    return null;
  }
}

async function send(email, student, result, existingId) {
  const mail = buildEmail(student, result);

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: FROM,
      to: [email],
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    }),
  });

  let data = null;
  const body = await res.text();
  if (body) { try { data = JSON.parse(body); } catch (e) { data = null; } }

  if (!res.ok) {
    const detail = (data && (data.message || data.name)) || ('HTTP ' + res.status);
    if (existingId) {
      await lib.sb('portal_reminders?id=eq.' + existingId, {
        method: 'PATCH',
        body: { status: 'failed', error: String(detail).slice(0, 400) },
      }).catch(function () {});
    }
    console.error('reminder send failed:', res.status, detail);
    return { sent: false, error: detail };
  }

  const providerId = (data && data.id) || null;
  if (existingId) {
    await lib.sb('portal_reminders?id=eq.' + existingId, {
      method: 'PATCH',
      body: { status: 'sent', provider_id: providerId, sent_at: new Date().toISOString() },
    }).catch(function () {});
  }
  return { sent: true, providerId };
}

// Called after a result is saved. Never throws: the result is already stored
// and must not be rolled back over an email problem.
async function notifyNewResult(student, result) {
  try {
    const email = student && student.email;
    if (!email) {
      // No address on file: nothing to do, and nothing to record per result.
      return { status: 'no-email' };
    }

    if (!providerConfigured()) {
      await record({
        student_id: student.id,
        result_id: result && result.id ? result.id : null,
        email,
        kind: 'new-result',
        status: 'skipped',
        error: 'RESEND_API_KEY is not configured',
      });
      return { status: 'not-configured' };
    }

    // Claim this result first. If the insert is retried, the unique index
    // rejects the second claim and we stop here instead of emailing twice.
    const claim = await record({
      student_id: student.id,
      result_id: result && result.id ? result.id : null,
      email,
      kind: 'new-result',
      status: 'pending',
    });
    if (!claim) return { status: 'already-sent' };

    const outcome = await send(email, student, result, claim.id);
    return { status: outcome.sent ? 'sent' : 'failed', error: outcome.error };
  } catch (err) {
    console.error('notifyNewResult failed:', err.message);
    return { status: 'error', error: err.message };
  }
}

module.exports = { notifyNewResult, providerConfigured, buildEmail, escapeHtml };
