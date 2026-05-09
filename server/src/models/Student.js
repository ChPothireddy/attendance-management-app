const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const studentSchema = new mongoose.Schema({
  student_id: { type: Number, unique: true },
  roll_no: { type: String, required: true },
  batch_id: { type: Number, required: true },
  section_id: { type: Number, required: true },
  dept_id: { type: Number, required: true },
  email: { type: String, required: true },
  phone: { type: String, default: '' },
  student_type: { type: String, default: 'Regular' },
  passport_number: { type: String, default: null },
  category: { type: String, default: null },
  entrance_marks: { type: Number, default: 0 },
  created_at: { type: Date, default: Date.now },
});

studentSchema.pre('save', async function (next) {
  if (this.isNew && !this.student_id) {
    this.student_id = await getNextId('student_id');
  }
  next();
});

studentSchema.methods.toDict = function () {
  return {
    student_id: this.student_id,
    roll_no: this.roll_no,
    batch_id: this.batch_id,
    section_id: this.section_id,
    dept_id: this.dept_id,
    email: this.email,
    phone: this.phone,
    student_type: this.student_type,
    passport_number: this.passport_number,
    category: this.category,
    entrance_marks: this.entrance_marks,
    created_at: this.created_at ? this.created_at.toISOString() : null,
  };
};

module.exports = mongoose.model('Student', studentSchema);
