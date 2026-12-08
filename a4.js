function renderRecords(){
const term = ($("recordSearch").value || "").toLowerCase();
const list = allResults.filter(r => Object.values(r).join(" ").toLowerCase().includes(term));
$("recordsTable").innerHTML = list.length ? list.map(r => `
<tr>
<td>${escapeHTML(r.studentName)}</td>
<td>${escapeHTML(r.studentId)}</td>
<td>${escapeHTML(r.session)}</td>
<td>${escapeHTML(r.term)}</td>
<td>${escapeHTML(r.className)}</td>
<td>${escapeHTML(r.subject)}</td>
<td>${escapeHTML(r.score)}%</td>
<td>${escapeHTML(r.grade)}</td>
</tr>`).join("") :
`<tr><td colspan="8">No result records found.</td></tr>`;
}
$("recordSearch").addEventListener("input", renderRecords);

// resetSession() now lives in a1.js so there is a single definition.

window.staffLogout = function(){
resetSession();
$("staffPortal").classList.add("hidden");
backHome();
};
window.studentLogout = function(){
resetSession();
$("studentPortal").classList.add("hidden");
backHome();
};
window.studentSection = function(id){
document.querySelectorAll("#studentPortal .section").forEach(x => x.classList.remove("active"));
$(id).classList.add("active");
};

// Pick the "current" term without silently falling back to an older term.
// If the newest term in the current session has no results yet, say so
// instead of presenting last term's sheet as current.
function splitCurrentTerm(results, student){
const order = ["Third Term","Second Term","First Term"];
const inSession = results.filter(r => r.session === student.session);
const present = order.filter(t => inSession.some(r => r.term === t));
if(!present.length){
return { current: [], previous: results, currentTerm: null, pending: true };
}
const currentTerm = present[0];
const current = inSession.filter(r => r.term === currentTerm);

// Remove by object identity, never by id: a result without an id must not
// swallow every other result.
const currentSet = new Set(current);
const previous = results.filter(r => !currentSet.has(r));
return { current, previous, currentTerm, pending: false };
}

async function loadStudentPortal(){
const data = await api("GET","/api/me");
currentStudent = data.student;
const results = (data.results || []).slice().sort((a,b) => new Date(b.date || 0) - new Date(a.date || 0));
$("welcomeStudent").textContent = `Welcome, ${currentStudent.name}`;
$("studentBasic").textContent =
`${currentStudent.id} \u2022 ${currentStudent.className} \u2022 ${currentStudent.session}`;
const rows = list => !list.length
? `<div class="message">No results available.</div>`
: `<table><thead><tr>
<th>Session</th><th>Term</th><th>Subject</th>
<th>Examination</th><th>Score</th><th>Grade</th>
</tr></thead><tbody>` +
list.map(x => `<tr>
<td>${escapeHTML(x.session)}</td><td>${escapeHTML(x.term)}</td>
<td>${escapeHTML(x.subject)}</td><td>${escapeHTML(x.examination)}</td>
<td>${escapeHTML(x.score)}%</td><td>${escapeHTML(x.grade)}</td>
</tr>`).join("") + `</tbody></table>`;

const split = splitCurrentTerm(results, currentStudent);
studentCurrent = split.current;
studentAll = results;

$("currentResult").innerHTML = split.pending
? `<div class="message">Your ${escapeHTML(currentStudent.session)} results have not been published yet.</div>`
: (split.currentTerm
? `<p><strong>${escapeHTML(split.currentTerm)}</strong> \u2014 ${escapeHTML(currentStudent.session)}</p>`
+ rows(split.current)
: rows(split.current));
$("previousResult").innerHTML = rows(split.previous);
$("entireResult").innerHTML = rows(results);
}
