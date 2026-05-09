const express = require('express');
const router = express.Router();
const { tokenRequired, roleRequired } = require('../middleware/auth');
const { hashPassword, normalizeEmail } = require('../utils/helpers');
const { College, Department, User, Faculty, Student, Section, Batch, Mark, AttendanceRecord } = require('../models');
const crypto = require('crypto');

function getCollegeScope(currentUser) {
  return currentUser.college_id;
}

// POST /api/admin/register-college
router.post('/register-college', async (req, res) => {
  try {
    const data = req.body || {};
    const required = ['college_name', 'admin_name', 'admin_email', 'password'];
    if (!required.every((f) => data[f])) {
      return res.status(400).json({ error: 'college_name, admin_name, admin_email, and password are required' });
    }
    const collegeName = data.college_name.trim();
    const adminEmail = normalizeEmail(data.admin_email);
    if (await College.findOne({ college_name: collegeName })) {
      return res.status(409).json({ error: 'College already exists' });
    }
    if (await User.findOne({ email: adminEmail })) {
      return res.status(409).json({ error: 'Email already exists' });
    }
    const college = new College({ college_name: collegeName });
    await college.save();
    const user = new User({
      name: data.admin_name.trim(), email: adminEmail,
      password_hash: hashPassword(data.password), role: 'SUPER_ADMIN',
      college_id: college.college_id,
    });
    await user.save();
    return res.status(201).json({
      message: 'College registered successfully',
      college: college.toDict(), super_admin: user.toDict(),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/stats
router.get('/stats', tokenRequired, roleRequired('SUPER_ADMIN'), async (req, res) => {
  try {
    const collegeId = getCollegeScope(req.currentUser);
    const departments = await Department.find({ college_id: collegeId });
    const deptIds = departments.map((d) => d.dept_id);
    const [facultyCount, studentCount, sectionCount, batchCount, deptAdminCount] = await Promise.all([
      deptIds.length ? Faculty.countDocuments({ dept_id: { $in: deptIds } }) : 0,
      deptIds.length ? Student.countDocuments({ dept_id: { $in: deptIds } }) : 0,
      deptIds.length ? Section.countDocuments({ dept_id: { $in: deptIds } }) : 0,
      deptIds.length ? Batch.countDocuments({ dept_id: { $in: deptIds } }) : 0,
      User.countDocuments({ role: 'DEPT_ADMIN', college_id: collegeId }),
    ]);
    const college = await College.findOne({ college_id: collegeId });
    return res.json({
      college_name: college ? college.college_name : null,
      departments: deptIds.length, dept_admins: deptAdminCount,
      faculty: facultyCount, students: studentCount,
      sections: sectionCount, batches: batchCount,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/college
router.get('/college', tokenRequired, roleRequired('SUPER_ADMIN'), async (req, res) => {
  try {
    const college = await College.findOne({ college_id: req.currentUser.college_id });
    if (!college) return res.status(404).json({ error: 'College not found' });
    return res.json(college.toDict());
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/departments
router.get('/departments', tokenRequired, roleRequired('SUPER_ADMIN'), async (req, res) => {
  try {
    const departments = await Department.find({ college_id: req.currentUser.college_id }).sort({ dept_name: 1 });
    const result = [];
    for (const dept of departments) {
      const deptAdmin = await User.findOne({ role: 'DEPT_ADMIN', dept_id: dept.dept_id });
      result.push({
        ...dept.toDict(),
        dept_admin_name: deptAdmin ? deptAdmin.name : null,
        dept_admin_email: deptAdmin ? deptAdmin.email : null,
      });
    }
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/departments
router.post('/departments', tokenRequired, roleRequired('SUPER_ADMIN'), async (req, res) => {
  try {
    const data = req.body || {};
    const required = ['department_name', 'admin_name', 'admin_email'];
    if (!required.every((f) => data[f])) {
      return res.status(400).json({ error: 'department_name, admin_name, and admin_email are required' });
    }
    const deptName = data.department_name.trim();
    const adminEmail = normalizeEmail(data.admin_email);
    const adminPassword = (data.admin_password || crypto.randomBytes(6).toString('hex')).replace(/[-_]/g, '');
    if (await Department.findOne({ college_id: req.currentUser.college_id, dept_name: deptName })) {
      return res.status(409).json({ error: 'Department already exists for this college' });
    }
    if (await User.findOne({ email: adminEmail })) {
      return res.status(409).json({ error: 'Admin email already exists' });
    }
    const department = new Department({ dept_name: deptName, college_id: req.currentUser.college_id });
    await department.save();
    const deptAdmin = new User({
      name: data.admin_name.trim(), email: adminEmail,
      password_hash: hashPassword(adminPassword), role: 'DEPT_ADMIN',
      dept_id: department.dept_id, college_id: req.currentUser.college_id,
    });
    await deptAdmin.save();
    return res.status(201).json({
      department: department.toDict(),
      dept_admin: { name: deptAdmin.name, email: deptAdmin.email, password: adminPassword },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/students/explorer
router.get('/students/explorer', tokenRequired, roleRequired('SUPER_ADMIN'), async (req, res) => {
  try {
    const collegeId = req.currentUser.college_id;
    const deptId = req.query.department_id ? parseInt(req.query.department_id) : null;
    const batchId = req.query.batch_id ? parseInt(req.query.batch_id) : null;
    const sectionId = req.query.section_id ? parseInt(req.query.section_id) : null;
    const search = (req.query.search || '').trim().toLowerCase();

    const departments = await Department.find({ college_id: collegeId }).sort({ dept_name: 1 });
    const allowedDeptIds = departments.map((d) => d.dept_id);

    let batchQuery = { dept_id: { $in: allowedDeptIds } };
    if (deptId) batchQuery.dept_id = deptId;
    const batches = await Batch.find(batchQuery).sort({ batch_name: -1 });

    let sectionQuery = { dept_id: { $in: allowedDeptIds } };
    if (deptId) sectionQuery.dept_id = deptId;
    if (batchId) sectionQuery.batch_id = batchId;
    const sections = await Section.find(sectionQuery).sort({ section_name: 1 });

    let studentQuery = { dept_id: { $in: allowedDeptIds } };
    if (deptId) studentQuery.dept_id = deptId;
    if (batchId) studentQuery.batch_id = batchId;
    if (sectionId) studentQuery.section_id = sectionId;
    const students = await Student.find(studentQuery).sort({ roll_no: 1 });

    const studentRows = [];
    for (const student of students) {
      const user = await User.findOne({ user_id: student.student_id });
      const section = await Section.findOne({ section_id: student.section_id });
      const batch = await Batch.findOne({ batch_id: student.batch_id });

      if (search) {
        const joined = [student.roll_no, user ? user.name : '', section ? section.section_name : '', batch ? batch.batch_name : ''].join(' ').toLowerCase();
        if (!joined.includes(search)) continue;
      }

      const totalClasses = await AttendanceRecord.countDocuments({ student_id: student.student_id });
      const presentCount = await AttendanceRecord.countDocuments({ student_id: student.student_id, status: 'P' });
      const attendancePct = totalClasses ? Math.round((presentCount / totalClasses) * 1000) / 10 : 0;

      const marks = await Mark.find({ student_id: student.student_id });
      const totalObtained = marks.reduce((sum, m) => sum + m.obtained_marks, 0);
      const totalMax = marks.reduce((sum, m) => sum + m.max_marks, 0);
      const marksPct = totalMax ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0;

      const dept = await Department.findOne({ dept_id: student.dept_id });
      studentRows.push({
        student_id: student.student_id, roll_no: student.roll_no,
        name: user ? user.name : null, department_id: student.dept_id,
        department_name: dept ? dept.dept_name : null,
        batch_id: student.batch_id, batch_name: batch ? batch.batch_name : null,
        section_id: student.section_id, section_name: section ? section.section_name : null,
        attendance_pct: attendancePct, marks_pct: marksPct,
      });
    }

    return res.json({
      departments: departments.map((d) => d.toDict()),
      batches: batches.map((b) => ({ id: b.batch_id, name: b.batch_name, dept_id: b.dept_id })),
      sections: sections.map((s) => ({ id: s.section_id, name: s.section_name, batch_id: s.batch_id, dept_id: s.dept_id })),
      students: studentRows,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/faculty
router.get('/faculty', tokenRequired, roleRequired('SUPER_ADMIN'), async (req, res) => {
  try {
    const collegeId = req.currentUser.college_id;
    const deptId = req.query.department_id ? parseInt(req.query.department_id) : null;
    const search = (req.query.search || '').trim().toLowerCase();
    const departments = await Department.find({ college_id: collegeId }).sort({ dept_name: 1 });
    const allowedDeptIds = departments.map((d) => d.dept_id);
    let fQuery = { dept_id: { $in: allowedDeptIds } };
    if (deptId) fQuery.dept_id = deptId;
    const facultyList = await Faculty.find(fQuery).sort({ faculty_id: 1 });
    const facultyRows = [];
    for (const f of facultyList) {
      const user = await User.findOne({ user_id: f.user_id });
      const dept = await Department.findOne({ dept_id: f.dept_id });
      const haystack = [String(f.faculty_id), user ? user.name : '', user ? user.email : '', dept ? dept.dept_name : ''].join(' ').toLowerCase();
      if (search && !haystack.includes(search)) continue;
      facultyRows.push({
        faculty_id: f.faculty_id, name: user ? user.name : null,
        email: user ? user.email : null, department_id: f.dept_id,
        department_name: dept ? dept.dept_name : null,
      });
    }
    return res.json({ departments: departments.map((d) => d.toDict()), faculty: facultyRows });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
