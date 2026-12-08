// GET /api/me -> the signed-in student's own record and results.
// Staff tokens are rejected: use /api/students + /api/results for those.
const lib = require('./_lib');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'GET') return lib.fail(res, 405, 'Method not allowed');

  const user = lib.currentUser(req);
  if (!user) {
    return lib.fail(res, 401, 'Your session has expired. Please sign in again.');
  }

  try {
    // Students are scoped by the id baked into their token, never by a
    // query parameter, so one student cannot read another's results.
    if (user.r !== 'student' || !user.sid) {
      return lib.fail(res, 403, 'This endpoint is for students only.');
    }

    const students = await lib.sb(
      'portal_students?select=*&id=eq.' + encodeURIComponent(user.sid)
    );
    const student = Array.isArray(students) ? students[0] : null;
    if (!student) return lib.fail(res, 404, 'Student record not found.');

    const rows = await lib.sb(
      'portal_results?select=*&student_id=eq.' +
        encodeURIComponent(user.sid) +
        '&order=date.desc'
    );

    return lib.send(res, 200, {
      student: lib.toStudent(student),
      results: (rows || []).map(lib.toResult),
    });
  } catch (err) {
    console.error('me failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(res, status, status === 500 ? 'Could not load your results. Try again.' : err.message);
  }
};
