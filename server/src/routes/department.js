const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { tokenRequired, roleRequired } = require('../middleware/auth');
const { hashPassword, normalizeEmail } = require('../utils/helpers');
const config = require('../config');
const {
  Batch, Section, Subject, User, Faculty, FacultyBatchSection, Student,
  Department, College, Semester, Program, Mark, TimetableEntry,
  SectionSubjectFormat, SectionSubjectAssignment, FormatSubject,
  AttendanceRecord, AttendanceSession,
} = require('../models');
const {
  TIMETABLE_DAYS, TIMETABLE_SLOTS, NON_TEACHING_LABELS,
  getWeeklyClassTarget, getSectionSemesterSubjects, getSectionSubjectAllocations,
  validateSectionTimetableReadiness, getBusyFacultySlots,
  enrichTimetableEntries, buildTimetableGrid, generateSectionTimetable,
} = require('../utils/timetable');
const { buildTimetablePdf } = require('../utils/pdf');

const upload = multer({ dest: path.join(config.UPLOAD_FOLDER, '_tmp') });

const DEFAULT_SUBJECT_TYPES = ['Common', 'Elective', 'Open Elective'];

function normalizeSubjectType(st) {
  const v = (st || '').trim();
  if (!v) return '';
  const low = v.toLowerCase();
  if (low === 'common') return 'Common';
  if (low === 'elective') return 'Elective';
  if (['open elective', 'open-elective', 'open_elective'].includes(low)) return 'Open Elective';
  return v;
}

function subjectCodeSortKey(code) {
  const m = (code || '').toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return [code || '', 0];
  return [m[1], parseInt(m[2])];
}

function getDeptSubjectPrefix(deptName) {
  const tokens = ((deptName || '').toUpperCase().match(/[A-Za-z]+/g)) || [];
  if (!tokens.length) return 'DP';
  let base = tokens[0];
  if (base.length >= 3 && base.endsWith('E')) base = base.slice(0, -1);
  if (base.length < 2) base = tokens.join('');
  return (base.slice(0, 3) || 'DP');
}

function semesterToYearSem(semNo) {
  const yearNo = Math.floor((semNo - 1) / 2) + 1;
  const semInYear = semNo % 2 === 1 ? 1 : 2;
  return { yearNo, semInYear };
}

async function generateSubjectCodeForDept(deptName, semesterNo) {
  const prefix = getDeptSubjectPrefix(deptName);
  const { yearNo, semInYear } = semesterToYearSem(semesterNo);
  const codeBase = `${prefix}${yearNo}${semInYear}`;
  const existing = await Subject.find({ subject_code: new RegExp(`^${codeBase}\\d{2}$`) });
  let maxSerial = 0;
  for (const s of existing) {
    const m = s.subject_code.match(new RegExp(`^${codeBase}(\\d{2})$`));
    if (m) maxSerial = Math.max(maxSerial, parseInt(m[1]));
  }
  let next = maxSerial + 1;
  while (true) {
    const candidate = `${codeBase}${String(next).padStart(2, '0')}`;
    if (!(await Subject.findOne({ subject_code: candidate }))) return candidate;
    next++;
  }
}

async function clearBatchSubjectSetup(batchId, sectionIds) {
  const formats = await SectionSubjectFormat.find({ batch_id: batchId });
  const formatIds = formats.map((f) => f.id);
  if (formatIds.length) {
    await FormatSubject.deleteMany({ format_id: { $in: formatIds } });
    await SectionSubjectFormat.deleteMany({ batch_id: batchId });
  }
  let secIds = sectionIds;
  if (!secIds) {
    const secs = await Section.find({ batch_id: batchId });
    secIds = secs.map((s) => s.section_id);
  }
  if (secIds.length) {
    await SectionSubjectAssignment.deleteMany({ section_id: { $in: secIds } });
    await TimetableEntry.deleteMany({ section_id: { $in: secIds } });
  }
}

async function syncBatchActiveSemester(batchId, semesterNo) {
  await Semester.updateMany({ batch_id: batchId }, { is_active: false });
  let active = await Semester.findOne({ batch_id: batchId, semester_no: semesterNo });
  if (!active) {
    active = new Semester({ batch_id: batchId, semester_no: semesterNo, is_active: true });
    await active.save();
  } else {
    active.is_active = true;
    await active.save();
  }
  return active;
}

