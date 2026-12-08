function loadStudentOptions(){
$("resultStudent").innerHTML = `<option value="">Select Student</option>` +
allStudents.map(s =>
`<option value="${escapeHTML(s.id)}">${escapeHTML(s.id)} \u2014 ${escapeHTML(s.name)}</option>`
).join("");
}
$("studentForm").addEventListener("submit", async function(e){
e.preventDefault();
const submit = e.target.querySelector('button[type="submit"]');
try{
setBusy(submit, true, "SAVING\u2026");
const data = await api("POST","/api/students",{
name: $("studentName").value.trim(),
dateOfBirth: $("dob").value,
gender: $("gender").value,
className: $("className").value.trim(),
session: $("session").value.trim(),
guardian: $("guardian").value.trim(),
phone: $("phone").value.trim(),
email: $("studentEmail").value.trim(),
password: $("studentPassword").value
});
msg("registerMsg", "Student registered successfully. Student ID: " + data.student.id);
e.target.reset();
await refreshStaff();
}catch(err){
msg("registerMsg", err.message || "Could not register student.", true);
}finally{
setBusy(submit, false);
}
});

$("resultForm").addEventListener("submit", async function(e){
e.preventDefault();
const submit = e.target.querySelector('button[type="submit"]');
try{
setBusy(submit, true, "SAVING\u2026");
const totalQuestions = Number($("totalQuestions").value);
const correctAnswers = Number($("correctAnswers").value);
const data = await api("POST","/api/results",{
studentId: $("resultStudent").value,
session: $("resultSession").value.trim(),
term: $("term").value,
className: $("resultClass").value.trim(),
subject: $("subject").value.trim(),
examination: $("examination").value.trim(),
totalQuestions, correctAnswers,
// Sent only as a fallback: the server derives the score from the question
// counts and always derives the grade itself.
score: Number($("score").value),
grade: $("grade").value
});
const remindNote =
data.reminder === "sent" ? " Reminder emailed to the student." :
data.reminder === "failed" ? " (The reminder email could not be sent.)" :
data.reminder === "no-email" ? " (No student email on file, so no reminder was sent.)" :
data.reminder === "not-configured" ? " (Reminder emails are not set up yet.)" :
data.reminder === "already-sent" ? " (Reminder already sent for this result.)" : "";
msg("resultMsg", "Result saved. Score " + data.score + "% \u2014 Grade " + data.grade + "." + remindNote);
e.target.reset();
$("score").placeholder = "";
await refreshStaff();
}catch(err){
msg("resultMsg", err.message || "Could not save result.", true);
}finally{
setBusy(submit, false);
}
});

/* ------------------------------------------------------------ staff accounts
 * Adding staff and changing your own password.
 *
 * The section is visible to everyone, but the server refuses non-admins.
 * Rather than hide a button we cannot trust, we always send the request and
 * let the API decide; a 403 is then shown honestly.
 */

async function loadStaffAccounts(){
try{
const list = await api("GET","/api/staff");
$("staffAdminCard").classList.remove("hidden");
$("staffNotAdmin").classList.add("hidden");
$("staffTable").innerHTML = list.length
? list.map(a => `<tr>
<td>${escapeHTML(a.name || "\u2014")}</td>
<td>${escapeHTML(a.email || "\u2014")}</td>
<td>${escapeHTML(a.role)}</td>
</tr>`).join("")
: `<tr><td colspan="3">No staff accounts yet.</td></tr>`;
}catch(err){
if(err.status === 403){
// Signed in as a teacher: show the explanation, not an error.
$("staffAdminCard").classList.add("hidden");
$("staffNotAdmin").classList.remove("hidden");
return;
}
if(err.status === 401){ staffLogout(); return; }
msg("staffMsg", err.message || "Could not load staff accounts.", true);
}
}

$("staffForm")?.addEventListener("submit", async function(e){
e.preventDefault();
const submit = e.target.querySelector('button[type="submit"]');
try{
setBusy(submit, true, "ADDING\u2026");
const data = await api("POST","/api/staff",{
name: $("staffNameInput").value.trim(),
email: $("staffEmailInput").value.trim(),
password: $("staffPasswordInput").value,
role: $("staffRoleInput").value
});
msg("staffMsg", "Account created for " + data.account.email + ". Give them the temporary password and ask them to change it after signing in.");
e.target.reset();
await loadStaffAccounts();
}catch(err){
if(err.status === 401){ staffLogout(); return; }
msg("staffMsg", err.message || "Could not add the staff account.", true);
}finally{
setBusy(submit, false);
}
});

$("passwordForm")?.addEventListener("submit", async function(e){
e.preventDefault();
const submit = e.target.querySelector('button[type="submit"]');
const next = $("newPassword").value;
const again = $("confirmPassword").value;

// Check locally first: a mismatch is not worth a round trip.
if(next !== again){
msg("passwordMsg", "The two new passwords do not match.", true);
return;
}
try{
setBusy(submit, true, "CHANGING\u2026");
const data = await api("POST","/api/staff/password",{
currentPassword: $("currentPassword").value,
newPassword: next
});
msg("passwordMsg", data.message || "Password changed.");
e.target.reset();
}catch(err){
if(err.status === 401 && token){ staffLogout(); return; }
msg("passwordMsg", err.message || "Could not change the password.", true);
}finally{
setBusy(submit, false);
}
});
