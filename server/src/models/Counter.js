const mongoose = require('mongoose');

// Counter collection for auto-increment integer IDs
const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
});

const Counter = mongoose.model('Counter', counterSchema);

/**
 * Returns the next integer ID for a given collection/field.
 * Thread-safe via findOneAndUpdate + upsert.
 */
async function getNextId(name) {
  const counter = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return counter.seq;
}

module.exports = { Counter, getNextId };
