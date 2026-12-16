// /api/results
//   GET  -> all results, joined with student names   (staff)
//   POST -> add a result                             (staff)
//
// Rows are scoped to the staff member's school (see api/_billing.js), and
// writes are blocked when the school's subscription has lapsed.
const lib = require('./_lib');
const billing = require('./_billing');
const reminders = require('./_reminders');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  try {
    if (req.method === 'GET') {
      const staff = lib.requireStaff(req, res);
      if (!staff) return;
      const rows = await lib.sb(
        'portal_results?select=*,portal_students(name,email)&' +
          billing.scopeFilter(staff) +
          '&order=date.desc'
      );
      return lib.send(
        res,
        200,
        (rows || []).map(function (r) {
          const withName = Object.assign({}, r, {
            student_name: r.portal_students ? r.portal_students.name : '',
            student_email: r.portal_students ? r.portal_students.email || '' : '',
          });
          delete withName.portal_students;
          return lib.toResult(withName);
        })
      );
    }

    if (req.method === 'POST') {
      const staff = lib.requireStaff(req, res);
      if (!staff) return;
      if (!(await billing.requireWriteAccess(staff, res))) return;

      const body = await lib.readBody(req);
      const studentId = String(body.studentId || '').trim().toUpperCase();
      const session = String(body.session || '').trim();
      const term = String(body.term || '').trim();
      const className = String(body.className || '').trim();
      const subject = String(body.subject || '').trim();
      const totalQuestions = body.totalQuestions === undefined || body.totalQuestions === ''
        ? null : Number(body.totalQuestions);
      const correctAnswers = body.correctAnswers === undefined || body.correctAnswers === ''
        ? null : Number(body.correctAnswers);

      if (!studentId) return lib.fail(res, 400, 'Please choose a student.');
      if (!session) return lib.fail(res, 400, 'Session is required.');
      if (!term) return lib.fail(res, 400, 'Term is required.');
      if (!className) return lib.fail(res, 400, 'Class is required.');
      if (!subject) return lib.fail(res, 400, 'Subject is required.');

      // Server is the single source of truth for the score and the grade.
      // The client may send a score, but it is only used when the question
      // counts are not supplied; the grade is always derived.
      let score;
      if (
        totalQuestions !== null && correctAnswers !== null &&
        isFinite(totalQuestions) && isFinite(correctAnswers) &&
        totalQuestions > 0 && correctAnswers >= 0 && correctAnswers <= totalQuestions
      ) {
        score = Math.round((correctAnswers / totalQuestions) * 100);
      } else {
        score = Number(body.score);
      }
      if (!isFinite(score) || score < 0 || score > 100) {
        return lib.fail(res, 400, 'Score must be between 0 and 100.');
      }
      score = Math.round(score * 100) / 100;

      // Confirm the student exists **inside the caller's scope** so one
      // school can never attach results to another school's students, and
      // grab the name and reminder address for the notification.
      const found = await lib.sb(
        'portal_students?select=id,name,email&id=eq.' + encodeURIComponent(studentId) +
          '&' + billing.scopeFilter(staff)
      );
      if (!Array.isArray(found) || !found.length) {
        return lib.fail(res, 404, 'That student could not be found.');
      }
      const studentRow = found[0];

      const inserted = await lib.sb('portal_results', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          student_id: studentId,
          session,
          term,
          class_name: className,
          subject,
          examination: String(body.examination || '').trim() || null,
          total_questions: totalQuestions,
          correct_answers: correctAnswers,
          score,
          grade: lib.gradeForScore(score),
          author_id: staff.sub,
          school_id: billing.scopeValue(staff),
        },
      });

      const row = Array.isArray(inserted) ? inserted[0] : inserted;

      // Email the student. Best-effort by design: the result is already
      // stored, so a mail problem must not turn a successful save into an
      // error the staff member would try to repeat.
      const saved = lib.toResult(row);
      let reminder = { status: 'not-attempted' };
      if (lib.emailRemindersEnabled()) {
        reminder = await reminders.notifyNewResult(
          { id: studentId, name: studentRow.name, email: studentRow.email || '' },
          saved
        );
      }

      return lib.send(res, 201, {
        result: saved,
        grade: row.grade,
        score,
        reminder: reminder.status,
      });
    }

    return lib.fail(res, 405, 'Method not allowed');
  } catch (err) {
    console.error('results failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(res, status, status === 500 ? 'Could not complete the request. Try again.' : err.message);
  }
};
