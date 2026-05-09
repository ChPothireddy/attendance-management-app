const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const sectionSubjectFormatSchema = new mongoose.Schema({
  id: { type: Number, unique: true },
  batch_id: { type: Number, required: true },
  semester: { type: Number, required: true },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now },
});

sectionSubjectFormatSchema.index({ batch_id: 1, semester: 1 }, { unique: true });

sectionSubjectFormatSchema.pre('save', async function (next) {
  if (this.isNew && !this.id) {
    this.id = await getNextId('section_subject_format_id');
  }
  next();
});

module.exports = mongoose.model('SectionSubjectFormat', sectionSubjectFormatSchema);
