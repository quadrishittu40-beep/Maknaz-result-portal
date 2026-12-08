// /api/students/:id/:action   where action is "promote" or "graduate"  (staff)
const lib = require('../_lib');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return lib.send(res, 204, {});
  if (req.method !== 'PUT' && req.method !== 'POST') {
    return lib.fail(res, 405, 'Method not allowed');
  }
  if (!lib.requireStaff(req, res)) return;

  try {
    const parts = [].concat(req.query.path || []);
    const id = String(parts[0] || '').trim().toUpperCase();
    const action = String(parts[1] || '').trim().toLowerCase();

    if (!id) return lib.fail(res, 400, 'Student ID is required.');

    const body = await lib.readBody(req);

    if (action === 'promote') {
      const className = String(body.className || '').trim();
      const session = String(body.session || '').trim();
      if (!className) return lib.fail(res, 400, 'New class is required.');
      if (!session) return lib.fail(res, 400, 'New session is required.');

      const updated = await lib.sb(
        'portal_students?id=eq.' + encodeURIComponent(id),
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
      const updated = await lib.sb(
        'portal_students?id=eq.' + encodeURIComponent(id),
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
