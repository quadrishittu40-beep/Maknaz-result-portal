const ASSET_BASE = window.API_BASE || "";
async function loadAsset(url){
const res = await fetch(url);
if(!res.ok) throw new Error("Could not load " + url);
return new Uint8Array(await res.arrayBuffer());
}

// The logo and signature are decoration: if they are missing the PDF should
// still be produced, only without them.
async function loadAssetOptional(url){
try { return await loadAsset(url); } catch(e){ return null; }
}

async function makePdf(student, results, label){
if(!student) throw new Error("Student not found.");
if(!results.length) throw new Error("There are no results to download yet.");
if(!window.ResultPdf) throw new Error("PDF tools did not load. Check your connection and reload the page.");
const files = await Promise.all([
loadAssetOptional(ASSET_BASE + "/icon-144.png"),
loadAssetOptional(ASSET_BASE + "/signature.png")
]);
const bytes = ResultPdf.build({
student, results,
logo: files[0], signature: files[1],
date: results[0] && results[0].date ? new Date(results[0].date) : new Date()
});
const blob = new Blob([bytes], { type: "application/pdf" });
const clean = String(student.name || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
const a = document.createElement("a");
a.href = URL.createObjectURL(blob);
a.download = "Result-" + student.id + (clean ? "-" + clean : "") + "-" + label + ".pdf";
document.body.appendChild(a);
a.click();
setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

window.downloadMyPdf = async function(scope){
try{
// Never generate a document from a previous user's cached rows.
if(!currentStudent) throw new Error("Please sign in again.");
const list = scope === "current" ? studentCurrent : studentAll;
if(!list.length) throw new Error(
scope === "current"
? "There is no published result for the current term yet."
: "There are no results to download yet."
);
await makePdf(currentStudent, list, scope === "current" ? "Current-Term" : "All");
}catch(err){ alert(err.message); }
};
