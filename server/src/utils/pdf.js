const { Department, College, Batch } = require('../models');
const { TIMETABLE_DAYS, TIMETABLE_SLOTS, getNonTeachingLabel } = require('./timetable');

function escapePdfText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdfText(x, y, text, font = 'F1', size = 10) {
  const escaped = escapePdfText(text);
  return `0 g 0 G BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escaped}) Tj ET`;
}

function buildPdfCenteredText(x, y, width, text, font = 'F1', size = 10) {
  const approxWidth = String(text).length * size * 0.5;
  const startX = x + Math.max(0, (width - approxWidth) / 2);
  return buildPdfText(startX, y, text, font, size);
}

function buildPdfRect(x, y, width, height, fillGray, strokeGray = 0) {
  const cmds = [];
  if (fillGray != null) {
    cmds.push(`${fillGray.toFixed(2)} g ${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f`);
  }
  cmds.push(`${strokeGray.toFixed(2)} G ${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re S`);
  return cmds.join('\n');
}

function truncateText(text, maxChars) {
  const value = String(text);
  return value.length <= maxChars ? value : value.substring(0, maxChars - 3) + '...';
}

function buildPdfDocument(pageStream, pageWidth = 842, pageHeight = 595) {
  const offsets = [];
  let pdf = '%PDF-1.4\n';

  function addObject(objId, content) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${objId} 0 obj\n${content}\nendobj\n`;
  }

  addObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  addObject(2, '<< /Type /Pages /Count 1 /Kids [5 0 R] >>');
  addObject(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  addObject(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  addObject(5, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>`);

  const streamBytes = Buffer.from(pageStream, 'latin1');
  addObject(6, `<< /Length ${streamBytes.length} >>\nstream\n${pageStream}\nendstream`);

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${offsets.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

async function buildTimetablePdf(section, entries) {
  const department = await Department.findOne({ dept_id: section.dept_id });
  const college = department && department.college_id ? await College.findOne({ college_id: department.college_id }) : null;
  const batch = await Batch.findOne({ batch_id: section.batch_id });

  const entryMap = {};
  entries.forEach((e) => { entryMap[`${e.day_order}_${e.slot_index}`] = e; });

  const uniqueSubjects = [];
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.subject_code)) continue;
    seen.add(e.subject_code);
    uniqueSubjects.push([e.subject_code, e.subject_name || '-', e.faculty_name || '-']);
  }

  const pageWidth = 842, pageHeight = 595, margin = 28;
  const contentWidth = pageWidth - margin * 2;
  const topY = pageHeight - margin;
  const cmds = ['1.10 w', '0 g', '0 G'];

  cmds.push(buildPdfRect(margin - 6, margin - 6, contentWidth + 12, pageHeight - margin * 2 + 12));
  cmds.push(buildPdfRect(margin, topY - 24, contentWidth, 18, 0.80));
  cmds.push(buildPdfCenteredText(margin, topY - 18, contentWidth, `DEPARTMENT OF ${department ? department.dept_name.toUpperCase() : 'ACADEMICS'}`, 'F2', 11));
  cmds.push(buildPdfCenteredText(margin, topY - 38, contentWidth, (college ? college.college_name : 'Attendance Management System').toUpperCase(), 'F2', 11));
  cmds.push(buildPdfCenteredText(margin, topY - 58, contentWidth, 'HANDOUT TIMETABLE', 'F2', 11));

  const metaTop = topY - 78, metaHeight = 34;
  const metaCols = [contentWidth * 0.38, contentWidth * 0.18, contentWidth * 0.18, contentWidth * 0.26];
  const metaLabels = [
    `BATCH: ${batch ? batch.batch_name : '-'}`, `SEM: ${section.current_semester}`,
    `SEC: ${section.section_name}`, `DEPT: ${department ? department.dept_name : '-'}`,
  ];
  let cx = margin;
  for (let i = 0; i < metaCols.length; i++) {
    cmds.push(buildPdfRect(cx, metaTop - metaHeight, metaCols[i], metaHeight));
    cmds.push(buildPdfCenteredText(cx, metaTop - 21, metaCols[i], metaLabels[i], 'F2', 9));
    cx += metaCols[i];
  }

  const tableTop = metaTop - 46, dayWidth = 58, slotWidth = 92, lunchWidth = 34;
  const headerHeight = 34, rowHeight = 30;
  const dayX = margin, timeX = dayX + dayWidth, lunchX = timeX + slotWidth * 4;

  cmds.push(buildPdfRect(dayX, tableTop - headerHeight, dayWidth, headerHeight, 0.84));
  cmds.push(buildPdfCenteredText(dayX, tableTop - 20, dayWidth, 'DAY', 'F2', 9));

  for (let si = 0; si < 4; si++) {
    const x = timeX + si * slotWidth;
    cmds.push(buildPdfRect(x, tableTop - headerHeight, slotWidth, headerHeight, 0.84));
    cmds.push(buildPdfCenteredText(x, tableTop - 18, slotWidth, TIMETABLE_SLOTS[si], 'F2', 8));
  }

  cmds.push(buildPdfRect(lunchX, tableTop - headerHeight - TIMETABLE_DAYS.length * rowHeight, lunchWidth, headerHeight + TIMETABLE_DAYS.length * rowHeight, 0.88));
  const lunchLetters = 'LUNCH BREAK'.split('');
  lunchLetters.forEach((letter, i) => {
    cmds.push(buildPdfCenteredText(lunchX, tableTop - 18 - i * 14, lunchWidth, letter, 'F2', 8));
  });

  const afterLunchX = lunchX + lunchWidth;
  for (let si = 4; si < 6; si++) {
    const x = afterLunchX + (si - 4) * slotWidth;
    cmds.push(buildPdfRect(x, tableTop - headerHeight, slotWidth, headerHeight, 0.84));
    cmds.push(buildPdfCenteredText(x, tableTop - 18, slotWidth, TIMETABLE_SLOTS[si], 'F2', 8));
  }

  for (let d = 0; d < TIMETABLE_DAYS.length; d++) {
    const rTop = tableTop - headerHeight - d * rowHeight;
    const rBot = rTop - rowHeight;
    cmds.push(buildPdfRect(dayX, rBot, dayWidth, rowHeight));
    cmds.push(buildPdfCenteredText(dayX, rBot + 11, dayWidth, TIMETABLE_DAYS[d].substring(0, 3).toUpperCase(), 'F2', 9));
    for (let si = 0; si < 4; si++) {
      const x = timeX + si * slotWidth;
      cmds.push(buildPdfRect(x, rBot, slotWidth, rowHeight));
      const entry = entryMap[`${d}_${si}`];
      if (entry) {
        cmds.push(buildPdfCenteredText(x, rBot + 16, slotWidth, truncateText(entry.subject_code, 14), 'F2', 8));
        cmds.push(buildPdfCenteredText(x, rBot + 6, slotWidth, truncateText(entry.faculty_name || '-', 16), 'F1', 7));
      } else {
        cmds.push(buildPdfCenteredText(x, rBot + 11, slotWidth, truncateText(getNonTeachingLabel(d, si), 16), 'F1', 7));
      }
    }
    for (let si = 4; si < 6; si++) {
      const x = afterLunchX + (si - 4) * slotWidth;
      cmds.push(buildPdfRect(x, rBot, slotWidth, rowHeight));
      const entry = entryMap[`${d}_${si}`];
      if (entry) {
        cmds.push(buildPdfCenteredText(x, rBot + 16, slotWidth, truncateText(entry.subject_code, 14), 'F2', 8));
        cmds.push(buildPdfCenteredText(x, rBot + 6, slotWidth, truncateText(entry.faculty_name || '-', 16), 'F1', 7));
      } else {
        cmds.push(buildPdfCenteredText(x, rBot + 11, slotWidth, truncateText(getNonTeachingLabel(d, si), 16), 'F1', 7));
      }
    }
  }

  const subjectsTop = tableTop - headerHeight - TIMETABLE_DAYS.length * rowHeight - 18;
  const codeW = 90, subjectW = 420, facultyW = contentWidth - codeW - subjectW;
  const shH = 24, srH = 20;
  cmds.push(buildPdfRect(margin, subjectsTop - shH, codeW, shH, 0.84));
  cmds.push(buildPdfRect(margin + codeW, subjectsTop - shH, subjectW, shH, 0.84));
  cmds.push(buildPdfRect(margin + codeW + subjectW, subjectsTop - shH, facultyW, shH, 0.84));
  cmds.push(buildPdfCenteredText(margin, subjectsTop - 16, codeW, 'SUBJECT CODE', 'F2', 9));
  cmds.push(buildPdfCenteredText(margin + codeW, subjectsTop - 16, subjectW, 'SUBJECT NAME', 'F2', 9));
  cmds.push(buildPdfCenteredText(margin + codeW + subjectW, subjectsTop - 16, facultyW, 'FACULTY NAME', 'F2', 9));

  for (let i = 0; i < Math.min(uniqueSubjects.length, 8); i++) {
    const [sc, sn, fn] = uniqueSubjects[i];
    const rTop2 = subjectsTop - shH - i * srH, rBot2 = rTop2 - srH;
    cmds.push(buildPdfRect(margin, rBot2, codeW, srH));
    cmds.push(buildPdfRect(margin + codeW, rBot2, subjectW, srH));
    cmds.push(buildPdfRect(margin + codeW + subjectW, rBot2, facultyW, srH));
    cmds.push(buildPdfText(margin + 6, rBot2 + 7, truncateText(sc, 14), 'F2', 8));
    cmds.push(buildPdfText(margin + codeW + 6, rBot2 + 7, truncateText(sn, 52), 'F1', 8));
    cmds.push(buildPdfText(margin + codeW + subjectW + 6, rBot2 + 7, truncateText(fn, 24), 'F1', 8));
  }

  cmds.push(buildPdfText(margin, margin + 10, 'Generated from Attendance Management System', 'F1', 8));
  return buildPdfDocument(cmds.join('\n'), pageWidth, pageHeight);
}

module.exports = { buildTimetablePdf };
