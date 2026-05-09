const { tokenRequired, roleRequired } = require('../middleware/auth');
const { hashPassword, normalizeEmail } = require('../utils/helpers');
const {
  Batch, Section, Subject, User, Faculty, FacultyBatchSection, Student,
  Department, Semester, Program, Mark, TimetableEntry,
  SectionSubjectFormat, SectionSubjectAssignment, FormatSubject,
  AttendanceRecord,
} = require('../models');

const DEFAULT_SUBJECT_TYPES = ['Common', 'Elective', 'Open Elective'];

function normalizeSubjectType(st) {
  const v = (st || '').trim(); if (!v) return '';
  const low = v.toLowerCase();
  if (low === 'common') return 'Common';
  if (low === 'elective') return 'Elective';
  if (['open elective','open-elective','open_elective'].includes(low)) return 'Open Elective';
  return v;
}

function getDeptSubjectPrefix(dn) {
  const tokens = ((dn||'').toUpperCase().match(/[A-Za-z]+/g))||[];
  if (!tokens.length) return 'DP';
  let base = tokens[0];
  if (base.length>=3 && base.endsWith('E')) base=base.slice(0,-1);
  if (base.length<2) base=tokens.join('');
  return (base.slice(0,3)||'DP');
}

async function genSubjectCode(deptName, semNo) {
  const prefix = getDeptSubjectPrefix(deptName);
  const yn = Math.floor((semNo-1)/2)+1, si = semNo%2===1?1:2;
  const cb = `${prefix}${yn}${si}`;
  const existing = await Subject.find({ subject_code: new RegExp(`^${cb}\\d{2}$`) });
  let max=0;
  for (const s of existing) { const m=s.subject_code.match(new RegExp(`^${cb}(\\d{2})$`)); if(m) max=Math.max(max,parseInt(m[1])); }
  let n=max+1;
  while(true) { const c=`${cb}${String(n).padStart(2,'0')}`; if(!(await Subject.findOne({subject_code:c}))) return c; n++; }
}

