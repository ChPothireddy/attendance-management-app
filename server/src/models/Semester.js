const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const semesterSchema = new mongoose.Schema({
  semester_id: { type: Number, unique: true },
  batch_id: { type: Number, required: true },
  semester_no: { type: Number, required: true },
  is_active: { type: Boolean, default: false },
});

semesterSchema.pre('save', async function (next) {
  if (this.isNew && !this.semester_id) {
    this.semester_id = await getNextId('semester_id');
  }
  next();
});

module.exports = mongoose.model('Semester', semesterSchema);
