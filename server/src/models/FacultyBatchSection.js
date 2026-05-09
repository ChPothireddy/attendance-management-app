const mongoose = require('mongoose');

const facultyBatchSectionSchema = new mongoose.Schema({
  faculty_id: { type: Number, required: true },
  batch_id: { type: Number, required: true },
  section_id: { type: Number, required: true },
  subject_code: { type: String, required: true },
});

facultyBatchSectionSchema.index(
  { faculty_id: 1, batch_id: 1, section_id: 1, subject_code: 1 },
  { unique: true }
);

facultyBatchSectionSchema.methods.toDict = function () {
  return {
    faculty_id: this.faculty_id,
    batch_id: this.batch_id,
    section_id: this.section_id,
    subject_code: this.subject_code,
  };
};

module.exports = mongoose.model('FacultyBatchSection', facultyBatchSectionSchema);
