const mongoose = require('mongoose');

const attendanceRecordSchema = new mongoose.Schema({
  session_id: { type: Number, required: true },
  student_id: { type: Number, required: true },
  status: { type: String, required: true }, // P or A
});

attendanceRecordSchema.index({ session_id: 1, student_id: 1 }, { unique: true });

module.exports = mongoose.model('AttendanceRecord', attendanceRecordSchema);
