// Verifies the real browser load order for the PDF stack:
//   jspdf.umd.min.js -> jspdf.autotable.min.js -> pdf.js
// then builds a document and checks it is a valid PDF.
//
//   npm i --no-save jsdom && node tests/pdf.test.mjs

import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');

let pass = 0, fail = 0;
const ok = (c, label, extra) => {
  if (c) { pass++; console.log('  PASS  ' + label); }
  else { fail++; console.log('  FAIL  ' + label + (extra ? '  -> ' + JSON.stringify(extra) : '')); }
};

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});
const { window } = dom;

window.eval(fs.readFileSync('assets/jspdf.umd.min.js', 'utf8'));
window.eval(fs.readFileSync('assets/jspdf.autotable.min.js', 'utf8'));
window.eval(fs.readFileSync('assets/pdf.js', 'utf8'));

console.log('\n=== load order ===');
ok(typeof window.jspdf?.jsPDF === 'function', 'jsPDF UMD exposes window.jspdf.jsPDF');
ok(typeof new window.jspdf.jsPDF().autoTable === 'function', 'autotable attaches after its script');
ok(typeof window.ResultPdf?.build === 'function', 'pdf.js exposes ResultPdf.build');

console.log('\n=== build ===');
const student = { id: 'MIA-2026-0001', name: 'Aisha Bello', className: 'Primary 5', session: '2026/2027' };
const results = [
  { session: '2026/2027', term: 'First Term', subject: 'Tawheed', examination: 'CBT', score: 90, grade: 'A' },
  { session: '2026/2027', term: 'First Term', subject: 'Fiqh', examination: 'CBT', score: 74, grade: 'A' },
  { session: '2025/2026', term: 'Third Term', subject: 'Hadith', examination: 'CBT', score: 66, grade: 'B' },
];
const logo = new Uint8Array(fs.readFileSync('assets/icon-144.png'));
const signature = new Uint8Array(fs.readFileSync('assets/signature.png'));

const bytes = window.ResultPdf.build({ student, results, logo, signature, date: new Date('2026-12-07') });
const buf = Buffer.from(bytes);
// Cross-realm note: inside jsdom the value is a Uint8Array from another
// realm, so `instanceof` is false here but true in the browser. What a5.js
// actually needs is something Blob() accepts, i.e. an ArrayBufferView.
ok(ArrayBuffer.isView(bytes), 'returns a typed array (accepts by new Blob)');
ok(bytes.buffer instanceof ArrayBuffer || typeof bytes.buffer === 'object', 'has an ArrayBuffer backing');
ok(buf.subarray(0, 5).toString() === '%PDF-', 'starts with a %PDF- header');
ok(buf.subarray(-1024).toString('utf8').includes('%%EOF'), 'ends with %%EOF (not truncated)');
ok(buf.length > 3000, 'has real content (' + buf.length + ' bytes)');

console.log('\n=== resilience ===');
const noArt = window.ResultPdf.build({ student, results, logo: null, signature: null });
ok(Buffer.from(noArt).subarray(0, 5).toString() === '%PDF-', 'builds without a logo or signature');
let threw = null;
try { window.ResultPdf.build({ student, results: [] }); } catch (e) { threw = e.message; }
ok(threw === 'There are no results to download yet.', 'empty result set throws a clear message', threw);

console.log('\n=== footer pagination ===');
const many = Array.from({ length: 40 }, (_, i) => ({
  session: '2026/2027', term: 'First Term', subject: 'Subject ' + i,
  examination: 'CBT', score: 60 + (i % 30), grade: 'B',
}));
const long = Buffer.from(window.ResultPdf.build({ student, results: many, logo, signature, date: new Date() }));
const text = long.toString('latin1');
const footers = [...text.matchAll(/page (\d+) of (\d+)/g)].map(m => [Number(m[1]), Number(m[2])]);
ok(footers.length > 0, 'a document with 40 subjects still produces footers');
const totals = new Set(footers.map(f => f[1]));
ok(totals.size === 1, 'every footer reports the same total page count', [...totals]);
ok(Math.max(...footers.map(f => f[1])) >= 2, 'long documents paginate (' + Math.max(...footers.map(f => f[1])) + ' pages)');

console.log('\n' + '-'.repeat(46));
console.log(pass + ' passed, ' + fail + ' failed');
process.exitCode = fail ? 1 : 0;
