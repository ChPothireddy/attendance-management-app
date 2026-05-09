const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const programSchema = new mongoose.Schema({
  program_id: { type: Number, unique: true },
  program_name: { type: String, required: true },
  duration_semesters: { type: Number, required: true },
});

programSchema.pre('save', async function (next) {
  if (this.isNew && !this.program_id) {
    this.program_id = await getNextId('program_id');
  }
  next();
});

module.exports = mongoose.model('Program', programSchema);
