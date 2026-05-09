const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const timetableEntrySchema = new mongoose.Schema({
  entry_id: { type: Number, unique: true },
  section_id: { type: Number, required: true },
  batch_id: { type: Number, required: true },
  faculty_id: { type: Number, required: true },
  subject_code: { type: String, required: true },
  day_order: { type: Number, required: true },
  day_name: { type: String, required: true },
  slot_index: { type: Number, required: true },
  slot_label: { type: String, required: true },
  created_at: { type: Date, default: Date.now },
});

timetableEntrySchema.index({ section_id: 1, day_order: 1, slot_index: 1 }, { unique: true });
timetableEntrySchema.index({ faculty_id: 1, day_order: 1, slot_index: 1 }, { unique: true });

timetableEntrySchema.pre('save', async function (next) {
  if (this.isNew && !this.entry_id) {
    this.entry_id = await getNextId('entry_id');
  }
  next();
});

timetableEntrySchema.methods.toDict = function () {
  return {
    entry_id: this.entry_id,
    section_id: this.section_id,
    batch_id: this.batch_id,
    faculty_id: this.faculty_id,
    subject_code: this.subject_code,
    day_order: this.day_order,
    day_name: this.day_name,
    slot_index: this.slot_index,
    slot_label: this.slot_label,
    created_at: this.created_at ? this.created_at.toISOString() : null,
  };
};

module.exports = mongoose.model('TimetableEntry', timetableEntrySchema);
