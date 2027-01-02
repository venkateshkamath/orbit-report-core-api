const mongoose = require('mongoose');
const config = require('./config');
const { createApp } = require('./app');
const { localEvidenceDirectory } = require('./services/evidence');
const { startBanReactivationJob } = require('./jobs/banReactivation');

// Only log messages we control. Driver errors can include the MongoDB URI.
class StartupError extends Error {}

async function start() {
  // Only the validated loopback sandbox can initialize its own schema.
  const local = localEvidenceDirectory();
  const names = ['REPORT_API_KEY', 'REPORT_READ_KEY', 'REPORT_STATUS_KEY'];
  const missing = names.filter(name => !process.env[name]?.trim());
  if (missing.length) {
    throw new StartupError(`Missing required settings: ${missing.join(', ')}.`);
  }
  if (new Set(names.map(name => process.env[name])).size !== names.length) {
    throw new StartupError(`${names.join(', ')} must all be distinct.`);
  }

  try {
    await mongoose.connect(config.MONGODB_URI, {
      autoCreate: Boolean(local),
      autoIndex: Boolean(local),
    });
  } catch {
    throw new StartupError('MongoDB connection failed. Check MONGODB_URI and database access.');
  }
  const app = createApp();
  app.listen(config.PORT, local ? '127.0.0.1' : undefined, () => {
    console.log(`[report-api] listening on ${config.PORT}`);
  });
  startBanReactivationJob();
}

start().catch(error => {
  const reason = error instanceof StartupError ? `: ${error.message}` : '';
  console.error(`[report-api] failed to start${reason}`);
  process.exit(1);
});
