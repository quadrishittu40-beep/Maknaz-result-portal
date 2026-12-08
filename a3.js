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
msg("resultMsg", "Result saved. Score " + data.score + "% \u2014 Grade " + data.grade + ".");
e.target.reset();
$("score").placeholder = "";
await refreshStaff();
}catch(err){
msg("resultMsg", err.message || "Could not save result.", true);
}finally{
setBusy(submit, false);
}
});
