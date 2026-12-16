/* signup.html — pricing + school registration.
 *
 * Talks to:
 *   GET  /api/billing/plans      public pricing table
 *   POST /api/schools/register   create school + administrator + free trial
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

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
      throw new Error((data && data.message) || ("Request failed (" + res.status + ")"));
    }
    return data;
  }

  // ------------------------------------------------------------------ plans

  function planCard(p) {
    return (
      '<div class="price-card' + (p.key === "growth" ? " featured" : "") + '">' +
      (p.key === "growth" ? '<div class="plan-badge">Most popular</div>' : "") +
      "<h3>" + esc(p.name) + "</h3>" +
      '<div class="price-amount">' + esc(p.priceLabel) + "</div>" +
      '<div class="price-term">per school / term</div>' +
      "<p>" + esc(p.blurb) + "</p>" +
      '<ul class="feature-list">' +
      "<li>Results &amp; automatic grading</li>" +
      "<li>PDF report cards</li>" +
      "<li>Student &amp; staff portals</li>" +
      "<li>Result email reminders</li>" +
      "</ul></div>"
    );
  }

  async function loadPlans() {
    try {
      const data = await api("GET", "/api/billing/plans");
      $("planGrid").innerHTML = (data.plans || []).map(planCard).join("");
    } catch (e) {
      $("planGrid").innerHTML =
        '<p class="error">Could not load pricing right now. You can still register below.</p>';
    }
  }

  // ------------------------------------------------------------------ signup

  async function submitSignup(ev) {
    ev.preventDefault();
    const msg = $("signupMessage");
    const btn = document.querySelector("#signupForm button");
    if (btn) { btn.disabled = true; btn.textContent = "CREATING..."; }

    try {
      const out = await api("POST", "/api/schools/register", {
        schoolName: $("schoolName").value.trim(),
        name: $("adminName").value.trim(),
        email: $("adminEmail").value.trim(),
        password: $("adminPassword").value,
        phone: $("schoolPhone").value.trim(),
        address: $("schoolAddress").value.trim(),
      });

      // Hand the session to the billing page so the admin lands there
      // already signed in.
      try {
        sessionStorage.setItem("maknaz.billing.session", JSON.stringify({
          token: out.token,
          name: out.name,
          email: out.email,
          role: out.role,
          schoolId: out.school ? out.school.id : null,
        }));
      } catch (e) { /* private mode — not fatal */ }

      $("createdSchool").textContent = out.school ? out.school.name : "";
      $("createdAdmin").textContent = out.name;
      $("createdTrial").textContent =
        out.subscription && out.subscription.trialEndsAt
          ? "until " + new Date(out.subscription.trialEndsAt).toLocaleDateString()
          : "30 days";
      $("signupForm").closest(".card").classList.add("hidden");
      $("signupSuccess").classList.remove("hidden");
      window.scrollTo(0, 0);
    } catch (e) {
      showMessage(msg, e.message, false);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = " CREATE MY SCHOOL "; }
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadPlans();
    const form = $("signupForm");
    if (form) form.addEventListener("submit", submitSignup);
  });
})();
