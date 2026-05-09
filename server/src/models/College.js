const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const collegeSchema = new mongoose.Schema({
  college_id: { type: Number, unique: true },
  college_name: { type: String, required: true, unique: true },
  created_at: { type: Date, default: Date.now },
});

collegeSchema.pre('save', async function (next) {
  if (this.isNew && !this.college_id) {
    this.college_id = await getNextId('college_id');
  }
  next();
});

collegeSchema.methods.toDict = function () {
  return {
    id: this.college_id,
    name: this.college_name,
    created_at: this.created_at ? this.created_at.toISOString() : null,
  };
};

module.exports = mongoose.model('College', collegeSchema);
