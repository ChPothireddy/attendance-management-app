const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/User');

function tokenRequired(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'Token is missing' });

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({ error: 'Token is missing' });
  }

  try {
    const decoded = jwt.verify(parts[1], config.SECRET_KEY, { algorithms: ['HS256'] });
    User.findOne({ user_id: decoded.user_id })
      .then((user) => {
        if (!user) return res.status(401).json({ error: 'User not found' });
        req.currentUser = user;
        next();
      })
      .catch(() => res.status(401).json({ error: 'User not found' }));
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token has expired' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
}

function roleRequired(...roles) {
  return (req, res, next) => {
    if (!req.currentUser || !roles.includes(req.currentUser.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

module.exports = { tokenRequired, roleRequired };
