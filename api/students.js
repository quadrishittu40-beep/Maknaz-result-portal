// /api/students
//   GET  -> list all students            (staff)
//   POST -> register a student           (staff)
//
// Rows are scoped to the staff member's school (see api/_billing.js):
// school staff only ever touch their own school's students, and writes are
// blocked when the school's subscription has lapsed.
const lib = require('./_lib');
const billing = require('./_billing');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  try {
    if (req.method === 'GET') {
      const staff = lib.requireStaff(req, res);
      if (!staff) return;
      const rows = await lib.sb(
        'portal_students?select=*&' + billing.scopeFilter(staff) + '&order=created_at.desc'
      );
      return lib.send(res, 200, (rows || []).map(lib.toStudent));
    }

    if (req.method === 'POST') {
      const staff = lib.requireStaff(req, res);
      if (!staff) return;
      if (!(await billing.requireWriteAccess(staff, res))) return;

      const body = await lib.readBody(req);
      const name = String(body.name || '').trim();
      const className = String(body.className || '').trim();
      const session = String(body.session || '').trim();
      const password = String(body.password || '');

      if (!name) return lib.fail(res, 400, 'Student name is required.');
      if (!className) return lib.fail(res, 400, 'Class is required.');
      if (!session) return lib.fail(res, 400, 'Session is required.');
      if (password.length < 6) {
        return lib.fail(res, 400, 'Student password must be at least 6 characters.');
      }

      const studentEmail = String(body.email || '').trim().toLowerCase();
      if (studentEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(studentEmail)) {
        return lib.fail(res, 400, 'Enter a valid email address, or leave it blank.');
      }

      // Plan limit: schools on a paid plan (or trial) cannot grow past it.
      if (staff.school) {
        const access = await billing.writeAccess(staff);
        const limit = await billing.studentLimit(staff.school, access.subscription);
        const existing = await lib.sb(
          'portal_students?select=id&school_id=eq.' + encodeURIComponent(staff.school)
        );
        const count = Array.isArray(existing) ? existing.length : 0;
        if (limit !== Infinity && count >= limit) {
          return lib.fail(
            res,
            402,
            'Your plan allows up to ' + limit + ' students. Upgrade on the billing page to add more.'
          );
        }
      }

      // Generate the id server-side so concurrent registrations cannot clash.
      const idRows = await lib.sb('rpc/portal_next_student_id', { method: 'POST', body: {} });
      const studentId = typeof idRows === 'string' ? idRows : idRows && idRows[0];
      if (!studentId) throw new Error('Could not generate a Student ID');

      // Create the auth user first; without it the student could never log in.
      const authUserId = await lib.ensureStudentAuthUser(
        lib.studentEmail(studentId),
        password
      );

      const inserted = await lib.sb('portal_students', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          id: studentId,
          auth_user_id: authUserId,
          name,
          date_of_birth: String(body.dateOfBirth || '').trim() || null,
          gender: String(body.gender || '').trim() || null,
          class_name: className,
          session,
          guardian: String(body.guardian || '').trim() || null,
          phone: String(body.phone || '').trim() || null,
          email: studentEmail || null,
          status: 'Active',
          school_id: billing.scopeValue(staff),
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
