const { tokenRequired, roleRequired } = require('../middleware/auth');
const { hashPassword, normalizeEmail } = require('../utils/helpers');
const {
  Batch, Section, Subject, User, Faculty, FacultyBatchSection, Student,
  Department, Semester, Program, Mark, TimetableEntry, AttendanceRecord,
} = require('../models');

module.exports = function(router) {

// ── Faculty Management ──────────────────────────────
router.get('/faculty', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const facs = await Faculty.find({ dept_id: req.currentUser.dept_id });
    const result = [];
    for (const f of facs) {
      const user = await User.findOne({ user_id: f.user_id });
      const allocs = await FacultyBatchSection.find({ faculty_id: f.faculty_id });
      const formatted = [];
      for (const a of allocs) {
        const sec = await Section.findOne({ section_id: a.section_id });
        const batch = await Batch.findOne({ batch_id: a.batch_id });
        const prog = batch ? await Program.findOne({ program_id: batch.program_id }) : null;
        formatted.push({ batch_id: a.batch_id, section_id: a.section_id, section_name: sec?sec.section_name:'Unknown', subject_code: a.subject_code, display: `${batch?batch.batch_name:'Unknown'}-${prog?prog.program_name:'Unknown'}-${sec?sec.section_name:'Unknown'}-${a.subject_code}` });
      }
      result.push({ id: f.faculty_id, name: user?user.name:null, email: user?user.email:null, phone: user?user.phone:null, dept_id: f.dept_id, allocations: formatted });
    }
    return res.json(result);
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/faculty', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data||!data.name||!data.email||!data.password) return res.status(400).json({ error: 'name, email, password are required' });
    const email = normalizeEmail(data.email);
    if (await User.findOne({ email })) return res.status(409).json({ error: 'Email already exists' });
    const user = new User({ name: data.name, email, password_hash: hashPassword(data.password), phone: data.phone, role: 'FACULTY', dept_id: req.currentUser.dept_id, college_id: req.currentUser.college_id });
    await user.save();
    const faculty = new Faculty({ user_id: user.user_id, dept_id: req.currentUser.dept_id });
    await faculty.save();
    return res.status(201).json({ id: faculty.faculty_id, name: user.name, email: user.email, phone: user.phone, dept_id: faculty.dept_id });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.delete('/faculty/:faculty_id', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const f = await Faculty.findOne({ faculty_id: parseInt(req.params.faculty_id) });
    if (!f || f.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Faculty not found' });
    const user = await User.findOne({ user_id: f.user_id });
    await FacultyBatchSection.deleteMany({ faculty_id: f.faculty_id });
    await f.deleteOne();
    if (user) await user.deleteOne();
    return res.json({ message: 'Faculty deleted' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.delete('/faculty/:faculty_id/allocations', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const f = await Faculty.findOne({ faculty_id: parseInt(req.params.faculty_id) });
    if (!f || f.dept_id !== req.currentUser.dept_id) return res.status(404).json({ error: 'Faculty not found' });
    const allocs = await FacultyBatchSection.find({ faculty_id: f.faculty_id });
    for (const a of allocs) await TimetableEntry.deleteMany({ section_id: a.section_id });
    const count = await FacultyBatchSection.countDocuments({ faculty_id: f.faculty_id });
    await FacultyBatchSection.deleteMany({ faculty_id: f.faculty_id });
    return res.json({ message: `Cleared ${count} allocations` });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.get('/faculty/:faculty_id/timetable', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const allocs = await FacultyBatchSection.find({ faculty_id: parseInt(req.params.faculty_id) });
    const output = [];
    for (const a of allocs) {
      const sec = await Section.findOne({ section_id: a.section_id });
      const batch = await Batch.findOne({ batch_id: a.batch_id });
      const subj = await Subject.findOne({ subject_code: a.subject_code });
      output.push({ batch_id: a.batch_id, batch_name: batch?batch.batch_name:null, section_id: a.section_id, section_name: sec?sec.section_name:null, subject_code: a.subject_code, subject_name: subj?subj.subject_name:null });
    }
    return res.json(output);
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.post('/faculty/:faculty_id/allocations', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data||!data.batch_id||!data.section_id||!data.subject_code) return res.status(400).json({ error: 'batch_id, section_id, subject_code are required' });
    const fid = parseInt(req.params.faculty_id);
    const f = await Faculty.findOne({ faculty_id: fid }); if (!f||f.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Faculty not found' });
    const batch = await Batch.findOne({ batch_id: data.batch_id }); const sec = await Section.findOne({ section_id: data.section_id });
    if (!batch||batch.dept_id!==req.currentUser.dept_id||!sec||sec.dept_id!==req.currentUser.dept_id||sec.batch_id!==data.batch_id) return res.status(400).json({ error: 'Invalid batch or section' });
    const subj = await Subject.findOne({ subject_code: data.subject_code }); if (!subj||subj.dept_id!==req.currentUser.dept_id) return res.status(400).json({ error: 'Invalid subject' });
    const existing = await FacultyBatchSection.findOne({ batch_id: data.batch_id, section_id: data.section_id, subject_code: data.subject_code });
    if (existing) { if (existing.faculty_id===fid) return res.status(409).json({ error: 'Allocation exists' }); return res.status(409).json({ error: 'This subject is already allocated for the section. Delete it before reassigning faculty.' }); }
    const alloc = new FacultyBatchSection({ faculty_id: fid, batch_id: data.batch_id, section_id: data.section_id, subject_code: data.subject_code }); await alloc.save();
    await TimetableEntry.deleteMany({ section_id: data.section_id });
    return res.status(201).json({ message: 'Allocation assigned' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

// ── Allocations ──────────────────────────────
router.get('/allocations', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const facs = await Faculty.find({ dept_id: req.currentUser.dept_id });
    const facIds = facs.map(f=>f.faculty_id);
    const allocs = facIds.length ? await FacultyBatchSection.find({ faculty_id: { $in: facIds } }) : [];
    const data = [];
    for (const a of allocs) {
      const fac = await Faculty.findOne({ faculty_id: a.faculty_id }); const user = fac ? await User.findOne({ user_id: fac.user_id }) : null;
      const sec = await Section.findOne({ section_id: a.section_id }); const batch = await Batch.findOne({ batch_id: a.batch_id }); const subj = await Subject.findOne({ subject_code: a.subject_code });
      data.push({ faculty_id: a.faculty_id, faculty_name: user?user.name:null, section_id: a.section_id, section_name: sec?sec.section_name:null, batch_id: a.batch_id, batch_name: batch?batch.batch_name:null, subject_code: a.subject_code, subject_name: subj?subj.subject_name:null });
    }
    return res.json(data);
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.delete('/allocations', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data||!data.faculty_id||!data.batch_id||!data.section_id||!data.subject_code) return res.status(400).json({ error: 'faculty_id, batch_id, section_id, subject_code are required' });
    const alloc = await FacultyBatchSection.findOne({ faculty_id: data.faculty_id, batch_id: data.batch_id, section_id: data.section_id, subject_code: data.subject_code });
    if (!alloc) return res.status(404).json({ error: 'Allocation not found' });
    await alloc.deleteOne(); await TimetableEntry.deleteMany({ section_id: data.section_id });
    return res.json({ message: 'Allocation deleted' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.put('/allocations', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const data = req.body;
    if (!data||!data.faculty_id||!data.batch_id||!data.section_id||!data.subject_code) return res.status(400).json({ error: 'faculty_id, batch_id, section_id, subject_code are required' });
    const f = await Faculty.findOne({ faculty_id: data.faculty_id }); if (!f||f.dept_id!==req.currentUser.dept_id) return res.status(404).json({ error: 'Faculty not found' });
    const alloc = await FacultyBatchSection.findOne({ batch_id: data.batch_id, section_id: data.section_id, subject_code: data.subject_code });
    if (!alloc) return res.status(404).json({ error: 'Allocation not found' });
    if (alloc.faculty_id === data.faculty_id) return res.json({ message: 'Allocation already assigned to this faculty' });
    await alloc.deleteOne();
    const newAlloc = new FacultyBatchSection({ faculty_id: data.faculty_id, batch_id: data.batch_id, section_id: data.section_id, subject_code: data.subject_code }); await newAlloc.save();
    await TimetableEntry.deleteMany({ section_id: data.section_id });
    return res.json({ message: 'Allocation reassigned successfully' });
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

router.get('/sections/:section_id/faculty', tokenRequired, roleRequired('DEPT_ADMIN'), async (req, res) => {
  try {
    const allocs = await FacultyBatchSection.find({ section_id: parseInt(req.params.section_id) });
    const facIds = [...new Set(allocs.map(a=>a.faculty_id))];
    const data = [];
    for (const fid of facIds) { const f = await Faculty.findOne({ faculty_id: fid }); const user = f ? await User.findOne({ user_id: f.user_id }) : null; data.push({ faculty_id: fid, name: user?user.name:null }); }
    return res.json(data);
  } catch(e) { return res.status(500).json({ error: e.message }); }
});

};
