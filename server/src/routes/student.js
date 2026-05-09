const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { tokenRequired, roleRequired } = require('../middleware/auth');
const config = require('../config');
const {
  Assignment, AssignmentSubmission, AttendanceRecord, AttendanceSession,
  Mark, Section, Student, Subject,
} = require('../models');

const upload = multer({ dest: path.join(config.UPLOAD_FOLDER, '_tmp') });

function getStudentProfile(currentUser) {
  return Student.findOne({ $or: [{ student_id: currentUser.user_id }, { email: currentUser.email }] });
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

// GET /api/student/stats
router.get('/stats', tokenRequired, roleRequired('STUDENT'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const section = await Section.findOne({ section_id: student.section_id });
    const currentSemester = section ? section.current_semester : null;
    const totalClasses = await AttendanceRecord.countDocuments({ student_id: student.student_id });
    const presentCount = await AttendanceRecord.countDocuments({ student_id: student.student_id, status: 'P' });
    const attendancePct = totalClasses > 0 ? Math.round((presentCount / totalClasses) * 1000) / 10 : 0;
    const subjectQuery = { dept_id: student.dept_id };
    if (currentSemester != null) subjectQuery.semester = currentSemester;
    const subjectCount = await Subject.countDocuments(subjectQuery);
    const marks = await Mark.find({ student_id: student.student_id });
    const totalObtained = marks.reduce((s, m) => s + m.obtained_marks, 0);
    const totalMax = marks.reduce((s, m) => s + m.max_marks, 0);
    const avgMarks = totalMax > 0 ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0;
    const totalAssignments = await Assignment.countDocuments({ section_id: student.section_id });
    const submittedAssignments = await AssignmentSubmission.countDocuments({ student_id: student.student_id });
    return res.json({
      subjects: subjectCount, total_classes: totalClasses, present: presentCount,
      attendance_percentage: attendancePct, avg_marks: avgMarks,
      total_exams: marks.length, total_assignments: totalAssignments,
      submitted_assignments: submittedAssignments, current_semester: currentSemester,
    });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/student/attendance
router.get('/attendance', tokenRequired, roleRequired('STUDENT'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const subjectCode = req.query.subject_code;
    const records = await AttendanceRecord.find({ student_id: student.student_id });
    const result = [];
    for (const record of records) {
      const session = await AttendanceSession.findOne({ session_id: record.session_id });
      if (!session) continue;
      if (subjectCode && session.subject_code !== subjectCode) continue;
      result.push({
        session_id: record.session_id, subject_code: session.subject_code,
        date: session.date.toISOString().split('T')[0], status: record.status,
      });
    }
    result.sort((a, b) => b.date.localeCompare(a.date));
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/student/attendance/summary
router.get('/attendance/summary', tokenRequired, roleRequired('STUDENT'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const records = await AttendanceRecord.find({ student_id: student.student_id });
    const summary = {};
    for (const record of records) {
      const session = await AttendanceSession.findOne({ session_id: record.session_id });
      if (!session) continue;
      const sc = session.subject_code;
      if (!summary[sc]) summary[sc] = { total: 0, present: 0, absent: 0 };
      summary[sc].total++;
      if (record.status === 'P') summary[sc].present++; else summary[sc].absent++;
    }
    const result = [];
    for (const [sc, data] of Object.entries(summary).sort()) {
      const subject = await Subject.findOne({ subject_code: sc });
      result.push({
        subject_id: sc, subject_code: sc,
        subject_name: subject ? subject.subject_name : sc,
        total: data.total, present: data.present, absent: data.absent,
        percentage: data.total > 0 ? Math.round((data.present / data.total) * 1000) / 10 : 0,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/student/marks
router.get('/marks', tokenRequired, roleRequired('STUDENT'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const subjectCode = req.query.subject_code || req.query.subject_id;
    const query = { student_id: student.student_id };
    if (subjectCode) query.subject_code = subjectCode;
    const marks = await Mark.find(query).sort({ subject_code: 1, exam_type: 1 });
    return res.json(marks.map((m) => m.toDict()));
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/student/marks/summary
router.get('/marks/summary', tokenRequired, roleRequired('STUDENT'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const marks = await Mark.find({ student_id: student.student_id });
    const grouped = {};
    marks.forEach((m) => { (grouped[m.subject_code] = grouped[m.subject_code] || []).push(m); });
    const result = [];
    for (const [sc, subjectMarks] of Object.entries(grouped).sort()) {
      const subject = await Subject.findOne({ subject_code: sc });
      const marksData = {};
      let totalObtained = 0, totalMax = 0;
      for (const m of subjectMarks) {
        const pct = m.max_marks ? Math.round((m.obtained_marks / m.max_marks) * 1000) / 10 : 0;
        marksData[m.exam_type] = { obtained: m.obtained_marks, max: m.max_marks, percentage: pct, remarks: m.remarks };
        totalObtained += m.obtained_marks;
        totalMax += m.max_marks;
      }
      result.push({
        subject_id: sc, subject_code: sc,
        subject_name: subject ? subject.subject_name : sc,
        marks: marksData, total_obtained: totalObtained, total_max: totalMax,
        overall_percentage: totalMax ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0,
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/student/subjects
router.get('/subjects', tokenRequired, roleRequired('STUDENT'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const section = await Section.findOne({ section_id: student.section_id });
    const currentSemester = section ? section.current_semester : null;
    const query = { dept_id: student.dept_id };
    if (currentSemester != null) query.semester = currentSemester;
    const subjects = await Subject.find(query).sort({ subject_code: 1 });
    return res.json(subjects.map((s) => s.toDict()));
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// GET /api/student/assignments
router.get('/assignments', tokenRequired, roleRequired('STUDENT'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const assignments = await Assignment.find({ section_id: student.section_id }).sort({ created_at: -1 });
    const submissions = await AssignmentSubmission.find({ student_id: student.student_id });
    const subsByAssignment = {};
    submissions.forEach((s) => { subsByAssignment[s.assignment_id] = s; });
    const result = [];
    for (const a of assignments) {
      const sub = subsByAssignment[a.assignment_id];
      const subject = await Subject.findOne({ subject_code: a.subject_code });
      result.push({
        ...a.toDict(),
        subject_name: subject ? subject.subject_name : a.subject_code,
        attachment_url: buildUploadUrl(a.attachment_path),
        submitted: !!sub, submission_id: sub ? sub.submission_id : null,
        submission_file_name: sub ? sub.file_name : null,
        submission_file_url: sub ? buildUploadUrl(sub.file_path) : null,
        submitted_at: sub && sub.submitted_at ? sub.submitted_at.toISOString() : null,
        marks_awarded: sub ? sub.marks_awarded : null,
        feedback: sub ? sub.feedback : '',
      });
    }
    return res.json(result);
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

// POST /api/student/assignments/:id/submit
router.post('/assignments/:assignment_id/submit', tokenRequired, roleRequired('STUDENT'), upload.single('submission'), async (req, res) => {
  try {
    const student = await getStudentProfile(req.currentUser);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const assignment = await Assignment.findOne({ assignment_id: parseInt(req.params.assignment_id) });
    if (!assignment || assignment.section_id !== student.section_id) {
      return res.status(404).json({ error: 'Assignment not found' });
    }
    const { filePath, fileName } = saveUploadedFile(req.file, 'submissions');
    if (!filePath) return res.status(400).json({ error: 'Submission file is required' });
    let submission = await AssignmentSubmission.findOne({ assignment_id: assignment.assignment_id, student_id: student.student_id });
    if (!submission) {
      submission = new AssignmentSubmission({ assignment_id: assignment.assignment_id, student_id: student.student_id });
    }
    submission.file_path = filePath;
    submission.file_name = fileName;
    submission.submitted_at = new Date();
    await submission.save();
    return res.json({
      message: 'Assignment submitted successfully',
      submission_id: submission.submission_id,
      file_name: submission.file_name,
      file_url: buildUploadUrl(submission.file_path),
    });
  } catch (err) { return res.status(500).json({ error: err.message }); }
});

module.exports = router;
