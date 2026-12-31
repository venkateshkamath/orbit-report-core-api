const { GetParametersCommand, SSMClient } = require('@aws-sdk/client-ssm');
const mongoose = require('mongoose');
const serverless = require('serverless-http');

const ssm = new SSMClient({ maxAttempts: 2 });
const routes = new Set(['GET /health', 'GET /reports', 'POST /reports', 'GET /reports/{id}', 'PATCH /reports/{id}/status', 'GET /reports/{id}/evidence/{token}']);
const secrets = ['MONGODB_URI', 'REPORT_API_KEY', 'REPORT_READ_KEY', 'REPORT_STATUS_KEY', 'EVIDENCE_SIGNING_KEY'];
let adapter;
let connecting;

async function buildAdapter() {
  const prefix = process.env.SSM_SECRET_PREFIX;
  if (!prefix || !prefix.endsWith('/')) throw new Error('Missing SSM prefix');

  const names = secrets.map(name => prefix + name);
  const { Parameters = [] } = await ssm.send(new GetParametersCommand({
    Names: names,
    WithDecryption: true,
  }));
  const values = names.map((name) => Parameters.find(
    (p) => p.Name === name && p.Type === 'SecureString',
  )?.Value);
  if (values.some(value => !value?.trim()) || new Set(values).size !== secrets.length) throw new Error('Missing report configuration');

  // config.js reads process.env as soon as the router imports it.
  secrets.forEach((name, i) => { process.env[name] = values[i]; });
  const { createApp } = require('./app');
  return serverless(createApp());
}

function initialize() {
  adapter ??= buildAdapter().catch(error => {
    adapter = undefined;
    throw error;
  });
  return adapter;
}

async function connectDatabase() {
  if (mongoose.connection.readyState === 1) return;
  connecting ??= mongoose.connect(process.env.MONGODB_URI, {
    autoCreate: false,
    autoIndex: false,
    maxPoolSize: Number(process.env.REPORT_DB_POOL_SIZE || 1),
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  }).finally(() => { connecting = undefined; });
  await connecting;
}

exports.handler = async (event) => {
  try {
    if (event.source === 'aws.events' && event['detail-type'] === 'Scheduled Event' &&
        event.resources?.[0] === 'arn:aws:events:ap-south-1:634972096320:rule/prod-orbit-reports-api-review' &&
        !event.requestContext) {
      await initialize();
      await connectDatabase();
      return await require('./services/reviewMetrics').emitReviewMetrics();
    }
    const method = event.requestContext?.http?.method;
    const template = event.rawPath
      ?.replace(/^\/reports\/[a-f0-9]{64}(?=\/status$|\/evidence\/|$)/, '/reports/{id}')
      .replace(/\/evidence\/[a-f0-9]{64}$/, '/evidence/{token}');
    if (!routes.has(event.routeKey) || event.rawPath?.includes('{') ||
        event.routeKey !== method + ' ' + template) {
      return { statusCode: 404, body: '{"error":"Not found."}' };
    }
    const handle = await initialize();
    // HTTP API v2 supplies a routeKey. Health only verifies routing and initialization.
    if (event.routeKey !== 'GET /health') {
      const { authorized } = require('./middleware/apiKey');
      const key = event.headers?.['x-api-key'];
      if (!authorized(method, key)) {
        return { statusCode: 401, body: '{"error":"Unauthorized."}' };
      }
      if (method === 'PATCH' && process.env.REPORT_STATUS_UPDATES_ENABLED !== 'true') {
        return { statusCode: 403, body: '{"error":"Status changes are disabled."}' };
      }
      await connectDatabase();
    }
    return await handle(event, {});
  } catch {
    // SDK and driver errors can contain credentials, parameter values or hostnames.
    console.error('[report-api] Lambda request failed');
    if (event.source === 'aws.events') throw new Error('Review metrics unavailable');
    return {
      statusCode: 503,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'Service temporarily unavailable.' }),
    };
  }
};
