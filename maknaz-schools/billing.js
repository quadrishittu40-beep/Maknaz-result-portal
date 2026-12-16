/* billing.html — subscription overview, plan checkout and Paystack return.
 *
 * Talks to:
 *   POST /api/login            sign in as the school administrator
 *   GET  /api/me               school + subscription + usage
 *   GET  /api/billing/plans    public pricing table
 *   POST /api/billing/checkout start a Paystack transaction
 *   GET  /api/billing/verify   settle it after Paystack redirects back
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const SESSION_KEY = "msp.session";

  let token = "";
  let role = "";
  let plansData = null;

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
      throw err;
    }
    return data;
  }

  function saveSession(name, schoolName) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, name: name || "", schoolName: schoolName || "" }));
    } catch (e) {}
  }

  function restoreToken() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved || !saved.token) return false;
      token = saved.token;
      return true;
    } catch (e) { return false; }
  }

  // ---------------------------------------------------------------- plans

  function planCard(p) {
    const isAdmin = role === "admin";
    const button = isAdmin
      ? '<button class="success" data-plan="' + esc(p.key) + '"> PAY ' + esc(p.priceLabel) + " </button>"
      : '<p style="opacity:.7;font-size:13px">Only a school administrator can pay.</p>';
    return (
      '<div class="price-card' + (p.key === "growth" ? " featured" : "") + '">' +
      (p.key === "growth" ? '<div class="plan-badge">Most popular</div>' : "") +
      "<h3>" + esc(p.name) + "</h3>" +
      '<div class="price-amount">' + esc(p.priceLabel) + "</div>" +
      '<div class="price-term">per school / term</div>' +
      "<p>" + esc(p.blurb) + "</p>" +
      '<ul class="feature-list">' +
      "<li>Unlimited results &amp; grading</li>" +
      "<li>Printable report cards</li>" +
      "<li>Staff dashboard</li>" +
      "<li>Class positions</li>" +
      "</ul>" +
      button +
      "</div>"
    );
  }

  async function loadPlans() {
    try {
      plansData = await api("GET", "/api/billing/plans");
      renderPlans();
    } catch (e) {
      $("planGrid").innerHTML = '<p class="error">Could not load pricing right now.</p>';
    }
  }

  function renderPlans() {
    if (!plansData) return;
    $("planGrid").innerHTML = (plansData.plans || []).map(planCard).join("");
    $("planGrid").querySelectorAll("button[data-plan]").forEach(function (btn) {
      btn.addEventListener("click", function () { startCheckout(btn.getAttribute("data-plan")); });
    });
  }

  // ---------------------------------------------------------------- overview

  async function loadOverview() {
    const me = await api("GET", "/api/me");
    role = me.role || "";
    $("schoolName").textContent = (me.school && me.school.name) || "—";
    $("currentPlan").textContent = me.plan ? me.plan.name : "—";

    const sub = me.subscription;
    const stateLabels = {
      trialing: "Free trial", active: "Active", grace: "Expired (grace period)",
      expired: "Expired", canceled: "Canceled", none: "Not started",
    };
    $("currentStatus").textContent = sub ? (stateLabels[sub.state] || sub.status) : "Not started";

    if (sub && sub.currentPeriodEnd) {
      $("currentExpiry").textContent =
        (sub.state === "trialing" ? "Trial ends " : "Access until ") +
        new Date(sub.currentPeriodEnd).toLocaleDateString();
    } else {
      $("currentExpiry").textContent = "";
    }

    if (me.usage) {
      $("currentUsage").textContent =
        me.usage.students + " of " +
        (me.usage.maxStudents === null ? "unlimited" : me.usage.maxStudents) +
        " students on this plan.";
    }

    if (sub && (sub.state === "grace" || sub.state === "expired" || sub.state === "canceled")) {
      showMessage($("billingMessage"),
        "Your subscription has lapsed. Choose a plan below to restore full access.", false);
    }
  }

  // ---------------------------------------------------------------- checkout

  async function startCheckout(planKey) {
    try {
      const out = await api("POST", "/api/billing/checkout", { plan: planKey });
      if (out && out.authorization_url) {
        location.href = out.authorization_url;
      } else {
        showMessage($("billingMessage"), "Could not start the payment. Try again.", false);
      }
    } catch (e) {
      showMessage($("billingMessage"), e.message, false);
    }
  }

  async function verifyReference(reference) {
    showMessage($("billingMessage"), "Confirming your payment with Paystack...", true);
    try {
      const out = await api("GET", "/api/billing/verify?reference=" + encodeURIComponent(reference));
      if (out.status === "paid") {
        showMessage($("billingMessage"),
          "Payment confirmed — your subscription is active. Thank you!", true);
      } else if (out.status === "failed") {
        showMessage($("billingMessage"),
          out.message || "The payment did not go through. You can try again.", false);
      } else {
        showMessage($("billingMessage"),
          out.message || "The payment is still pending. It will settle automatically.", true);
      }
      await loadOverview();
    } catch (e) {
      showMessage($("billingMessage"), e.message, false);
    }
  }

  // ---------------------------------------------------------------- login

  async function submitLogin(ev) {
    ev.preventDefault();
    try {
      const out = await api("POST", "/api/login", {
        email: $("billingEmail").value.trim(),
        password: $("billingPassword").value,
      });
      token = out.token;
      saveSession(out.name, out.schoolName);
      await showSignedIn();
    } catch (e) {
      showMessage($("loginMessage"), e.message, false);
    }
  }

  async function showSignedIn() {
    $("billingLogin").classList.add("hidden");
    $("billingOverview").classList.remove("hidden");
    $("billingPlans").classList.remove("hidden");
    await loadOverview();
    renderPlans();

    // A returning Paystack checkout lands on billing.html?reference=...
    const params = new URLSearchParams(location.search);
    const reference = params.get("reference");
    if (reference) {
      history.replaceState({}, "", location.pathname);
      await verifyReference(reference);
    }
  }

  document.addEventListener("DOMContentLoaded", async function () {
    loadPlans();

    const form = $("billingLoginForm");
    if (form) form.addEventListener("submit", submitLogin);

    const logout = $("billingLogout");
    if (logout) {
      logout.addEventListener("click", function () {
        try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
        location.href = "billing.html";
      });
    }

    if (restoreToken()) {
      try {
        await showSignedIn();
        return;
      } catch (e) {
        token = "";
        try { sessionStorage.removeItem(SESSION_KEY); } catch (e2) {}
      }
    }
    // Not signed in: still show plan prices under the sign-in card.
    $("billingPlans").classList.remove("hidden");
    renderPlans();
  });
})();
