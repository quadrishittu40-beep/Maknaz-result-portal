/* report.html — printable term report card with class position.
 *
 * Talks to:
 *   GET /api/me       school name + session check
 *   GET /api/students the school's students
 *   GET /api/results  the school's results (position computed client-side)
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const SESSION_KEY = "msp.session";

  let token = "";
  let students = [];
  let results = [];

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showMessage(text, ok) {
    const el = $("reportMessage");
    el.className = "message " + (ok ? "successmsg" : "error");
    el.textContent = text;
    el.classList.remove("hidden");
  }

  async function api(method, url) {
    const headers = {};
    if (token) headers.Authorization = "Bearer " + token;
    let res;
    try {
      res = await fetch((window.API_BASE || "") + url, { method, headers });
    } catch (e) {
      throw new Error("Could not reach the server. Check your internet connection and try again.");
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON */ }
    if (!res.ok) throw new Error((data && data.message) || ("Request failed (" + res.status + ")"));
    return data;
  }

  function gradeForScore(score) {
    const s = Number(score);
    if (!isFinite(s)) return "F";
    if (s >= 70) return "A";
    if (s >= 60) return "B";
    if (s >= 50) return "C";
    if (s >= 45) return "D";
    if (s >= 40) return "E";
    return "F";
  }

  function fillSelect(sel, values, selected) {
    sel.innerHTML = values.map(function (v) {
      return '<option value="' + esc(v) + '"' + (v === selected ? " selected" : "") + ">" + esc(v) + "</option>";
    }).join("");
  }

  function studentById(id) {
    return students.find(function (s) { return s.id === id; }) || null;
  }

  // ---------------------------------------------------------------- build

  function build() {
    const studentId = $("pickStudent").value;
    const session = $("pickSession").value;
    const term = $("pickTerm").value;
    const student = studentById(studentId);

    if (!student || !session || !term) {
      showMessage("Choose a student, session and term first.", false);
      return;
    }

    // This student's rows for the term, one per subject (latest wins).
    const bySubject = {};
    results
      .filter(function (r) { return r.studentId === studentId && r.session === session && r.term === term; })
      .forEach(function (r) { bySubject[r.subject] = r; });
    const rows = Object.keys(bySubject).sort().map(function (k) { return bySubject[k]; });

    if (!rows.length) {
      showMessage("No results recorded for this student in that term yet.", false);
      return;
    }

    // Class position: average per student across the same class/term.
    const totals = {};
    results
      .filter(function (r) { return r.session === session && r.term === term && r.className === rows[0].className; })
      .forEach(function (r) {
        const t = totals[r.studentId] || (totals[r.studentId] = { sum: 0, n: 0 });
        t.sum += Number(r.score);
        t.n += 1;
      });
    const ranked = Object.keys(totals).map(function (id) {
      return { id: id, avg: totals[id].sum / totals[id].n };
    }).sort(function (a, b) { return b.avg - a.avg; });
    const position = ranked.findIndex(function (r) { return r.id === studentId; }) + 1;

    // Render.
    $("reportSchool").textContent = ($("reportSchool").dataset.name || "").toUpperCase();
    $("metaName").textContent = student.name;
    $("metaId").textContent = student.id;
    $("metaClass").textContent = rows[0].className;
    $("metaSession").textContent = session;
    $("metaTerm").textContent = term;
    $("metaGuardian").textContent = student.guardian || "—";

    $("reportRows").innerHTML = rows.map(function (r) {
      return (
        "<tr><td>" + esc(r.subject) + "</td><td>" + esc(r.examination || "—") +
        "</td><td>" + esc(r.score) + "</td><td>" + esc(r.grade) + "</td></tr>"
      );
    }).join("");

    const total = rows.reduce(function (s, r) { return s + Number(r.score); }, 0);
    const avg = Math.round((total / rows.length) * 100) / 100;
    $("sumSubjects").textContent = rows.length;
    $("sumTotal").textContent = total;
    $("sumAverage").textContent = avg;
    $("sumGrade").textContent = gradeForScore(avg);
    $("sumPosition").textContent = position > 0
      ? position + " of " + ranked.length
      : "—";
    $("printDate").textContent = new Date().toLocaleDateString();

    showMessage("Report card ready — use Print / Save as PDF.", true);
  }

  // ---------------------------------------------------------------- init

  document.addEventListener("DOMContentLoaded", async function () {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      if (!saved || !saved.token) throw new Error("Please sign in on the portal first.");
      token = saved.token;

      const me = await api("GET", "/api/me");
      $("reportSchool").textContent = ((me.school && me.school.name) || "SCHOOL").toUpperCase();
      $("reportSchool").dataset.name = (me.school && me.school.name) || "SCHOOL";

      students = (await api("GET", "/api/students")) || [];
      results = (await api("GET", "/api/results")) || [];

      // Student picker (honours ?student=ID).
      const wanted = new URLSearchParams(location.search).get("student");
      $("pickStudent").innerHTML = students.map(function (s) {
        return '<option value="' + esc(s.id) + '"' + (s.id === wanted ? " selected" : "") + ">" +
          esc(s.name) + " (" + esc(s.id) + ")</option>";
      }).join("");

      // Session / term pickers from available results.
      const sessions = Array.from(new Set(results.map(function (r) { return r.session; }))).sort();
      const terms = Array.from(new Set(results.map(function (r) { return r.term; })));
      fillSelect($("pickSession"), sessions.length ? sessions : [""], sessions[0]);
      fillSelect($("pickTerm"), terms.length ? terms : [""], terms[0]);

      $("buildBtn").addEventListener("click", build);
      $("printBtn").addEventListener("click", function () {
        build();
        window.print();
      });

      // Build straight away when we know which student was requested.
      if (wanted && studentById(wanted) && sessions.length && terms.length) build();
    } catch (e) {
      showMessage(e.message, false);
    }
  });
})();
