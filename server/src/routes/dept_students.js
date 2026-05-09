const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { tokenRequired, roleRequired } = require('../middleware/auth');
const { hashPassword, normalizeEmail } = require('../utils/helpers');
const config = require('../config');
const {
  Batch, Section, Subject, User, Faculty, FacultyBatchSection, Student,
  Department, Semester, Program, Mark, TimetableEntry, AttendanceRecord,
} = require('../models');
const {
  validateSectionTimetableReadiness, getBusyFacultySlots,
  enrichTimetableEntries, buildTimetableGrid, generateSectionTimetable,
} = require('../utils/timetable');
const { buildTimetablePdf } = require('../utils/pdf');

const upload = multer({ dest: path.join(config.UPLOAD_FOLDER, '_tmp') });

module.exports = function(router) {

// ── Timetable ──────────────────────────────
router.get('/sections/:section_id/timetable', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sec = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!sec||sec.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    const readiness = await validateSectionTimetableReadiness(sec, req.currentUser.dept_id);
    let entries = await TimetableEntry.find({ section_id: sec.section_id }).sort({ day_order:1, slot_index:1 });
    entries = await enrichTimetableEntries(entries);
    const allocDetails = [];
    for (const subj of readiness.subjects) {
      const alloc = readiness.allocations[subj.subject_code];
      const fac = alloc ? await Faculty.findOne({ faculty_id: alloc.faculty_id }) : null;
      const user = fac ? await User.findOne({ user_id: fac.user_id }) : null;
      allocDetails.push({ subject_code: subj.subject_code, subject_name: subj.subject_name, faculty_id: alloc?alloc.faculty_id:null, faculty_name: user?user.name:null });
    }
    return res.json({ generated: entries.length>0, can_generate: readiness.ready, message: readiness.error, missing_subjects: readiness.missing_subjects, weekly_class_target: readiness.weekly_class_target, allocated_subjects: allocDetails, grid: buildTimetableGrid(entries) });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/sections/:section_id/timetable/generate', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sec = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!sec||sec.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    const readiness = await validateSectionTimetableReadiness(sec, req.currentUser.dept_id);
    if (!readiness.ready) return res.status(400).json({ error: readiness.error, missing_subjects: readiness.missing_subjects });
    await TimetableEntry.deleteMany({ section_id: sec.section_id });
    const busySlots = await getBusyFacultySlots(sec.section_id);
    try {
      const { entries: genEntries, weeklyTarget } = generateSectionTimetable(sec, readiness.subjects, readiness.allocations, busySlots);
      for (const e of genEntries) { const te = new TimetableEntry(e); await te.save(); }
      return res.status(201).json({ message: 'Timetable generated successfully', weekly_class_target: weeklyTarget });
    } catch(err) { return res.status(400).json({ error: err.message }); }
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.put('/sections/:section_id/timetable', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sec = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!sec||sec.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    const readiness = await validateSectionTimetableReadiness(sec, req.currentUser.dept_id);
    if (!readiness.ready) return res.status(400).json({ error: readiness.error });
    const data = req.body||{}; const rawEntries = data.entries;
    if (!Array.isArray(rawEntries)) return res.status(400).json({ error: 'entries must be provided as a list' });
    // Simplified save - delete and recreate
    await TimetableEntry.deleteMany({ section_id: sec.section_id });
    for (const item of rawEntries) {
      const sc = (item.subject_code||'').trim().toUpperCase(); if (!sc) continue;
      const alloc = readiness.allocations[sc]; if (!alloc) return res.status(400).json({ error: `${sc} not allocated` });
      const { TIMETABLE_DAYS, TIMETABLE_SLOTS } = require('../utils/timetable');
      const te = new TimetableEntry({ section_id: sec.section_id, batch_id: sec.batch_id, faculty_id: alloc.faculty_id, subject_code: sc, day_order: item.day_order, day_name: TIMETABLE_DAYS[item.day_order], slot_index: item.slot_index, slot_label: TIMETABLE_SLOTS[item.slot_index] });
      await te.save();
    }
    return res.json({ message: 'Timetable updated successfully' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.get('/sections/:section_id/timetable/download', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sec = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!sec||sec.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    let entries = await TimetableEntry.find({ section_id: sec.section_id }).sort({ day_order:1, slot_index:1 });
    if (!entries.length) return res.status(404).json({ error: 'Timetable has not been generated yet' });
    entries = await enrichTimetableEntries(entries);
    const pdfBytes = await buildTimetablePdf(sec, entries);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=section_${sec.section_name}_${sec.batch_id}_timetable.pdf`);
    return res.send(pdfBytes);
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

// ── Students ──────────────────────────────
router.get('/students', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const q = { dept_id: req.currentUser.dept_id };
    if (req.query.batch_id) q.batch_id = parseInt(req.query.batch_id);
    if (req.query.type) q.student_type = req.query.type;
    if (req.query.program_id) { const bs = await Batch.find({ program_id: parseInt(req.query.program_id), dept_id: req.currentUser.dept_id }); q.batch_id = { $in: bs.map(b=>b.batch_id) }; }
    if (req.query.semester) { const secs = await Section.find({ current_semester: parseInt(req.query.semester), dept_id: req.currentUser.dept_id }); q.section_id = { $in: secs.map(s=>s.section_id) }; }
    const students = await Student.find(q).sort({ roll_no: 1 });
    const attLt = req.query.attendance_lt ? parseFloat(req.query.attendance_lt) : null;
    const result = [];
    for (const s of students) {
      let u = await User.findOne({ user_id: s.student_id }); if (!u) u = await User.findOne({ email: s.email });
      const sec = await Section.findOne({ section_id: s.section_id }); const batch = await Batch.findOne({ batch_id: s.batch_id });
      const total = await AttendanceRecord.countDocuments({ student_id: s.student_id });
      const present = await AttendanceRecord.countDocuments({ student_id: s.student_id, status: 'P' });
      const attPct = total > 0 ? Math.round((present/total)*1000)/10 : 0;
      if (attLt != null && attPct >= attLt) continue;
      const mid1 = await Mark.findOne({ student_id: s.student_id, exam_type: 'mid1' });
      const mid2 = await Mark.findOne({ student_id: s.student_id, exam_type: 'mid2' });
      const a1 = await Mark.findOne({ student_id: s.student_id, exam_type: 'assignment1' });
      const a2 = await Mark.findOne({ student_id: s.student_id, exam_type: 'assignment2' });
      let bestMid = Math.min(Math.max(mid1?mid1.obtained_marks:0, mid2?mid2.obtained_marks:0), 20);
      let aTotal = 0; if(a1) aTotal += Math.min(a1.obtained_marks, a1.max_marks||0); if(a2) aTotal += Math.min(a2.obtained_marks, a2.max_marks||0); aTotal = Math.min(aTotal, 10);
      const prog = batch ? await Program.findOne({ program_id: batch.program_id }) : null;
      result.push({ id: s.student_id, roll_no: s.roll_no, name: u?u.name:null, email: s.email, phone: s.phone, student_type: s.student_type, passport_number: s.passport_number, category: s.category, entrance_marks: s.entrance_marks, section_id: s.section_id, section_name: sec?sec.section_name:null, batch_id: s.batch_id, batch_name: batch?batch.batch_name:null, program_id: batch?batch.program_id:null, program_name: prog?prog.program_name:null, attendance_pct: attPct, total_marks: Math.round((bestMid+aTotal)*100)/100 });
    }
    return res.json(result);
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/students', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    const required = ['name','email','password','roll_no','batch_id','section_id','student_type','category'];
    if (!data||!required.every(k=>data[k])) return res.status(400).json({ error: 'name, email, password, roll_no, batch_id, section_id, student_type, category are required' });
    const batchId = parseInt(data.batch_id), sectionId = parseInt(data.section_id);
    const batch = await Batch.findOne({ batch_id: batchId }); if (!batch||batch.dept_id!==req.currentUser.dept_id) return res.status(400).json({ error: 'Invalid batch' });
    const sec = await Section.findOne({ section_id: sectionId }); if (!sec||sec.dept_id!==req.currentUser.dept_id) return res.status(400).json({ error: 'Invalid section' });
    if (sec.batch_id!==batchId) return res.status(400).json({ error: 'Section does not belong to this batch' });
    const email = normalizeEmail(data.email); const rollNo = data.roll_no.trim().toUpperCase();
    if (await User.findOne({ email })) return res.status(409).json({ error: 'Email already exists' });
    if (await Student.findOne({ roll_no: rollNo, dept_id: req.currentUser.dept_id })) return res.status(409).json({ error: 'Roll number already exists' });
    const user = new User({ name: data.name.trim(), email, password_hash: hashPassword(data.password), phone: (data.phone||'').trim(), role: 'STUDENT', dept_id: req.currentUser.dept_id, college_id: req.currentUser.college_id });
    await user.save();
    const student = new Student({ student_id: user.user_id, roll_no: rollNo, batch_id: batchId, section_id: sectionId, dept_id: req.currentUser.dept_id, email, phone: (data.phone||'').trim(), student_type: data.student_type||'Regular', passport_number: (data.passport_number||'').trim()||null, category: (data.category||'').trim(), entrance_marks: parseFloat(data.entrance_marks||0) });
    await student.save();
    return res.status(201).json({ id: student.student_id, name: user.name, roll_no: student.roll_no });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/students/bulk', tokenRequired, roleRequired('DEPT_ADMIN'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'file is required' });
    const filename = req.file.originalname.toLowerCase();
    let rows = [];
    if (filename.endsWith('.csv')) {
      const content = fs.readFileSync(req.file.path, 'utf-8');
      const lines = content.split('\n').filter(l=>l.trim());
      if (lines.length < 2) return res.status(400).json({ error: 'CSV file is empty' });
      const headers = lines[0].split(',').map(h=>h.trim().replace(/"/g,''));
      for (let i=1; i<lines.length; i++) {
        const vals = lines[i].split(',').map(v=>v.trim().replace(/"/g,''));
        const row = {}; headers.forEach((h,j) => { row[h]=vals[j]||''; }); rows.push(row);
      }
    } else {
      try { const XLSX = require('xlsx'); const wb = XLSX.readFile(req.file.path); const sheet = wb.Sheets[wb.SheetNames[0]]; rows = XLSX.utils.sheet_to_json(sheet); } catch(err) { return res.status(400).json({ error: `Excel parse error: ${err.message}` }); }
    }
    fs.unlinkSync(req.file.path);
    let created = 0; const errors = [];
    for (let idx=0; idx<rows.length; idx++) {
      try {
        const row = rows[idx]; const d = { name: String(row.name||'').trim(), email: String(row.email||'').trim(), password: String(row.password||'defaultPassword').trim(), roll_no: String(row.roll_no||'').trim(), batch_id: row.batch_id, section_id: row.section_id, student_type: String(row.student_type||'Regular').trim(), phone: String(row.phone||'').trim(), passport_number: String(row.passport_number||'').trim(), category: String(row.category||'').trim(), entrance_marks: row.entrance_marks||0 };
        if (!d.name||!d.email||!d.roll_no||!d.batch_id||!d.section_id) { errors.push({ row: idx+1, error: 'Missing required fields' }); continue; }
        d.batch_id = parseInt(d.batch_id); d.section_id = parseInt(d.section_id);
        const email = normalizeEmail(d.email);
        if (await User.findOne({ email }) || await Student.findOne({ roll_no: d.roll_no.toUpperCase(), dept_id: req.currentUser.dept_id })) { errors.push({ row: idx+1, error: 'Duplicate user or roll number' }); continue; }
        const user = new User({ name: d.name, email, password_hash: hashPassword(d.password), phone: d.phone, role: 'STUDENT', dept_id: req.currentUser.dept_id, college_id: req.currentUser.college_id }); await user.save();
        const student = new Student({ student_id: user.user_id, roll_no: d.roll_no.toUpperCase(), batch_id: d.batch_id, section_id: d.section_id, dept_id: req.currentUser.dept_id, email, phone: d.phone, student_type: d.student_type, passport_number: d.passport_number||null, category: d.category||null, entrance_marks: parseFloat(d.entrance_marks||0) }); await student.save();
        created++;
      } catch(err) { errors.push({ row: idx+1, error: err.message }); }
    }
    return res.json({ created, errors });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.delete('/students/:student_id', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const s = await Student.findOne({ student_id: parseInt(req.params.student_id) });
    if (!s||s.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Student not found' });
    const user = await User.findOne({ user_id: s.student_id });
    await s.deleteOne(); if (user) await user.deleteOne();
    return res.json({ message: 'Student deleted' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.delete('/batches/:batch_id/students', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const batch = await Batch.findOne({ batch_id: parseInt(req.params.batch_id) });
    if (!batch||batch.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Batch not found' });
    const students = await Student.find({ batch_id: batch.batch_id, dept_id: req.currentUser.dept_id });
    for (const s of students) { const u = await User.findOne({ user_id: s.student_id }); await s.deleteOne(); if(u) await u.deleteOne(); }
    return res.json({ message: `Deleted ${students.length} students from batch`, count: students.length });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/students/reset', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body||{}; if (!Array.isArray(data.students)) return res.status(400).json({ error: 'students array required' });
    const existing = await Student.find({ dept_id: req.currentUser.dept_id });
    for (const st of existing) { await AttendanceRecord.deleteMany({ student_id: st.student_id }); await Mark.deleteMany({ student_id: st.student_id }); await st.deleteOne(); }
    let created = 0;
    for (const item of data.students) {
      if (!item.roll_no||!item.name||!item.batch_id||!item.section_id||!item.email||!item.password) continue;
      const user = new User({ name: item.name.trim(), email: item.email.trim(), password_hash: hashPassword(item.password), role: 'STUDENT', dept_id: req.currentUser.dept_id }); await user.save();
      const s = new Student({ student_id: user.user_id, roll_no: item.roll_no.trim(), batch_id: parseInt(item.batch_id), section_id: parseInt(item.section_id), dept_id: req.currentUser.dept_id, email: item.email.trim(), phone: (item.phone||'').trim(), student_type: item.student_type||'Regular' }); await s.save(); created++;
    }
    return res.json({ message: 'Student reset completed', created });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

};
