const { GetParametersCommand, SSMClient } = require('@aws-sdk/client-ssm');
const mongoose = require('mongoose');
const serverless = require('serverless-http');

const ssm = new SSMClient({ maxAttempts: 2 });
const routes = new Set(['GET /health', 'GET /reports', 'POST /reports']);
let adapter;
let connecting;

async function buildAdapter() {
  const prefix = process.env.SSM_SECRET_PREFIX;
  if (!prefix || !prefix.endsWith('/')) throw new Error('Missing SSM prefix');

  const names = [prefix + 'MONGODB_URI', prefix + 'REPORT_API_KEY'];
  const { Parameters = [] } = await ssm.send(new GetParametersCommand({
    Names: names,
    WithDecryption: true,
  }));
  const [uri, key] = names.map((name) => Parameters.find(
    (p) => p.Name === name && p.Type === 'SecureString',
  )?.Value);
  if (!uri?.trim() || !key?.trim()) throw new Error('Missing report configuration');

  // config.js reads process.env as soon as the router imports it.
  process.env.MONGODB_URI = uri;
  process.env.REPORT_API_KEY = key;
  const { createApp } = require('./app');
  return serverless(createApp());
}

async function connectDatabase() {
  if (mongoose.connection.readyState === 1) return;
  connecting ??= mongoose.connect(process.env.MONGODB_URI, {
    maxPoolSize: Number(process.env.REPORT_DB_POOL_SIZE || 1),
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  }).finally(() => { connecting = undefined; });
  await connecting;
}

exports.handler = async (event) => {
  try {
    if (!routes.has(event.routeKey) ||
        event.routeKey !== event.requestContext?.http?.method + ' ' + event.rawPath) {
      return { statusCode: 404, body: '{"error":"Not found."}' };
    }
    adapter ??= buildAdapter().catch((error) => {
      adapter = undefined;
      throw error;
    });
    const handle = await adapter;
    // HTTP API v2 supplies a routeKey. Health only verifies routing and initialization.
    if (event.routeKey !== 'GET /health') {
      const { keysMatch } = require('./middleware/apiKey');
      const key = event.headers?.['x-api-key'];
      if (!key || !keysMatch(key, process.env.REPORT_API_KEY)) {
        return { statusCode: 401, body: '{"error":"Unauthorized."}' };
      }
      await connectDatabase();
    }
    return await handle(event, {});
  } catch {
    // SDK and driver errors can contain credentials, parameter values or hostnames.
    console.error('[report-api] Lambda request failed');
    return {
      statusCode: 503,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'Service temporarily unavailable.' }),
    };
  }
};
