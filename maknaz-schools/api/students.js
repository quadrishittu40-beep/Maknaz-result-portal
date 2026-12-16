// /api/students
//   GET  -> list the school's students          (staff)
//   POST -> register a student                  (staff)
//
// Every query is scoped to the staff member's school; writes are blocked
// when the school's subscription has lapsed and capped at the plan limit.
const lib = require('./_lib');
const billing = require('./_billing');

// Short prefix for student IDs, derived from the school slug.
function idPrefix(slug) {
  return String(slug || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) || 'SCH';
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  try {
    if (req.method === 'GET') {
      const staff = lib.requireStaff(req, res);
      if (!staff) return;
      const rows = await lib.sb(
        'msp_students?select=*&' + billing.scopeFilter(staff) + '&order=created_at.desc'
      );
      return lib.send(res, 200, (rows || []).map(lib.toStudent));
    }

    if (req.method === 'POST') {
      const staff = lib.requireStaff(req, res);
      if (!staff) return;
      const access = await billing.requireWriteAccess(staff, res);
      if (!access) return;

      const body = await lib.readBody(req);
      const name = String(body.name || '').trim();
      const className = String(body.className || '').trim();
      const session = String(body.session || '').trim();

      if (!name) return lib.fail(res, 400, 'Student name is required.');
      if (!className) return lib.fail(res, 400, 'Class is required.');
      if (!session) return lib.fail(res, 400, 'Session is required.');

      // Plan limit: schools cannot grow past their plan's student count.
      const limit = billing.studentLimit(access.subscription);
      const existing = await lib.sb(
        'msp_students?select=id&' + billing.scopeFilter(staff)
      );
      const count = Array.isArray(existing) ? existing.length : 0;
      if (limit !== Infinity && count >= limit) {
        return lib.fail(
          res,
          402,
          'Your plan allows up to ' + limit + ' students. Upgrade on the billing page to add more.'
        );
      }

      // Generate the id server-side so concurrent registrations cannot clash.
      const schools = await lib.sb(
        'msp_schools?select=slug&id=eq.' + encodeURIComponent(staff.school)
      );
      const school = (Array.isArray(schools) && schools[0]) || null;

      const idRows = await lib.sb('rpc/msp_next_student_id', {
        method: 'POST',
        body: { prefix: idPrefix(school ? school.slug : '') },
      });
      const studentId = typeof idRows === 'string' ? idRows : idRows && idRows[0];
      if (!studentId) throw new Error('Could not generate a Student ID');

      const inserted = await lib.sb('msp_students', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          id: studentId,
          school_id: billing.scopeValue(staff),
          name,
          date_of_birth: String(body.dateOfBirth || '').trim() || null,
          gender: String(body.gender || '').trim() || null,
          class_name: className,
          session,
          guardian: String(body.guardian || '').trim() || null,
          phone: String(body.phone || '').trim() || null,
          status: 'Active',
        },
      });

      const row = Array.isArray(inserted) ? inserted[0] : inserted;
      return lib.send(res, 201, { student: lib.toStudent(row) });
    }

    return lib.fail(res, 405, 'Method not allowed');
  } catch (err) {
    console.error('students failed:', err);
    if (err.status === 409) {
      return lib.fail(res, 409, 'That Student ID already exists. Try again.');
    }
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(res, status, status === 500 ? 'Could not complete the request. Try again.' : err.message);
  }
};
