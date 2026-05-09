const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const markSchema = new mongoose.Schema({
  mark_id: { type: Number, unique: true },
  student_id: { type: Number, required: true },
  subject_code: { type: String, required: true },
  exam_type: { type: String, required: true },
  max_marks: { type: Number, required: true },
  obtained_marks: { type: Number, default: 0 },
  remarks: { type: String, default: null },
});

markSchema.index({ student_id: 1, subject_code: 1, exam_type: 1 }, { unique: true });

markSchema.pre('save', async function (next) {
  if (this.isNew && !this.mark_id) {
    this.mark_id = await getNextId('mark_id');
  }
  next();
});

markSchema.methods.toDict = function () {
  return {
    mark_id: this.mark_id,
    student_id: this.student_id,
    subject_code: this.subject_code,
    exam_type: this.exam_type,
    max_marks: this.max_marks,
    obtained_marks: this.obtained_marks,
    remarks: this.remarks,
  };
};

module.exports = mongoose.model('Mark', markSchema);
