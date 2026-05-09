const mongoose = require('mongoose');
const { getNextId } = require('./Counter');

const assignmentSubmissionSchema = new mongoose.Schema({
  submission_id: { type: Number, unique: true },
  assignment_id: { type: Number, required: true },
  student_id: { type: Number, required: true },
  file_name: { type: String, default: null },
  file_path: { type: String, default: null },
  submitted_at: { type: Date, default: Date.now },
  marks_awarded: { type: Number, default: null },
  feedback: { type: String, default: null },
});

assignmentSubmissionSchema.index({ assignment_id: 1, student_id: 1 }, { unique: true });

assignmentSubmissionSchema.pre('save', async function (next) {
  if (this.isNew && !this.submission_id) {
    this.submission_id = await getNextId('submission_id');
  }
  next();
});

assignmentSubmissionSchema.methods.toDict = function () {
  return {
    submission_id: this.submission_id,
    assignment_id: this.assignment_id,
    student_id: this.student_id,
    file_name: this.file_name,
    file_path: this.file_path,
    submitted_at: this.submitted_at ? this.submitted_at.toISOString() : null,
    marks_awarded: this.marks_awarded,
    feedback: this.feedback,
  };
};

module.exports = mongoose.model('AssignmentSubmission', assignmentSubmissionSchema);
