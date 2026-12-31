const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '../.env') });

const config = {
  PORT: Number(process.env.PORT || 8010),
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/orbit_reports',
  REPORT_API_KEY: process.env.REPORT_API_KEY || '',
  // Where the ban reactivation job finds the Orbit backend. Unset disables the job.
  ORBIT_API_URL: process.env.ORBIT_API_URL || '',
  // Cron expression, evaluated in UTC. Default: every day at 00:00.
  BAN_REACTIVATION_CRON: process.env.BAN_REACTIVATION_CRON || '0 0 * * *',
};

module.exports = config;
