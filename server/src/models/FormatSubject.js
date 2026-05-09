const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const formatSubjectSchema = new mongoose.Schema({
  id: { type: Number, unique: true },
  format_id: { type: Number, required: true },
  subject_code: { type: String, required: true },
  subject_type: { type: String, required: true },
  mapped_subject_code: { type: String, default: null },
});

formatSubjectSchema.index({ format_id: 1, subject_code: 1 }, { unique: true });

formatSubjectSchema.pre('save', async function (next) {
  if (this.isNew && !this.id) {
    this.id = await getNextId('format_subject_id');
  }
  next();
});

module.exports = mongoose.model('FormatSubject', formatSubjectSchema);
