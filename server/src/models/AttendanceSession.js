const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const attendanceSessionSchema = new mongoose.Schema({
  session_id: { type: Number, unique: true },
  semester_id: { type: Number, required: true },
  batch_id: { type: Number, required: true },
  section_id: { type: Number, required: true },
  faculty_id: { type: Number, required: true },
  date: { type: Date, required: true },
  subject_code: { type: String, required: true },
});

attendanceSessionSchema.pre('save', async function (next) {
  if (this.isNew && !this.session_id) {
    this.session_id = await getNextId('session_id');
  }
  next();
});

module.exports = mongoose.model('AttendanceSession', attendanceSessionSchema);
