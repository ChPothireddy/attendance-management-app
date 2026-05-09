const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('crypto');
const multer = require('multer');
const { tokenRequired, roleRequired } = require('../middleware/auth');
const config = require('../config');
const {
  Assignment, AssignmentSubmission, AttendanceRecord, AttendanceSession,
  Batch, Faculty, FacultyBatchSection, Mark, Section, Semester,
  Student, Subject, TimetableEntry, User,
} = require('../models');

const upload = multer({ dest: path.join(config.UPLOAD_FOLDER, '_tmp') });

function getFacultyProfile(currentUser) {
  return Faculty.findOne({ user_id: currentUser.user_id });
}

function buildUploadUrl(pathValue) {
  if (!pathValue) return null;
  return `/api/uploads/${pathValue.replace(/\\\\/g, '/')}`;
}

function saveUploadedFile(file, folderName) {
  if (!file) return { filePath: null, fileName: null };
  const uploadsDir = path.join(config.UPLOAD_FOLDER, folderName);
  fs.mkdirSync(uploadsDir, { recursive: true });
  const originalName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storedName = `${require('crypto').randomUUID().replace(/-/g, '')}_${originalName}`;
  const relativePath = `${folderName}/${storedName}`;
  fs.renameSync(file.path, path.join(uploadsDir, storedName));
  return { filePath: relativePath, fileName: originalName };
}

async function getAllocationContext(currentUser, sectionId, subjectCode) {
  const faculty = await getFacultyProfile(currentUser);
  if (!faculty) return { faculty: null, allocations: [] };
  const query = { faculty_id: faculty.faculty_id };
  if (sectionId != null) query.section_id = sectionId;
  if (subjectCode != null) query.subject_code = subjectCode;
  const allocations = await FacultyBatchSection.find(query);
  return { faculty, allocations };
}

