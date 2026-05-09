require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

module.exports = {
  PORT: parseInt(process.env.PORT, 10) || 5000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/attendance_db',
  SECRET_KEY: process.env.SECRET_KEY || 'super-secret-key-change-in-production',
  JWT_EXPIRATION_HOURS: parseInt(process.env.JWT_EXPIRATION_HOURS, 10) || 24,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : ['*'],
  UPLOAD_FOLDER: process.env.UPLOAD_FOLDER || require('path').resolve(__dirname, '..', 'uploads'),
};