// ── Batches ──────────────────────────────────────────
router.get('/batches', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const batches = await Batch.find({ dept_id: req.currentUser.dept_id }).sort({ batch_name: -1, batch_id: 1 });
    const result = [];
    for (const b of batches) {
      const program = await Program.findOne({ program_id: b.program_id });
      const activeSem = await Semester.findOne({ batch_id: b.batch_id, is_active: true });
      result.push({
        id: b.batch_id, name: b.batch_name, program_id: b.program_id,
        program_name: program ? program.program_name : null,
        current_semester: activeSem ? activeSem.semester_no : null,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.post('/batches', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data || !data.name || !data.program_id) return res.status(400).json({ error: 'name and program_id are required' });
    const existing = await Batch.findOne({ batch_name: data.name, dept_id: req.currentUser.dept_id });
    if (existing) return res.status(409).json({ error: 'Batch name already exists in this department' });
    const program = await Program.findOne({ program_id: data.program_id });
    if (!program) return res.status(400).json({ error: 'Invalid program_id' });
    const yearMatch = String(data.name).trim().match(/^(\d{4})-(\d{2,4})$/);
    if (yearMatch) {
      const startYear = parseInt(yearMatch[1]);
      const endPart = yearMatch[2];
      const endYear = endPart.length === 4 ? parseInt(endPart) : parseInt(String(startYear).slice(0, 2) + endPart);
      const yearSpan = endYear - startYear;
      const expected = Math.floor(program.duration_semesters / 2);
      if (yearSpan !== expected) return res.status(400).json({ error: `Batch duration mismatch: program is ${program.duration_semesters} semesters, so batch should span ${expected} years.` });
    }
    const batch = new Batch({ batch_name: data.name, dept_id: req.currentUser.dept_id, program_id: data.program_id });
    await batch.save();
    for (let i = 1; i <= program.duration_semesters; i++) {
      const sem = new Semester({ batch_id: batch.batch_id, semester_no: i, is_active: i === 1 });
      await sem.save();
    }
    return res.status(201).json({ id: batch.batch_id, name: batch.batch_name });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// ── Programs ──────────────────────────────────────────
router.get('/programs', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const programs = await Program.find({});
    return res.json(programs.map((p) => ({ id: p.program_id, name: p.program_name, duration_semesters: p.duration_semesters })));
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.post('/programs', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data || !data.name) return res.status(400).json({ error: 'Program name required' });
    const program = new Program({ program_name: data.name, duration_semesters: data.duration_semesters || 8 });
    await program.save();
    return res.status(201).json({ id: program.program_id, name: program.program_name, duration_semesters: program.duration_semesters });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// ── Stats ──────────────────────────────────────────
router.get('/stats', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const deptId = req.currentUser.dept_id;
    const [sections, subjects, faculty, students] = await Promise.all([
      Section.countDocuments({ dept_id: deptId }),
      Subject.countDocuments({ dept_id: deptId }),
      Faculty.countDocuments({ dept_id: deptId }),
      Student.countDocuments({ dept_id: deptId }),
    ]);
    const facs = await Faculty.find({ dept_id: deptId });
    const facIds = facs.map((f) => f.faculty_id);
    const allocations = facIds.length ? await FacultyBatchSection.countDocuments({ faculty_id: { $in: facIds } }) : 0;
    return res.json({ sections, subjects, faculty, students, allocations });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// ── Sections CRUD ──────────────────────────────────
router.get('/sections', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sections = await Section.find({ dept_id: req.currentUser.dept_id }).sort({ section_name: 1 });
    const now = new Date();
    const result = [];
    for (const s of sections) {
      const batch = await Batch.findOne({ batch_id: s.batch_id });
      const pid = s.program_id || (batch ? batch.program_id : null);
      const program = pid ? await Program.findOne({ program_id: pid }) : null;
      let recentlyUpdated = false;
      if (s.updated_at) {
        recentlyUpdated = (now - s.updated_at) / 86400000 <= 30;
      }
      result.push({
        id: s.section_id, name: s.section_name, batch_id: s.batch_id,
        batch_name: batch ? batch.batch_name : null,
        program_id: program ? program.program_id : null,
        program_name: program ? program.program_name : null,
        current_semester: s.current_semester,
        updated_at: s.updated_at ? s.updated_at.toISOString() : null,
        recently_updated: recentlyUpdated,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.post('/sections', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data || !data.name || !data.batch_id) return res.status(400).json({ error: 'Name and batch_id are required' });
    const existing = await Section.findOne({ section_name: data.name, batch_id: data.batch_id });
    if (existing) return res.status(409).json({ error: 'Section already exists in this batch' });
    const batch = await Batch.findOne({ batch_id: data.batch_id });
    if (!batch || batch.dept_id !== req.currentUser.dept_id) return res.status(400).json({ error: 'Invalid batch' });
    const program = await Program.findOne({ program_id: batch.program_id });
    if (!program) return res.status(400).json({ error: 'Invalid program associated with selected batch' });
    const section = new Section({
      section_name: data.name, current_semester: data.current_semester || 1,
      batch_id: data.batch_id, dept_id: req.currentUser.dept_id, program_id: batch.program_id,
    });
    await section.save();
    await syncBatchActiveSemester(section.batch_id, section.current_semester || 1);
    const result = section.toDict();
    result.batch_name = batch.batch_name;
    result.program_name = program.program_name;
    return res.status(201).json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.put('/sections/:section_id', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const section = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!section || section.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    const data = req.body || {};
    const oldSemester = section.current_semester;
    const oldBatchId = section.batch_id;
    if (data.increment_semester) section.current_semester = (section.current_semester || 1) + 1;
    else if (data.current_semester != null) section.current_semester = parseInt(data.current_semester);
    if (data.batch_id != null) {
      const batch = await Batch.findOne({ batch_id: data.batch_id });
      if (!batch || batch.dept_id !== req.currentUser.dept_id) return res.status(400).json({ error: 'Invalid batch' });
      section.batch_id = data.batch_id;
    }
    if (data.program_id != null) {
      const program = await Program.findOne({ program_id: data.program_id });
      if (!program) return res.status(400).json({ error: 'Invalid program' });
      section.program_id = data.program_id;
    }
    if (oldSemester !== section.current_semester || oldBatchId !== section.batch_id) {
      await clearBatchSubjectSetup(oldBatchId, [section.section_id]);
      if (oldBatchId !== section.batch_id) await clearBatchSubjectSetup(section.batch_id, [section.section_id]);
    }
    section.updated_at = new Date();
    await TimetableEntry.deleteMany({ section_id: section.section_id });
    await syncBatchActiveSemester(section.batch_id, section.current_semester || 1);
    await section.save();
    const batch = await Batch.findOne({ batch_id: section.batch_id });
    const pid = section.program_id || (batch ? batch.program_id : null);
    const program = pid ? await Program.findOne({ program_id: pid }) : null;
    const result = section.toDict();
    result.batch_name = batch ? batch.batch_name : null;
    result.program_name = program ? program.program_name : null;
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.delete('/sections/:section_id', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const section = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!section || section.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    await section.deleteOne();
    return res.json({ message: 'Section deleted' });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.get('/sections/flat', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sections = await Section.find({ dept_id: req.currentUser.dept_id });
    const result = [];
    for (const s of sections) {
      const batch = await Batch.findOne({ batch_id: s.batch_id });
      result.push({ id: s.section_id, name: s.section_name, batch_id: s.batch_id, batch_name: batch ? batch.batch_name : null, current_semester: s.current_semester, dept_id: s.dept_id });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.delete('/sections/delete_group', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body || {};
    if (!data.batch_id || !data.program_id) return res.status(400).json({ error: 'batch_id and program_id are required' });
    const sections = await Section.find({ batch_id: data.batch_id, program_id: data.program_id, dept_id: req.currentUser.dept_id });
    if (!sections.length) return res.json({ message: 'No sections found', deleted: 0 });
    for (const s of sections) {
      await Student.deleteMany({ section_id: s.section_id });
      await TimetableEntry.deleteMany({ section_id: s.section_id });
      await s.deleteOne();
    }
    return res.json({ message: `Deleted ${sections.length} section(s)`, deleted: sections.length });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.put('/batches/:batch_id/sections', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const batch = await Batch.findOne({ batch_id: parseInt(req.params.batch_id) });
    if (!batch || batch.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Batch not found' });
    const data = req.body;
    if (!data || !data.current_semester) return res.status(400).json({ error: 'current_semester is required' });
    const newSem = parseInt(data.current_semester);
    const sections = await Section.find({ batch_id: batch.batch_id, dept_id: req.currentUser.dept_id });
    const changed = sections.some((s) => (s.current_semester || 1) !== newSem);
    if (changed) await clearBatchSubjectSetup(batch.batch_id, sections.map((s) => s.section_id));
    for (const s of sections) {
      s.current_semester = newSem;
      await TimetableEntry.deleteMany({ section_id: s.section_id });
      await s.save();
    }
    await syncBatchActiveSemester(batch.batch_id, newSem);
    return res.json({ message: `Updated ${sections.length} sections`, count: sections.length });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.delete('/batches/:batch_id/sections', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const batch = await Batch.findOne({ batch_id: parseInt(req.params.batch_id) });
    if (!batch || batch.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Batch not found' });
    const sections = await Section.find({ batch_id: batch.batch_id, dept_id: req.currentUser.dept_id });
    for (const s of sections) await s.deleteOne();
    return res.json({ message: `Deleted ${sections.length} sections`, count: sections.length });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// Mount sub-route modules
require('./dept_subjects')(router);
require('./dept_faculty')(router);
require('./dept_students')(router);

module.exports = router;
