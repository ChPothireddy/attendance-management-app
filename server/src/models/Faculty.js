const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const facultySchema = new mongoose.Schema({
  faculty_id: { type: Number, unique: true },
  user_id: { type: Number, required: true },
  dept_id: { type: Number, required: true },
});

facultySchema.pre('save', async function (next) {
  if (this.isNew && !this.faculty_id) {
    this.faculty_id = await getNextId('faculty_id');
  }
  next();
});

facultySchema.methods.toDict = function () {
  return {
    faculty_id: this.faculty_id,
    user_id: this.user_id,
    dept_id: this.dept_id,
  };
};

module.exports = mongoose.model('Faculty', facultySchema);
