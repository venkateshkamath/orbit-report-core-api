const { spawnSync } = require('node:child_process');

function startupError(overrides) {
  const result = spawnSync(process.execPath, [require.resolve('../src/server')], {
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      REPORT_DELIVERY_MODE: '',
      MONGODB_URI: 'invalid://fixture-db-secret',
      REPORT_API_KEY: 'fixture-ingest',
      REPORT_READ_KEY: 'fixture-read',
      REPORT_STATUS_KEY: 'fixture-status',
      ...overrides,
    },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).not.toContain('fixture-');
  return result.stderr;
}

test('startup identifies blank credentials before connecting to MongoDB', () => {
  const error = startupError({ REPORT_READ_KEY: ' ', REPORT_STATUS_KEY: '' });
  expect(error).toContain('Missing required settings: REPORT_READ_KEY, REPORT_STATUS_KEY');
});

test('startup rejects shared credentials without logging their values', () => {
  expect(startupError({ REPORT_STATUS_KEY: 'fixture-read' })).toContain('must all be distinct');
});

test('startup identifies a database failure without logging the URI', () => {
  expect(startupError({})).toContain('MongoDB connection failed');
});
