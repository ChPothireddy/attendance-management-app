const mongoose = require('mongoose');

const subjectSchema = new mongoose.Schema({
  subject_code: { type: String, required: true, unique: true },
  subject_name: { type: String, required: true },
  semester: { type: Number, default: null },
  credits: { type: Number, default: null },
  periods: { type: Number, default: null },
  subject_type: { type: String, required: true, default: 'Common' },
  dept_id: { type: Number, required: true },
  batch_id: { type: Number, default: null },
  program_id: { type: Number, default: null },
});

subjectSchema.methods.toDict = function () {
  return {
    code: this.subject_code,
    name: this.subject_name,
    semester: this.semester,
    credits: this.credits,
    periods: this.periods,
    subject_type: this.subject_type,
    dept_id: this.dept_id,
    batch_id: this.batch_id,
    program_id: this.program_id,
  };
};

module.exports = mongoose.model('Subject', subjectSchema);