module.exports = function(router) {

// ── Subjects ──────────────────────────────────
router.get('/subjects', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const q = { dept_id: req.currentUser.dept_id };
    if (req.query.batch_id) q.batch_id = parseInt(req.query.batch_id);
    if (req.query.program_id) q.program_id = parseInt(req.query.program_id);
    if (req.query.subject_type || req.query.type) q.subject_type = req.query.subject_type || req.query.type;
    if (req.query.section_id) {
      const sec = await Section.findOne({ section_id: parseInt(req.query.section_id) });
      if (!sec || sec.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
      const assigned = await SectionSubjectAssignment.find({ section_id: sec.section_id, semester: sec.current_semester });
      q.subject_code = { $in: assigned.map(a => a.subject_code) };
    }
    const subjects = await Subject.find(q).sort({ subject_type: 1, subject_code: 1 });
    return res.json(subjects.map(s => ({ code: s.subject_code, name: s.subject_name, semester: s.semester, credits: s.credits, periods: s.periods, subject_type: s.subject_type, batch_id: s.batch_id, program_id: s.program_id })));
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.get('/subjects/types', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const subjects = await Subject.find({ dept_id: req.currentUser.dept_id }).distinct('subject_type');
    const types = new Set(subjects.filter(Boolean).map(t => normalizeSubjectType(t)));
    DEFAULT_SUBJECT_TYPES.forEach(t => types.add(t));
    return res.json([...types].sort());
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/subjects', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data || !data.name || !data.subject_type || !data.credits || !data.periods)
      return res.status(400).json({ error: 'name, subject_type, credits, periods are required' });
    const nt = normalizeSubjectType(data.subject_type);
    if (!nt) return res.status(400).json({ error: 'subject_type is required' });
    let semester = null;
    const batchId = data.batch_id ? parseInt(data.batch_id) : null;
    const programId = data.program_id ? parseInt(data.program_id) : null;
    if (batchId) { const as = await Semester.findOne({ batch_id: batchId, is_active: true }); semester = as ? as.semester_no : 1; }
    if (!semester) semester = 1;
    let code = (data.code || '').trim().toUpperCase();
    if (code) { if (await Subject.findOne({ subject_code: code })) return res.status(409).json({ error: 'Subject code already exists' }); }
    else { const dept = await Department.findOne({ dept_id: req.currentUser.dept_id }); code = await genSubjectCode(dept ? dept.dept_name : '', semester); }
    const subject = new Subject({ subject_code: code, subject_name: data.name, semester: null, credits: parseFloat(data.credits), periods: parseInt(data.periods), subject_type: nt, dept_id: req.currentUser.dept_id, batch_id: batchId, program_id: programId });
    await subject.save();
    return res.status(201).json({ subject_code: subject.subject_code, subject_name: subject.subject_name, semester: subject.semester, credits: subject.credits, subject_type: subject.subject_type });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.delete('/subjects/:subject_code', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const s = await Subject.findOne({ subject_code: req.params.subject_code });
    if (!s || s.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Subject not found' });
    await s.deleteOne();
    return res.json({ message: 'Subject deleted' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.get('/batch-programs', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const batches = await Batch.find({ dept_id: req.currentUser.dept_id });
    const result = [];
    for (const b of batches) {
      const program = await Program.findOne({ program_id: b.program_id });
      const sections = await Section.find({ batch_id: b.batch_id });
      const activeSem = await Semester.findOne({ batch_id: b.batch_id, is_active: true });
      result.push({ batch_id: b.batch_id, batch_name: b.batch_name, program_id: program?program.program_id:null, program_name: program?program.program_name:null, current_semester: activeSem?activeSem.semester_no:1, section_count: sections.length, sections: sections.map(s=>({id:s.section_id,name:s.section_name,semester:s.current_semester})) });
    }
    return res.json(result);
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

// ── Subject Formats ──────────────────────────────────
router.post('/subjects/formats', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body || {};
    const { batch_id, semester, subjects: subjectsList = [] } = data;
    if (!batch_id || !semester) return res.status(400).json({ error: 'batch_id and semester are required' });
    const batch = await Batch.findOne({ batch_id }); if (!batch || batch.dept_id !== req.currentUser.dept_id) return res.status(400).json({ error: 'Invalid batch' });
    const sem = parseInt(semester);
    let fmt = await SectionSubjectFormat.findOne({ batch_id, semester: sem });
    if (!fmt) { fmt = new SectionSubjectFormat({ batch_id, semester: sem }); await fmt.save(); }
    await FormatSubject.deleteMany({ format_id: fmt.id });
    const seen = new Set();
    for (const item of subjectsList) {
      const fc = (item.code||'').trim().toUpperCase(); const st = normalizeSubjectType(item.type); let msc = (item.subject_code||'').trim().toUpperCase()||null;
      if (!fc || !st || seen.has(fc)) continue;
      if (st === 'Common') { if (!msc) return res.status(400).json({ error: `Common slot ${fc} must include a subject selection` }); const ms = await Subject.findOne({ subject_code: msc }); if (!ms || ms.dept_id !== req.currentUser.dept_id) return res.status(400).json({ error: `Subject ${msc} not found` }); } else { msc = null; }
      const fs = new FormatSubject({ format_id: fmt.id, subject_code: fc, subject_type: st, mapped_subject_code: msc }); await fs.save(); seen.add(fc);
    }
    const secIds = (await Section.find({ batch_id })).map(s => s.section_id);
    if (secIds.length) { await SectionSubjectAssignment.deleteMany({ section_id: { $in: secIds }, semester: sem }); await TimetableEntry.deleteMany({ section_id: { $in: secIds } }); }
    fmt.updated_at = new Date(); await fmt.save();
    return res.status(201).json({ message: 'Format defined', format_id: fmt.id });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.get('/subjects/formats/:batch_id/:semester', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const batchId = parseInt(req.params.batch_id), semester = parseInt(req.params.semester);
    const batch = await Batch.findOne({ batch_id: batchId }); if (!batch || batch.dept_id !== req.currentUser.dept_id) return res.status(400).json({ error: 'Invalid batch' });
    const fmt = await SectionSubjectFormat.findOne({ batch_id: batchId, semester });
    const formatSubjects = []; const availableTypes = new Set();
    if (fmt) {
      const items = await FormatSubject.find({ format_id: fmt.id });
      for (const item of items) {
        const ms = item.mapped_subject_code ? await Subject.findOne({ subject_code: item.mapped_subject_code }) : null;
        availableTypes.add(normalizeSubjectType(item.subject_type));
        formatSubjects.push({ code: item.subject_code, type: item.subject_type, subject_code: item.mapped_subject_code, subject_name: ms ? ms.subject_name : null });
      }
    }
    const allSubjects = await Subject.find({ dept_id: req.currentUser.dept_id }).sort({ subject_type: 1, subject_code: 1 });
    const byType = {};
    for (const s of allSubjects) { const nt = normalizeSubjectType(s.subject_type); availableTypes.add(nt); if (!byType[nt]) byType[nt]=[]; byType[nt].push({ code: s.subject_code, name: s.subject_name, type: nt }); }
    return res.json({ format_id: fmt?fmt.id:null, batch_id: batchId, semester, updated_at: fmt&&fmt.updated_at?fmt.updated_at.toISOString():null, format_subjects: formatSubjects, subject_types: [...new Set([...availableTypes,...DEFAULT_SUBJECT_TYPES])].sort(), available_subjects_by_type: byType });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

// ── Section Subject Assignments ──────────────────────
router.get('/sections/:section_id/assign-subjects', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sec = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!sec || sec.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    const assignments = await SectionSubjectAssignment.find({ section_id: sec.section_id, semester: sec.current_semester });
    return res.json(assignments.map(a => ({ format_code: a.format_code, subject_code: a.subject_code, subject_type: a.subject_type })));
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/sections/:section_id/assign-subjects', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sec = await Section.findOne({ section_id: parseInt(req.params.section_id) });
    if (!sec || sec.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Section not found' });
    const data = req.body || {}; const mappingList = data.subjects || [];
    const fmt = await SectionSubjectFormat.findOne({ batch_id: sec.batch_id, semester: sec.current_semester });
    if (!fmt) return res.status(400).json({ error: 'Format is not defined for this batch and semester' });
    const formatItems = await FormatSubject.find({ format_id: fmt.id });
    if (!formatItems.length) return res.status(400).json({ error: 'Format has no slots defined' });
    const mappingBySlot = {};
    for (const item of mappingList) { const sc = (item.format_code||item.code||'').trim().toUpperCase(); const ssc = (item.subject_code||'').trim().toUpperCase(); if (sc) mappingBySlot[sc] = ssc; }
    await SectionSubjectAssignment.deleteMany({ section_id: sec.section_id, semester: sec.current_semester });
    let inserted = 0; const used = new Set();
    for (const fi of formatItems) {
      const slotCode = fi.subject_code; const slotType = normalizeSubjectType(fi.subject_type);
      let selCode;
      if (slotType === 'Common') { selCode = (fi.mapped_subject_code||'').trim().toUpperCase(); if (!selCode) return res.status(400).json({ error: `Common slot ${slotCode} has no selected subject` }); }
      else { selCode = mappingBySlot[slotCode]||''; if (!selCode) return res.status(400).json({ error: `Please select a subject for slot ${slotCode}` }); }
      if (used.has(selCode)) return res.status(400).json({ error: `Subject ${selCode} selected more than once` });
      const subj = await Subject.findOne({ subject_code: selCode }); if (!subj || subj.dept_id !== req.currentUser.dept_id) return res.status(400).json({ error: `Subject ${selCode} is invalid` });
      if (normalizeSubjectType(subj.subject_type) !== slotType) return res.status(400).json({ error: `Subject ${selCode} does not match slot type ${slotType}` });
      const ssa = new SectionSubjectAssignment({ section_id: sec.section_id, semester: sec.current_semester, subject_code: selCode, format_code: slotCode, subject_type: slotType });
      await ssa.save(); inserted++; used.add(selCode);
    }
    await TimetableEntry.deleteMany({ section_id: sec.section_id });
    return res.status(201).json({ message: 'Subjects assigned to section', subject_count: inserted });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/subjects/clear', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const sc = await Subject.countDocuments({ dept_id: req.currentUser.dept_id });
    await Subject.deleteMany({ dept_id: req.currentUser.dept_id });
    return res.json({ message: `Cleared ${sc} subjects`, subject_count: sc, format_count: 0, format_subject_count: 0, assignment_count: 0 });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/subjects/reset', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body || {}; const subs = data.subjects;
    if (!Array.isArray(subs)) return res.status(400).json({ error: 'subjects array required' });
    await Subject.deleteMany({ dept_id: req.currentUser.dept_id });
    for (const item of subs) {
      if (!item.code||!item.name||!item.credits||!item.periods||!item.subject_type) continue;
      const s = new Subject({ subject_code: item.code.trim().toUpperCase(), subject_name: item.name.trim(), semester: item.semester?parseInt(item.semester):null, credits: parseFloat(item.credits), periods: parseInt(item.periods), subject_type: item.subject_type, dept_id: req.currentUser.dept_id, batch_id: item.batch_id?parseInt(item.batch_id):null, program_id: item.program_id?parseInt(item.program_id):null });
      await s.save();
    }
    return res.json({ message: 'Subject reset completed' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

};
