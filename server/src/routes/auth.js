const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { hashPassword, checkPassword, normalizeEmail, generateToken } = require('../utils/helpers');
const { tokenRequired } = require('../middleware/auth');

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const user = await User.findOne({ email: normalizeEmail(email) });
    if (!user) return res.status(401).json({ error: 'Invalid email or password' });
    if (!checkPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const token = generateToken(user);
    return res.json({ token, user: user.toDict() });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/me
router.get('/me', tokenRequired, async (req, res) => {
  return res.json({ user: req.currentUser.toDict() });
});

// POST /api/auth/change-password
router.post('/change-password', tokenRequired, async (req, res) => {
  try {
    const { old_password, new_password } = req.body || {};
    if (!old_password || !new_password) {
      return res.status(400).json({ error: 'Old and new password are required' });
    }
    if (!checkPassword(old_password, req.currentUser.password_hash)) {
      return res.status(400).json({ error: 'Incorrect old password' });
    }
    req.currentUser.password_hash = hashPassword(new_password);
    await req.currentUser.save();
    return res.json({ message: 'Password changed successfully' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
