const mongoose = require('mongoose');
const config = require('./config');
const { createApp } = require('./app');
const { localEvidenceDirectory } = require('./services/evidence');
const { startBanReactivationJob } = require('./jobs/banReactivation');

async function start() {
  // Only the validated loopback sandbox can initialize its own schema.
  const local = localEvidenceDirectory();
  const keys = [config.REPORT_API_KEY, process.env.REPORT_READ_KEY, process.env.REPORT_STATUS_KEY];
  if (keys.some(k => !k?.trim()) || new Set(keys).size !== keys.length) {
    throw new Error('Configure three distinct report service credentials.');
  }

  await mongoose.connect(config.MONGODB_URI, {
    autoCreate: Boolean(local),
    autoIndex: Boolean(local),
  });
  const app = createApp();
  app.listen(config.PORT, local ? '127.0.0.1' : undefined, () => {
    console.log(`[report-api] listening on ${config.PORT}`);
  });
  startBanReactivationJob();
}

start().catch(() => {
  console.error('[report-api] failed to start');
  process.exit(1);
});
