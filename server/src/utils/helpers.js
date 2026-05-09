const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function checkPassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

function normalizeEmail(email) {
  return (email || '').trim().toLowerCase();
}

function generateToken(user) {
  const payload = {
    user_id: user.user_id,
    role: user.role,
  };
  return jwt.sign(payload, config.SECRET_KEY, {
    algorithm: 'HS256',
    expiresIn: `${config.JWT_EXPIRATION_HOURS}h`,
  });
}

module.exports = { hashPassword, checkPassword, normalizeEmail, generateToken };
