/* Maknaz Schools Portal — main app: login, dashboard, students, results.
 *
 * Talks to:
 *   GET  /api/billing/plans   public pricing (landing page)
 *   POST /api/login           staff sign-in
 *   GET  /api/me              school + subscription + usage
 *   GET  /api/students        the school's students
 *   POST /api/students        register a student
 *   GET  /api/results         the school's results
 *   POST /api/results         add a result (score & grade derived server-side)
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const SESSION_KEY = "msp.session";

  let token = "";
  let me = null;
  let allStudents = [];
  let allResults = [];

  // ---------------------------------------------------------------- helpers

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showMessage(el, text, ok) {
    if (!el) return;
    el.className = "message " + (ok ? "successmsg" : "error");
    el.textContent = text;
    el.classList.remove("hidden");
  }

  async function api(method, url, body) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
    let res;
    try {
      res = await fetch((window.API_BASE || "") + url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new Error("Could not reach the server. Check your internet connection and try again.");
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON */ }
    if (!res.ok) {
      const err = new Error((data && data.message) || ("Request failed (" + res.status + ")"));
      err.status = res.status;
      if (res.status === 401) { logout(); }
      throw err;
    }
    return data;
  }

  function saveSession() {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        token, name: me ? me.name : "", schoolName: me && me.school ? me.school.name : "",
      }));
    } catch (e) {}
  }

  function restoreSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved || !saved.token) return false;
      token = saved.token;
      return true;
    } catch (e) { return false; }
  }

  window.logout = function () {
    token = "";
    me = null;
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    location.href = "index.html";
  };

  window.backHome = function () {
    $("loginPage").classList.add("hidden");
    $("landing").classList.remove("hidden");
    window.scrollTo(0, 0);
  };

  window.showLogin = function () {
    $("landing").classList.add("hidden");
    $("loginPage").classList.remove("hidden");
    window.scrollTo(0, 0);
  };

  window.dashSection = function (id) {
    document.querySelectorAll("#dashboard .section").forEach(function (s) {
      s.classList.toggle("active", s.id === id);
    });
    window.scrollTo(0, 0);
  };

  // ---------------------------------------------------------------- landing

  function planCard(p) {
    return (
      '<div class="price-card' + (p.key === "growth" ? " featured" : "") + '">' +
      (p.key === "growth" ? '<div class="plan-badge">Most popular</div>' : "") +
      "<h3>" + esc(p.name) + "</h3>" +
      '<div class="price-amount">' + esc(p.priceLabel) + "</div>" +
      '<div class="price-term">per school / term</div>' +
      "<p>" + esc(p.blurb) + "</p></div>"
    );
  }

  async function loadLandingPlans() {
    try {
      const data = await api("GET", "/api/billing/plans");
      $("landingPlans").innerHTML = (data.plans || []).map(planCard).join("");
    } catch (e) {
      $("landingPlans").innerHTML = '<p class="error">Could not load pricing right now.</p>';
    }
  }

  // ---------------------------------------------------------------- login

  async function submitLogin(ev) {
    ev.preventDefault();
    try {
      const out = await api("POST", "/api/login", {
        email: $("loginEmail").value.trim(),
        password: $("loginPassword").value,
      });
      token = out.token;
      me = { name: out.name, role: out.role, school: { name: out.schoolName || "" } };
      await enterDashboard();
    } catch (e) {
      showMessage($("loginMessage"), e.message, false);
    }
  }

  // ---------------------------------------------------------------- dashboard

  async function enterDashboard() {
    $("landing").classList.add("hidden");
    $("loginPage").classList.add("hidden");
    $("dashboard").classList.remove("hidden");

    me = await api("GET", "/api/me");
    saveSession();
    $("dashSchoolName").textContent = (me.school && me.school.name) || "SCHOOL PORTAL";
    $("dashStaffName").textContent = me.name || "";

    const sub = me.subscription;
    if (sub && (sub.state === "grace" || sub.state === "expired" || sub.state === "canceled")) {
      const banner = $("subBanner");
      banner.className = "message error";
      banner.innerHTML =
        "Your subscription has lapsed (" + esc(sub.state) + "). " +
        '<a href="billing.html">Renew on the billing page</a> to keep adding records.';
      banner.classList.remove("hidden");
    } else {
      $("subBanner").classList.add("hidden");
    }

    if (me.plan) $("statPlan").textContent = me.plan.name;
    await Promise.all([loadStudents(), loadResults()]);
  }

  async function loadStudents() {
    allStudents = (await api("GET", "/api/students")) || [];
    renderStudents();

    // Populate the "Add result" student dropdown.
    const sel = $("resultStudent");
    sel.innerHTML = '<option value=""> Select Student </option>' +
      allStudents.map(function (s) {
        return '<option value="' + esc(s.id) + '">' + esc(s.name) + " (" + esc(s.id) + ")</option>";
      }).join("");
  }

  function renderStudents(filter) {
    const q = (filter || "").trim().toLowerCase();
    const rows = allStudents.filter(function (s) {
      return !q || s.name.toLowerCase().indexOf(q) >= 0 || s.id.toLowerCase().indexOf(q) >= 0;
    });
    $("studentTable").innerHTML = rows.map(function (s) {
      return (
        "<tr><td>" + esc(s.id) + "</td><td>" + esc(s.name) + "</td><td>" + esc(s.className) +
        "</td><td>" + esc(s.session) + "</td><td>" + esc(s.status) +
        '</td><td><button class="secondary" onclick="openReport(\'' + esc(s.id) + "')\"> Report Card </button></td></tr>"
      );
    }).join("") || '<tr><td colspan="6" style="opacity:.6">No students yet. Register one to get started.</td></tr>';
  }

  window.openReport = function (studentId) {
    location.href = "report.html?student=" + encodeURIComponent(studentId);
  };

  async function loadResults() {
    allResults = (await api("GET", "/api/results")) || [];
    renderRecords();

    $("statStudents").textContent = allStudents.length;
    $("statResults").textContent = allResults.length;
    $("statActive").textContent = allStudents.filter(function (s) {
      return s.status === "Active";
    }).length;
  }

  function renderRecords(filter) {
    const q = (filter || "").trim().toLowerCase();
    const rows = allResults.filter(function (r) {
      return !q || [
        r.studentName, r.studentId, r.session, r.term, r.className, r.subject,
      ].join(" ").toLowerCase().indexOf(q) >= 0;
    });
    $("recordsTable").innerHTML = rows.map(function (r) {
      return (
        "<tr><td>" + esc(r.studentName) + "</td><td>" + esc(r.studentId) + "</td><td>" +
        esc(r.session) + "</td><td>" + esc(r.term) + "</td><td>" + esc(r.className) +
        "</td><td>" + esc(r.subject) + "</td><td>" + esc(r.score) + "</td><td>" + esc(r.grade) +
        "</td></tr>"
      );
    }).join("") || '<tr><td colspan="8" style="opacity:.6">No results recorded yet.</td></tr>';
  }

  // ---------------------------------------------------------------- forms

  async function submitStudent(ev) {
    ev.preventDefault();
    const msg = $("registerMsg");
    try {
      await api("POST", "/api/students", {
        name: $("studentName").value.trim(),
        dateOfBirth: $("dob").value,
        gender: $("gender").value,
        className: $("className").value.trim(),
        session: $("session").value.trim(),
        guardian: $("guardian").value.trim(),
        phone: $("phone").value.trim(),
      });
      showMessage(msg, "Student registered.", true);
      $("studentForm").reset();
      await loadStudents();
    } catch (e) {
      showMessage(msg, e.message, false);
    }
  }

  // Score preview: question counts take precedence, matching the server.
  window.scoreTyped = function () {
    const tq = Number($("totalQuestions").value);
    const ca = Number($("correctAnswers").value);
    if (tq > 0 && ca >= 0 && ca <= tq) {
      $("scorePreview").value = Math.round((ca / tq) * 100);
    }
  };

  async function submitResult(ev) {
    ev.preventDefault();
    const msg = $("resultMsg");
    try {
      const out = await api("POST", "/api/results", {
        studentId: $("resultStudent").value,
        session: $("resultSession").value.trim(),
        term: $("term").value,
        className: $("resultClass").value.trim(),
        subject: $("subject").value.trim(),
        examination: $("examination").value.trim(),
        totalQuestions: $("totalQuestions").value,
        correctAnswers: $("correctAnswers").value,
        score: $("scorePreview").value,
      });
      showMessage(
        msg,
        "Saved. " + out.result.subject + ": " + out.score + "% (grade " + out.grade + ")",
        true
      );
      $("resultForm").reset();
      await loadResults();
    } catch (e) {
      showMessage(msg, e.message, false);
    }
  }

  // ---------------------------------------------------------------- init

  document.addEventListener("DOMContentLoaded", async function () {
    loadLandingPlans();

    $("loginForm").addEventListener("submit", submitLogin);
    $("studentForm").addEventListener("submit", submitStudent);
    $("resultForm").addEventListener("submit", submitResult);

    $("totalQuestions").addEventListener("input", window.scoreTyped);
    $("correctAnswers").addEventListener("input", window.scoreTyped);

    $("studentSearch").addEventListener("input", function () {
      renderStudents(this.value);
    });
    $("recordSearch").addEventListener("input", function () {
      renderRecords(this.value);
    });

    if (restoreSession()) {
      try {
        await enterDashboard();
      } catch (e) {
        token = "";
        try { sessionStorage.removeItem(SESSION_KEY); } catch (e2) {}
        $("landing").classList.remove("hidden");
      }
    }
  });
})();
