const express = require('express');
const reports = require('./routes/reports');
const { API_ENDPOINTS } = require('./constants/apiEndpoints');

function createApp() {
  const app = express();
  app.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.get(API_ENDPOINTS.health.path, (req, res) => {
    res.json({ ok: true });
  });
  app.use(reports);
  app.use((error, req, res, next) => {
    // Parser and database errors can include request bodies or connection details.
    console.error('[report-api] request failed');
    if (res.headersSent) {
      next(error);
      return;
    }
    res.status(500).json({ error: 'Internal server error.' });
  });
  return app;
}

module.exports = { createApp };
