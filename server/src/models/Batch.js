const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const batchSchema = new mongoose.Schema({
  batch_id: { type: Number, unique: true },
  batch_name: { type: String, required: true },
  dept_id: { type: Number, required: true },
  program_id: { type: Number, required: true },
});

batchSchema.pre('save', async function (next) {
  if (this.isNew && !this.batch_id) {
    this.batch_id = await getNextId('batch_id');
  }
  next();
});

module.exports = mongoose.model('Batch', batchSchema);