// GET /api/faculty/allocations
router.get('/allocations', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const faculty = await getFacultyProfile(req.currentUser);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    const allocations = await FacultyBatchSection.find({ faculty_id: faculty.faculty_id }).sort({ section_id: 1, subject_code: 1 });
    const result = [];
    for (const a of allocations) {
      const section = await Section.findOne({ section_id: a.section_id });
      const subject = await Subject.findOne({ subject_code: a.subject_code });
      result.push({
        faculty_id: a.faculty_id, batch_id: a.batch_id, section_id: a.section_id,
        section_name: section ? section.section_name : null,
        current_semester: section ? section.current_semester : null,
        subject_code: a.subject_code, subject_id: a.subject_code,
        subject_name: subject ? subject.subject_name : a.subject_code,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/stats
router.get('/stats', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const faculty = await getFacultyProfile(req.currentUser);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    const allocations = await FacultyBatchSection.find({ faculty_id: faculty.faculty_id });
    const sectionIds = [...new Set(allocations.map((a) => a.section_id))].sort();
    const subjectCodes = [...new Set(allocations.map((a) => a.subject_code))].sort();
    const totalStudents = sectionIds.length ? await Student.countDocuments({ section_id: { $in: sectionIds } }) : 0;

    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    const todaySessions = await AttendanceSession.find({ faculty_id: faculty.faculty_id, date: { $gte: today, $lt: tomorrow } });
    const todaySessionIds = todaySessions.map((s) => s.session_id);
    const todayAttendance = todaySessionIds.length ? await AttendanceRecord.countDocuments({ session_id: { $in: todaySessionIds } }) : 0;
    const assignmentsCount = await Assignment.countDocuments({ faculty_id: faculty.faculty_id });
    const facultyAssignments = await Assignment.find({ faculty_id: faculty.faculty_id });
    const assignmentIds = facultyAssignments.map((a) => a.assignment_id);
    const submissionsCount = assignmentIds.length ? await AssignmentSubmission.countDocuments({ assignment_id: { $in: assignmentIds } }) : 0;

    return res.json({
      subjects: subjectCodes.length, sections: sectionIds.length,
      total_students: totalStudents, today_attendance: todayAttendance,
      allocations: allocations.length, assignments: assignmentsCount,
      submissions: submissionsCount,
    });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/timetable
router.get('/timetable', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const faculty = await getFacultyProfile(req.currentUser);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    const entries = await TimetableEntry.find({ faculty_id: faculty.faculty_id }).sort({ day_order: 1, slot_index: 1 });
    const result = [];
    for (const e of entries) {
      const section = await Section.findOne({ section_id: e.section_id });
      const batch = await Batch.findOne({ batch_id: e.batch_id });
      const subject = await Subject.findOne({ subject_code: e.subject_code });
      result.push({
        entry_id: e.entry_id, day_order: e.day_order, day_name: e.day_name,
        slot_index: e.slot_index, slot_label: e.slot_label,
        section_id: e.section_id, section_name: section ? section.section_name : null,
        batch_id: e.batch_id, batch_name: batch ? batch.batch_name : null,
        subject_code: e.subject_code, subject_name: subject ? subject.subject_name : null,
        semester: section ? section.current_semester : null,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/students/:section_id
router.get('/students/:section_id', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const sectionId = parseInt(req.params.section_id);
    const { faculty, allocations } = await getAllocationContext(req.currentUser, sectionId);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    if (!allocations.length) return res.status(403).json({ error: 'Not allocated to this section' });
    const students = await Student.find({ section_id: sectionId }).sort({ roll_no: 1 });
    const result = [];
    for (const s of students) {
      const user = await User.findOne({ user_id: s.student_id });
      result.push({
        id: s.student_id, student_id: s.student_id, roll_no: s.roll_no,
        enrollment_no: s.roll_no, name: user ? user.name : s.roll_no, email: s.email,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// POST /api/faculty/attendance
router.post('/attendance', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const data = req.body;
    const required = ['subject_code', 'section_id', 'date', 'records'];
    if (!data || !required.every((f) => data[f])) {
      return res.status(400).json({ error: 'subject_code, section_id, date, and records are required' });
    }
    const { faculty, allocations } = await getAllocationContext(req.currentUser, data.section_id, data.subject_code);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    if (!allocations.length) return res.status(403).json({ error: 'Not allocated to this section/subject' });
    const allocation = allocations[0];
    const sessionDate = new Date(data.date);
    const section = await Section.findOne({ section_id: allocation.section_id });

    let semester = await Semester.findOne({ batch_id: allocation.batch_id, is_active: true });
    if (!semester) semester = await Semester.findOne({ batch_id: allocation.batch_id, semester_no: section.current_semester });
    if (!semester) {
      semester = new Semester({ batch_id: allocation.batch_id, semester_no: section.current_semester, is_active: true });
      await semester.save();
    }

    let session = await AttendanceSession.findOne({
      semester_id: semester.semester_id, batch_id: allocation.batch_id,
      section_id: allocation.section_id, faculty_id: faculty.faculty_id,
      date: sessionDate, subject_code: allocation.subject_code,
    });
    if (!session) {
      session = new AttendanceSession({
        semester_id: semester.semester_id, batch_id: allocation.batch_id,
        section_id: allocation.section_id, faculty_id: faculty.faculty_id,
        date: sessionDate, subject_code: allocation.subject_code,
      });
      await session.save();
    }

    let saved = 0;
    for (const record of data.records) {
      const status = (record.status || 'present').toLowerCase().startsWith('p') ? 'P' : 'A';
      await AttendanceRecord.findOneAndUpdate(
        { session_id: session.session_id, student_id: record.student_id },
        { status },
        { upsert: true }
      );
      saved++;
    }
    return res.json({ message: `Attendance saved for ${saved} students`, count: saved });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/attendance
router.get('/attendance', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const subjectCode = req.query.subject_code || req.query.subject_id;
    const sectionId = req.query.section_id ? parseInt(req.query.section_id) : null;
    const attDate = req.query.date;
    const faculty = await getFacultyProfile(req.currentUser);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });

    const query = { faculty_id: faculty.faculty_id };
    if (subjectCode) query.subject_code = subjectCode;
    if (sectionId) query.section_id = sectionId;
    if (attDate) {
      const d = new Date(attDate); d.setHours(0, 0, 0, 0);
      const d2 = new Date(d); d2.setDate(d2.getDate() + 1);
      query.date = { $gte: d, $lt: d2 };
    }
    const sessions = await AttendanceSession.find(query);
    if (!sessions.length) return res.json([]);
    const sessionIds = sessions.map((s) => s.session_id);
    const sessionMap = {};
    sessions.forEach((s) => { sessionMap[s.session_id] = s; });
    const records = await AttendanceRecord.find({ session_id: { $in: sessionIds } });
    const result = records.map((r) => {
      const s = sessionMap[r.session_id];
      return {
        session_id: r.session_id, student_id: r.student_id,
        subject_code: s.subject_code, section_id: s.section_id,
        date: s.date.toISOString().split('T')[0],
        status: r.status === 'P' ? 'present' : 'absent',
      };
    });
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/attendance/report
router.get('/attendance/report', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const subjectCode = req.query.subject_code || req.query.subject_id;
    const sectionId = req.query.section_id ? parseInt(req.query.section_id) : null;
    if (!subjectCode || !sectionId) return res.status(400).json({ error: 'subject_code and section_id are required' });
    const { faculty, allocations } = await getAllocationContext(req.currentUser, sectionId, subjectCode);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    if (!allocations.length) return res.status(403).json({ error: 'Not allocated to this section/subject' });
    const students = await Student.find({ section_id: sectionId }).sort({ roll_no: 1 });
    const sessions = await AttendanceSession.find({ section_id: sectionId, subject_code: subjectCode });
    const sessionIds = sessions.map((s) => s.session_id);
    const records = sessionIds.length ? await AttendanceRecord.find({ session_id: { $in: sessionIds } }) : [];
    const recordsByStudent = {};
    records.forEach((r) => { (recordsByStudent[r.student_id] = recordsByStudent[r.student_id] || []).push(r); });
    const report = [];
    for (const student of students) {
      const user = await User.findOne({ user_id: student.student_id });
      const sr = recordsByStudent[student.student_id] || [];
      const total = sr.length;
      const present = sr.filter((r) => r.status === 'P').length;
      report.push({
        student_id: student.student_id, student_name: user ? user.name : student.roll_no,
        roll_no: student.roll_no, enrollment_no: student.roll_no,
        total_classes: total, present, late: 0, absent: total - present,
        percentage: total ? Math.round((present / total) * 1000) / 10 : 0,
      });
    }
    return res.json(report);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// POST /api/faculty/marks
router.post('/marks', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const data = req.body;
    const required = ['subject_code', 'section_id', 'exam_type', 'max_marks', 'records'];
    if (!data || !required.every((f) => data[f])) {
      return res.status(400).json({ error: 'subject_code, section_id, exam_type, max_marks, and records are required' });
    }
    const { faculty, allocations } = await getAllocationContext(req.currentUser, data.section_id, data.subject_code);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    if (!allocations.length) return res.status(403).json({ error: 'Not allocated to this section/subject' });
    let saved = 0;
    for (const record of data.records) {
      const obtainedMarks = parseFloat(record.obtained_marks || 0);
      const remarks = record.remarks || '';
      await Mark.findOneAndUpdate(
        { student_id: record.student_id, subject_code: data.subject_code, exam_type: data.exam_type },
        { max_marks: parseFloat(data.max_marks), obtained_marks: obtainedMarks, remarks },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      saved++;
    }
    return res.json({ message: `Marks saved for ${saved} students`, count: saved });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/marks
router.get('/marks', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const subjectCode = req.query.subject_code || req.query.subject_id;
    const sectionId = req.query.section_id ? parseInt(req.query.section_id) : null;
    const examType = req.query.exam_type;
    if (!subjectCode) return res.status(400).json({ error: 'subject_code is required' });
    const { faculty, allocations } = await getAllocationContext(req.currentUser, sectionId, subjectCode);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    if (!allocations.length) return res.status(403).json({ error: 'Not allocated to this section/subject' });
    const query = { subject_code: subjectCode };
    if (examType) query.exam_type = examType;
    if (sectionId) {
      const students = await Student.find({ section_id: sectionId });
      query.student_id = { $in: students.map((s) => s.student_id) };
    }
    const marks = await Mark.find(query);
    return res.json(marks.map((m) => m.toDict()));
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/marks/report
router.get('/marks/report', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const subjectCode = req.query.subject_code || req.query.subject_id;
    const sectionId = req.query.section_id ? parseInt(req.query.section_id) : null;
    if (!subjectCode || !sectionId) return res.status(400).json({ error: 'subject_code and section_id are required' });
    const { faculty, allocations } = await getAllocationContext(req.currentUser, sectionId, subjectCode);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    if (!allocations.length) return res.status(403).json({ error: 'Not allocated to this section/subject' });
    const students = await Student.find({ section_id: sectionId }).sort({ roll_no: 1 });
    const studentIds = students.map((s) => s.student_id);
    const marks = studentIds.length ? await Mark.find({ subject_code: subjectCode, student_id: { $in: studentIds } }) : [];
    const marksByStudent = {};
    marks.forEach((m) => { (marksByStudent[m.student_id] = marksByStudent[m.student_id] || []).push(m); });
    const report = [];
    for (const student of students) {
      const user = await User.findOne({ user_id: student.student_id });
      const sm = marksByStudent[student.student_id] || [];
      const marksData = {};
      let totalObtained = 0, totalMax = 0;
      for (const m of sm) {
        const pct = m.max_marks ? Math.round((m.obtained_marks / m.max_marks) * 1000) / 10 : 0;
        marksData[m.exam_type] = { obtained: m.obtained_marks, max: m.max_marks, percentage: pct, remarks: m.remarks };
        totalObtained += m.obtained_marks;
        totalMax += m.max_marks;
      }
      report.push({
        student_id: student.student_id, student_name: user ? user.name : student.roll_no,
        roll_no: student.roll_no, enrollment_no: student.roll_no,
        marks: marksData, total_obtained: totalObtained, total_max: totalMax,
        overall_percentage: totalMax ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0,
      });
    }
    return res.json(report);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/assignments
router.get('/assignments', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const faculty = await getFacultyProfile(req.currentUser);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    const assignments = await Assignment.find({ faculty_id: faculty.faculty_id }).sort({ created_at: -1 });
    const result = [];
    for (const a of assignments) {
      const section = await Section.findOne({ section_id: a.section_id });
      const subject = await Subject.findOne({ subject_code: a.subject_code });
      const submissionsCount = await AssignmentSubmission.countDocuments({ assignment_id: a.assignment_id });
      const totalStudents = await Student.countDocuments({ section_id: a.section_id });
      result.push({
        ...a.toDict(), section_name: section ? section.section_name : null,
        subject_name: subject ? subject.subject_name : a.subject_code,
        attachment_url: buildUploadUrl(a.attachment_path),
        submissions_count: submissionsCount, total_students: totalStudents,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// POST /api/faculty/assignments
router.post('/assignments', tokenRequired, roleRequired('FACULTY'), upload.single('attachment'), async (req, res) => {
  try {
    const faculty = await getFacultyProfile(req.currentUser);
    if (!faculty) return res.status(404).json({ error: 'Faculty not found' });
    const title = (req.body.title || '').trim();
    const description = (req.body.description || '').trim();
    const subjectCode = (req.body.subject_code || '').trim();
    const sectionId = parseInt(req.body.section_id);
    const dueDateValue = req.body.due_date;
    const marksSlot = (req.body.marks_slot || '').trim() || null;
    const maxMarks = req.body.max_marks ? parseFloat(req.body.max_marks) : null;
    if (!title || !subjectCode || !sectionId) {
      return res.status(400).json({ error: 'title, subject_code, and section_id are required' });
    }
    const { allocations } = await getAllocationContext(req.currentUser, sectionId, subjectCode);
    if (!allocations.length) return res.status(403).json({ error: 'Not allocated to this section/subject' });
    const dueDate = dueDateValue ? new Date(dueDateValue) : null;
    const { filePath, fileName } = saveUploadedFile(req.file, 'assignments');
    const assignment = new Assignment({
      title, description, subject_code: subjectCode,
      batch_id: allocations[0].batch_id, section_id: sectionId,
      faculty_id: faculty.faculty_id, due_date: dueDate,
      marks_slot: marksSlot, max_marks: maxMarks,
      attachment_name: fileName, attachment_path: filePath,
    });
    await assignment.save();
    return res.status(201).json({ ...assignment.toDict(), attachment_url: buildUploadUrl(assignment.attachment_path) });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/faculty/assignments/:id/submissions
router.get('/assignments/:assignment_id/submissions', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const faculty = await getFacultyProfile(req.currentUser);
    const assignment = await Assignment.findOne({ assignment_id: parseInt(req.params.assignment_id) });
    if (!faculty || !assignment || assignment.faculty_id !== faculty.faculty_id) {
      return res.status(404).json({ error: 'Assignment not found' });
    }
    const students = await Student.find({ section_id: assignment.section_id }).sort({ roll_no: 1 });
    const submissions = await AssignmentSubmission.find({ assignment_id: assignment.assignment_id });
    const subsByStudent = {};
    submissions.forEach((s) => { subsByStudent[s.student_id] = s; });
    const result = [];
    for (const student of students) {
      const user = await User.findOne({ user_id: student.student_id });
      const sub = subsByStudent[student.student_id];
      result.push({
        student_id: student.student_id, student_name: user ? user.name : student.roll_no,
        roll_no: student.roll_no, submitted: !!sub,
        submission_id: sub ? sub.submission_id : null,
        submitted_at: sub && sub.submitted_at ? sub.submitted_at.toISOString() : null,
        file_name: sub ? sub.file_name : null,
        file_url: sub ? buildUploadUrl(sub.file_path) : null,
        marks_awarded: sub ? sub.marks_awarded : null,
        feedback: sub ? sub.feedback : '',
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// POST /api/faculty/assignments/:id/submissions/:student_id/grade
router.post('/assignments/:assignment_id/submissions/:student_id/grade', tokenRequired, roleRequired('FACULTY'), async (req, res) => {
  try {
    const faculty = await getFacultyProfile(req.currentUser);
    const assignment = await Assignment.findOne({ assignment_id: parseInt(req.params.assignment_id) });
    if (!faculty || !assignment || assignment.faculty_id !== faculty.faculty_id) {
      return res.status(404).json({ error: 'Assignment not found' });
    }
    const studentId = parseInt(req.params.student_id);
    const submission = await AssignmentSubmission.findOne({ assignment_id: assignment.assignment_id, student_id: studentId });
    if (!submission) return res.status(404).json({ error: 'Submission not found' });
    const data = req.body || {};
    if (data.marks_awarded !== undefined) submission.marks_awarded = data.marks_awarded;
    if (data.feedback !== undefined) submission.feedback = data.feedback;

    if (assignment.marks_slot && assignment.max_marks && submission.marks_awarded != null) {
      await Mark.findOneAndUpdate(
        { student_id: studentId, subject_code: assignment.subject_code, exam_type: assignment.marks_slot },
        {
          max_marks: assignment.max_marks,
          obtained_marks: parseFloat(submission.marks_awarded),
          remarks: submission.feedback || `Graded from assignment ${assignment.title}`,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }
    await submission.save();
    return res.json({ message: 'Submission graded successfully' });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

module.exports = router;
