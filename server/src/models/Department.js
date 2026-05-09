const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const departmentSchema = new mongoose.Schema({
  dept_id: { type: Number, unique: true },
  dept_name: { type: String, required: true },
  college_id: { type: Number, default: null },
});

departmentSchema.pre('save', async function (next) {
  if (this.isNew && !this.dept_id) {
    this.dept_id = await getNextId('dept_id');
  }
  next();
});

departmentSchema.methods.toDict = function () {
  return {
    id: this.dept_id,
    name: this.dept_name,
    college_id: this.college_id,
  };
};

module.exports = mongoose.model('Department', departmentSchema);
