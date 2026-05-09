const dns = require('dns'); dns.setServers(['8.8.8.8', '8.8.4.4']);
const mongoose = require('mongoose');
const connectDB = require('./db');
const { hashPassword } = require('./utils/helpers');
const {
  College, Department, Program, Batch, Section, User, Faculty, Student,
  Subject, Semester, SectionSubjectFormat, FormatSubject, SectionSubjectAssignment,
} = require('./models');
const { Counter } = require('./models/Counter');

async function seedDemoData(reset = false) {
  await connectDB();
  if (reset) {
    const collections = await mongoose.connection.db.listCollections().toArray();
    for (const col of collections) { await mongoose.connection.db.dropCollection(col.name).catch(() => {}); }
    console.log('Database reset complete.');
  } else {
    const existing = await College.findOne({});
    if (existing) { console.log('Database already has data. Use --reset-demo to wipe and reseed.'); process.exit(0); }
  }

  const college = new College({ college_name: 'Demo College' }); await college.save();
  const dept = new Department({ dept_name: 'Computer Science', college_id: college.college_id }); await dept.save();
  const program = new Program({ program_name: 'B.Tech', duration_semesters: 8 }); await program.save();
  const batch = new Batch({ batch_name: '2023-2027', dept_id: dept.dept_id, program_id: program.program_id }); await batch.save();
  const section = new Section({ section_name: 'A', batch_id: batch.batch_id, dept_id: dept.dept_id, program_id: program.program_id }); await section.save();

  // Create semesters
  for (let i = 1; i <= 8; i++) {
    const sem = new Semester({ batch_id: batch.batch_id, semester_no: i, is_active: i === 1 }); await sem.save();
  }

  // Dept Admin
  const deptAdmin = new User({ email: 'admin@demo.com', role: 'DEPT_ADMIN', password_hash: hashPassword('admin123'), name: 'Demo Admin', phone: '1234567890', dept_id: dept.dept_id, college_id: college.college_id });
  await deptAdmin.save();

  // Super Admin
  const superAdmin = new User({ email: 'super@demo.com', role: 'SUPER_ADMIN', password_hash: hashPassword('super123'), name: 'Super Admin', phone: '1234567899', college_id: college.college_id });
  await superAdmin.save();

  // Faculty
  const facultyUser = new User({ email: 'faculty@demo.com', role: 'FACULTY', password_hash: hashPassword('faculty123'), name: 'Demo Faculty', phone: '1234567891', dept_id: dept.dept_id, college_id: college.college_id });
  await facultyUser.save();
  const faculty = new Faculty({ user_id: facultyUser.user_id, dept_id: dept.dept_id }); await faculty.save();

  // Student
  const studentUser = new User({ email: 'student@demo.com', role: 'STUDENT', password_hash: hashPassword('student123'), name: 'Demo Student', phone: '1234567892', dept_id: dept.dept_id, college_id: college.college_id });
  await studentUser.save();
  const student = new Student({ student_id: studentUser.user_id, roll_no: 'CS001', batch_id: batch.batch_id, section_id: section.section_id, dept_id: dept.dept_id, email: 'student@demo.com', phone: '1234567892' });
  await student.save();

  // Subjects
  const subjectsData = [
    { code: 'CS101', name: 'Programming Fundamentals', type: 'Common', credits: 4, periods: 4 },
    { code: 'CS102', name: 'Data Structures', type: 'Common', credits: 4, periods: 4 },
    { code: 'CS201', name: 'Database Management Systems', type: 'Common', credits: 3, periods: 3 },
    { code: 'CS202', name: 'Web Development', type: 'Common', credits: 3, periods: 3 },
    { code: 'CS301', name: 'Machine Learning', type: 'Elective', credits: 3, periods: 3 },
    { code: 'CS302', name: 'Computer Networks', type: 'Elective', credits: 3, periods: 3 },
    { code: 'CS303', name: 'Software Engineering', type: 'Elective', credits: 3, periods: 3 },
    { code: 'OE101', name: 'Digital Marketing', type: 'Open Elective', credits: 2, periods: 2 },
    { code: 'OE102', name: 'Entrepreneurship', type: 'Open Elective', credits: 2, periods: 2 },
  ];
  for (const sd of subjectsData) {
    const s = new Subject({ subject_code: sd.code, subject_name: sd.name, subject_type: sd.type, credits: sd.credits, periods: sd.periods, dept_id: dept.dept_id, batch_id: batch.batch_id, program_id: program.program_id });
    await s.save();
  }

  // Format & Assignments
  const fmt = new SectionSubjectFormat({ batch_id: batch.batch_id, semester: 1 }); await fmt.save();
  for (const fs of [{ code: 'CS101', type: 'Common' }, { code: 'CS301', type: 'Elective' }, { code: 'OE101', type: 'Open Elective' }]) {
    const f = new FormatSubject({ format_id: fmt.id, subject_code: fs.code, subject_type: fs.type }); await f.save();
  }
  for (const sa of [{ code: 'CS101', type: 'Common' }, { code: 'CS301', type: 'Elective' }, { code: 'OE101', type: 'Open Elective' }]) {
    const a = new SectionSubjectAssignment({ section_id: section.section_id, subject_code: sa.code, semester: 1, subject_type: sa.type }); await a.save();
  }

  console.log('\nDemo data seeded successfully!');
  console.log('Demo Accounts:');
  console.log('Super Admin: super@demo.com / super123');
  console.log('Dept Admin:  admin@demo.com / admin123');
  console.log('Faculty:     faculty@demo.com / faculty123');
  console.log('Student:     student@demo.com / student123');
  process.exit(0);
}

const args = process.argv.slice(2);
const reset = args.includes('--reset-demo');
seedDemoData(reset);
