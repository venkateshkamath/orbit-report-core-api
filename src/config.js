const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '../.env') });

const config = {
  PORT: Number(process.env.PORT || 8010),
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/orbit_reports',
  REPORT_API_KEY: process.env.REPORT_API_KEY || '',
};

module.exports = config;
