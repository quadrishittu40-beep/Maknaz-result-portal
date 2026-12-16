// /api/students/:id/:action   where action is "promote" or "graduate"  (staff)
const lib = require('../_lib');
const billing = require('../_billing');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'PUT' && req.method !== 'POST') {
    return lib.fail(res, 405, 'Method not allowed');
  }
  const staff = lib.requireStaff(req, res);
  if (!staff) return;

  try {
    const parts = [].concat(req.query.path || []);
    const id = String(parts[0] || '').trim().toUpperCase();
    const action = String(parts[1] || '').trim().toLowerCase();

    if (!id) return lib.fail(res, 400, 'Student ID is required.');

    const body = await lib.readBody(req);

    // Scoped update: the filter means a school's staff can never touch a
    // student that belongs to another school (or to the legacy tenant).
    const scope = billing.scopeFilter(staff);

    if (action === 'promote') {
      if (!(await billing.requireWriteAccess(staff, res))) return;
      const className = String(body.className || '').trim();
      const session = String(body.session || '').trim();
      if (!className) return lib.fail(res, 400, 'New class is required.');
      if (!session) return lib.fail(res, 400, 'New session is required.');

      const updated = await lib.sb(
        'portal_students?id=eq.' + encodeURIComponent(id) + '&' + scope,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: { class_name: className, session },
        }
      );
      const row = Array.isArray(updated) ? updated[0] : null;
      if (!row) return lib.fail(res, 404, 'Student not found.');
      return lib.send(res, 200, { student: lib.toStudent(row) });
    }

    if (action === 'graduate') {
      if (!(await billing.requireWriteAccess(staff, res))) return;
      const updated = await lib.sb(
        'portal_students?id=eq.' + encodeURIComponent(id) + '&' + scope,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: { status: 'Graduated' },
        }
      );
      const row = Array.isArray(updated) ? updated[0] : null;
      if (!row) return lib.fail(res, 404, 'Student not found.');
      return lib.send(res, 200, { student: lib.toStudent(row) });
    }

    return lib.fail(res, 404, 'Unknown action.');
  } catch (err) {
    console.error('student action failed:', err);
    const status = err.status && err.status < 500 ? err.status : 500;
    return lib.fail(res, status, status === 500 ? 'Could not complete the request. Try again.' : err.message);
  }
};
