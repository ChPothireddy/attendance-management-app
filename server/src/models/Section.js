const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const sectionSchema = new mongoose.Schema({
  section_id: { type: Number, unique: true },
  section_name: { type: String, required: true },
  current_semester: { type: Number, default: 1 },
  batch_id: { type: Number, required: true },
  dept_id: { type: Number, required: true },
  program_id: { type: Number, default: null },
  updated_at: { type: Date, default: Date.now },
});

sectionSchema.index({ section_name: 1, batch_id: 1 }, { unique: true });

sectionSchema.pre('save', async function (next) {
  if (this.isNew && !this.section_id) {
    this.section_id = await getNextId('section_id');
  }
  next();
});

sectionSchema.methods.toDict = function () {
  return {
    id: this.section_id,
    name: this.section_name,
    current_semester: this.current_semester,
    batch_id: this.batch_id,
    dept_id: this.dept_id,
    program_id: this.program_id,
    updated_at: this.updated_at ? this.updated_at.toISOString() : null,
  };
};

module.exports = mongoose.model('Section', sectionSchema);
