/* ResultPdf - builds an examination result PDF with jsPDF.
 *
 * This replaces a script that used to be loaded from a host that no longer
 * serves files. It keeps the same contract the rest of the app expects:
 *
 *   window.ResultPdf.build({ student, results, logo, signature, date })
 *     -> Uint8Array
 */

window.ResultPdf = (function () {
  'use strict';

  var NAVY = [4, 59, 114];
  var RULE = [200, 214, 223];
  var INK = [23, 33, 43];

  var SCHOOL = "MAKNAZUL 'IRFAN ACADEMY";
  var SUBTITLE = 'Arabic and Islamic Studies';

  function bytesOf(v) {
    if (!v) return null;
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    return null;
  }

  function dataUrl(bytes, mime) {
    if (!bytes || !bytes.length) return null;
    var binary = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return 'data:' + (mime || 'image/png') + ';base64,' + btoa(binary);
  }

  // A4 in points
  var PAGE_W = 595.28;
  var MARGIN = 42;
  var CONTENT_W = PAGE_W - MARGIN * 2;

  function build(options) {
    var opts = options || {};
    var student = opts.student || {};
    var results = opts.results || [];
    var issued = opts.date instanceof Date ? opts.date : new Date();

    var jsPDFCtor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!jsPDFCtor) throw new Error('PDF library did not load.');
    if (!results.length) throw new Error('There are no results to download yet.');

    var doc = new jsPDFCtor({ unit: 'pt', format: 'a4', orientation: 'portrait' });
    var logo = dataUrl(bytesOf(opts.logo));
    var signature = dataUrl(bytesOf(opts.signature));

    // ---------------------------------------------------------- header
    var cursor = MARGIN;
    if (logo) {
      try {
        doc.addImage(logo, 'PNG', MARGIN, cursor, 54, 54);
      } catch (e) {
        // A broken image must never stop the document being produced.
      }
    }

    var textLeft = logo ? MARGIN + 66 : MARGIN;
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.setFont('helvetica', 'bold').setFontSize(16);
    doc.text(SCHOOL, textLeft, cursor + 18);
    doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(90, 100, 110);
    doc.text(SUBTITLE, textLeft, cursor + 32);
    doc.text('Student Academic Records Portal', textLeft, cursor + 45);

    cursor += 58;
    doc.setDrawColor(RULE[0], RULE[1], RULE[2]).setLineWidth(1);
    doc.line(MARGIN, cursor, PAGE_W - MARGIN, cursor);
    cursor += 18;

    // ------------------------------------------------------ student block
    doc.setTextColor(INK[0], INK[1], INK[2]);
    doc.setFont('helvetica', 'bold').setFontSize(12.5).text('STATEMENT OF RESULTS', MARGIN, cursor);
    cursor += 17;

    doc.setFont('helvetica', 'bold').setFontSize(11);
    doc.text(String(student.name || ''), MARGIN, cursor);
    cursor += 13;

    doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(90, 100, 110);
    var meta = [
      'Student ID: ' + String(student.id || ''),
      'Class: ' + String(student.className || ''),
      'Session: ' + String(student.session || ''),
    ].join('     ');
    doc.text(meta, MARGIN, cursor);
    cursor += 18;

    // ----------------------------------------------------------- table
    var head = [['Session', 'Term', 'Subject', 'Examination', 'Score', 'Grade']];
    var body = results.map(function (r) {
      return [
        String(r.session || ''),
        String(r.term || ''),
        String(r.subject || ''),
        String(r.examination || ''),
        Number(r.score).toFixed(0) + '%',
        String(r.grade || ''),
      ];
    });

    var widths = { 0: { cellWidth: 52 }, 1: { cellWidth: 58 }, 3: { cellWidth: 92 },
                   4: { cellWidth: 42, halign: 'right' }, 5: { cellWidth: 38, halign: 'center' } };

    if (doc.autoTable) {
      doc.autoTable({
        startY: cursor,
        head: head,
        body: body,
        margin: { left: MARGIN, right: MARGIN },
        tableWidth: CONTENT_W,
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 4, textColor: INK,
                  lineColor: RULE, lineWidth: 0.5 },
        headStyles: { fillColor: NAVY, textColor: 255, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [245, 248, 251] },
        columnStyles: widths,
      });
      cursor = doc.lastAutoTable.finalY + 18;
    } else {
      // Fallback if the autoTable plugin is unavailable.
      doc.setFontSize(9);
      body.forEach(function (row, i) {
        var y = cursor + i * 15;
        doc.text(row.join('   |   '), MARGIN, y);
      });
      cursor = cursor + body.length * 15 + 20;
    }

    // -------------------------------------------------------- summary
    var scores = results.map(function (r) { return Number(r.score) || 0; });
    var average = scores.reduce(function (a, b) { return a + b; }, 0) / (scores.length || 1);
    var best = Math.max.apply(null, scores);
    var terms = {};
    results.forEach(function (r) { terms[r.session + ' :: ' + r.term] = true; });

    doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(INK[0], INK[1], INK[2]);
    doc.text(
      'Subjects: ' + results.length +
      '     Average: ' + average.toFixed(1) + '%' +
      '     Best: ' + best.toFixed(0) + '%',
      MARGIN, cursor
    );
    cursor += 13;
    doc.text('Periods covered: ' + Object.keys(terms).length, MARGIN, cursor);
    cursor += 26;

    // ---------------------------------------------------- signature line
    if (signature) {
      try {
        doc.addImage(signature, 'PNG', PAGE_W - MARGIN - 130, cursor - 12, 130, 40);
      } catch (e) {}
      cursor += 34;
    }

    doc.setDrawColor(RULE[0], RULE[1], RULE[2]).setLineWidth(0.8);
    doc.line(PAGE_W - MARGIN - 150, cursor + 6, PAGE_W - MARGIN, cursor + 6);
    doc.setFontSize(8).setTextColor(90, 100, 110);
    doc.text('Date issued: ' + issued.toLocaleDateString(), MARGIN, cursor + 4);
    doc.text('Authorised signature', PAGE_W - MARGIN, cursor + 18, { align: 'right' });

    // ----------------------------------------------------------- footer
    // The total must be read once all pages exist. Writing it inside the
    // loop stamped "page 1 of 1" on multi-page documents, which is exactly
    // the kind of error an official record cannot contain.
    var pageCount = doc.internal.getNumberOfPages();
    var footerY = doc.internal.pageSize.getHeight() - 24;
    for (var p = 1; p <= pageCount; p++) {
      doc.setPage(p);
      doc.setFontSize(7.5).setTextColor(140, 150, 160);
      doc.text(
        SCHOOL + '  \u2014  official record  \u2014  page ' + p + ' of ' + pageCount,
        PAGE_W / 2,
        footerY,
        { align: 'center' }
      );
    }

    return new Uint8Array(doc.output('arraybuffer'));
  }

  return { build: build };
})();
