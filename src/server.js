const mongoose = require('mongoose');
const config = require('./config');
const { createApp } = require('./app');
const { migrateLegacyStatuses } = require('./models/report');
const { startBanReactivationJob } = require('./jobs/banReactivation');

async function start() {
  if (!config.REPORT_API_KEY) {
    throw new Error('REPORT_API_KEY is required.');
  }

  await mongoose.connect(config.MONGODB_URI);
  await migrateLegacyStatuses();
  const app = createApp();
  app.listen(config.PORT, () => {
    console.log(`[report-api] listening on ${config.PORT}`);
  });
  startBanReactivationJob();
}

start().catch((error) => {
  console.error('[report-api] failed to start', error);
  process.exit(1);
});
