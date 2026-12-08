/* API client + shared helpers.
 *
 * Improvements over the original:
 *  - Content-Type is only sent when there is a body, so GETs no longer
 *    trigger a CORS preflight.
 *  - Network failures and non-JSON responses produce a real message
 *    instead of the browser's "Failed to fetch".
 *  - 401 is handled centrally: the session is cleared and the user is
 *    sent back to the login screen instead of being stranded.
 */
let loginType = "";
let token = "";
let currentStudent = null;
let allStudents = [];
let allResults = [];
let studentCurrent = [];
let studentAll = [];

var SESSION_KEY = "maknaz.session";
// Display-only identity of the signed-in staff member.
var signedInName = "";
var signedInId = "";
var signedInEmail = "";

const $ = id => document.getElementById(id);

class ApiError extends Error {
constructor(message, status){
super(message);
this.name = "ApiError";
this.status = status;
}
}

function resetSession(){
token = "";
currentStudent = null;
allStudents = [];
allResults = [];
studentCurrent = [];
studentAll = [];
try { sessionStorage.removeItem(SESSION_KEY); } catch(e){}
}

function saveSession(){
try {
sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, currentStudent }));
} catch(e){}
}

function restoreSession(){
try {
const raw = sessionStorage.getItem(SESSION_KEY);
if(!raw) return false;
const saved = JSON.parse(raw);
if(!saved || !saved.token) return false;
if(!window.API_BASE){ return false; }
token = saved.token;
currentStudent = saved.currentStudent || null;
return true;
} catch(e){ return false; }
}

async function api(method, url, body){
const headers = {};
if(body !== undefined) headers["Content-Type"] = "application/json";
if(token) headers.Authorization = "Bearer " + token;

let res;
try {
res = await fetch((window.API_BASE || "") + url, {
method,
headers,
body: body !== undefined ? JSON.stringify(body) : undefined
});
} catch(networkError){
throw new ApiError(
"Could not reach the server. Check your internet connection and try again.",
0
);
}

let data = {};
const text = await res.text();
if(text){
try { data = JSON.parse(text); } catch(e){
throw new ApiError(
"Unexpected response from the server (" + res.status + "). The API may not be deployed.",
res.status
);
}
}

if(res.status === 401 && token){
// Session expired or revoked: clear it and bounce to the login screen.
resetSession();
throw new ApiError("Your session has expired. Please sign in again.", 401);
}
if(!res.ok){
throw new ApiError(data.message || "Request failed (" + res.status + ")", res.status);
}
return data;
}

function msg(id, text, error = false){
const el = $(id);
if(!el) return;
el.textContent = text;
el.classList.remove("hidden","error","successmsg");
el.classList.add(error ? "error" : "successmsg");
}

function escapeHTML(v){
return String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;")
.replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
}

function setBusy(button, busy, label){
if(!button) return;
if(busy){
button.dataset.label = button.textContent;
button.textContent = label || "Please wait\u2026";
button.disabled = true;
} else {
button.textContent = button.dataset.label || button.textContent;
button.disabled = false;
}
}

window.showLogin = function(type){
loginType = type;
$("landing").classList.add("hidden");
$("loginPage").classList.remove("hidden");
$("loginTitle").textContent = type === "staff" ? "STAFF / TEACHER LOGIN" : "STUDENT LOGIN";
$("loginSubtitle").textContent = type === "staff"
? "Authorized academy staff only" : "Use your Student ID and password";
$("staffEmailBox").classList.toggle("hidden", type !== "staff");
$("studentIdBox").classList.toggle("hidden", type !== "student");
$("loginEmail").required = type === "staff";
$("loginStudentId").required = type === "student";
};

// Populate My Account from the identity captured at sign-in, then refine it
// with the address from /api/staff when the user is allowed to read it.
async function loadAccount(){
$("passwordMsg").classList.add("hidden");
$("accountEmail").textContent = signedInEmail || signedInName || "\u2014";
if(!signedInEmail){
try{
const list = await api("GET","/api/staff");
const mine = list.find(a => a.id === signedInId);
if(mine && mine.email) $("accountEmail").textContent = mine.email;
}catch(e){ /* not an admin, or offline: the fallback is fine */ }
}
}

window.backHome = function(){
$("loginPage").classList.add("hidden");
$("landing").classList.remove("hidden");
$("loginForm").reset();
$("loginMessage").classList.add("hidden");
};

async function doLogin(){
const submit = $("loginForm").querySelector('button[type="submit"]');
setBusy(submit, true, "SIGNING IN\u2026");
$("loginMessage").classList.add("hidden");

try{
if(loginType === "staff"){
const data = await api("POST","/api/login/staff",{
email: $("loginEmail").value.trim(),
password: $("loginPassword").value
});
token = data.token;
signedInName = data.name || "";
signedInId = data.id || "";
signedInEmail = data.email || "";
$("loginPage").classList.add("hidden");
$("staffPortal").classList.remove("hidden");
$("staffName").textContent = data.name || "";
try {
await refreshStaff();
} catch(loadError){
// Stay signed in, but say what happened instead of showing empty tables.
msg("loginMessage", loadError.message, true);
$("dashboard").insertAdjacentHTML("afterbegin",
'<div class="message error" id="loadError">' + escapeHTML(loadError.message) + "</div>");
}
} else {
const data = await api("POST","/api/login/student",{
studentId: $("loginStudentId").value.trim().toUpperCase(),
password: $("loginPassword").value
});
token = data.token;
currentStudent = data.student;
$("loginPage").classList.add("hidden");
$("studentPortal").classList.remove("hidden");
try {
await loadStudentPortal();
} catch(loadError){
msg("loginMessage", loadError.message, true);
$("welcomeStudent").textContent = "Could not load your results: " + loadError.message;
}
}
saveSession();
$("loginPassword").value = "";
}catch(err){
msg("loginMessage", err.message || "Login failed.", true);
if(err.status === 0){
msg("loginMessage",
"Could not reach the server. Check your internet connection and try again.", true);
}
}finally{
setBusy(submit, false);
}
}

$("loginForm").addEventListener("submit", function(e){
e.preventDefault();
doLogin();
});
