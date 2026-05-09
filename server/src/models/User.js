const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const userSchema = new mongoose.Schema({
  user_id: { type: Number, unique: true },
  email: { type: String, required: true, unique: true },
  role: { type: String, required: true }, // SUPER_ADMIN, DEPT_ADMIN, FACULTY, STUDENT
  password_hash: { type: String, required: true },
  name: { type: String, default: null },
  phone: { type: String, default: null },
  dept_id: { type: Number, default: null },
  college_id: { type: Number, default: null },
});

userSchema.pre('save', async function (next) {
  if (this.isNew && !this.user_id) {
    this.user_id = await getNextId('user_id');
  }
  next();
});

userSchema.methods.toDict = function () {
  return {
    user_id: this.user_id,
    email: this.email,
    role: this.role,
    name: this.name,
    phone: this.phone,
    dept_id: this.dept_id,
    college_id: this.college_id,
  };
};

module.exports = mongoose.model('User', userSchema);
