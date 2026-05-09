const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const assignmentSchema = new mongoose.Schema({
  assignment_id: { type: Number, unique: true },
  title: { type: String, required: true },
  description: { type: String, default: null },
  subject_code: { type: String, required: true },
  batch_id: { type: Number, required: true },
  section_id: { type: Number, required: true },
  faculty_id: { type: Number, required: true },
  due_date: { type: Date, default: null },
  marks_slot: { type: String, default: null },
  max_marks: { type: Number, default: null },
  attachment_name: { type: String, default: null },
  attachment_path: { type: String, default: null },
  created_at: { type: Date, default: Date.now },
});

assignmentSchema.pre('save', async function (next) {
  if (this.isNew && !this.assignment_id) {
    this.assignment_id = await getNextId('assignment_id');
  }
  next();
});

assignmentSchema.methods.toDict = function () {
  return {
    assignment_id: this.assignment_id,
    title: this.title,
    description: this.description,
    subject_code: this.subject_code,
    batch_id: this.batch_id,
    section_id: this.section_id,
    faculty_id: this.faculty_id,
    due_date: this.due_date ? this.due_date.toISOString().split('T')[0] : null,
    marks_slot: this.marks_slot,
    max_marks: this.max_marks,
    attachment_name: this.attachment_name,
    attachment_path: this.attachment_path,
    created_at: this.created_at ? this.created_at.toISOString() : null,
  };
};

module.exports = mongoose.model('Assignment', assignmentSchema);
