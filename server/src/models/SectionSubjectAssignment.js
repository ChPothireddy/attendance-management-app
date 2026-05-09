const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const sectionSubjectAssignmentSchema = new mongoose.Schema({
  id: { type: Number, unique: true },
  section_id: { type: Number, required: true },
  semester: { type: Number, required: true },
  subject_code: { type: String, required: true },
  format_code: { type: String, default: null },
  subject_type: { type: String, required: true },
  created_at: { type: Date, default: Date.now },
});

sectionSubjectAssignmentSchema.index(
  { section_id: 1, semester: 1, subject_code: 1 },
  { unique: true }
);

sectionSubjectAssignmentSchema.pre('save', async function (next) {
  if (this.isNew && !this.id) {
    this.id = await getNextId('section_subject_assignment_id');
  }
  next();
});

module.exports = mongoose.model('SectionSubjectAssignment', sectionSubjectAssignmentSchema);
