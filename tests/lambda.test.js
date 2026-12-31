const mockSend = jest.fn();
jest.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: jest.fn(() => ({ send: mockSend })),
  GetParametersCommand: jest.fn((input) => ({ input })),
}));

let mongoose;
let handler;

const prefix = '/orbit-reports/prod/';
const key = 'test-only-secret';
const uri = 'mongodb://example.invalid/reports';
const parameters = [
  { Name: prefix + 'EVIDENCE_SIGNING_KEY', Type: 'SecureString', Value: 'signing' },
  { Name: prefix + 'REPORT_READ_KEY', Type: 'SecureString', Value: 'read' },
  { Name: prefix + 'REPORT_STATUS_KEY', Type: 'SecureString', Value: 'edit' },
  { Name: prefix + 'REPORT_API_KEY', Type: 'SecureString', Value: key },
  { Name: prefix + 'MONGODB_URI', Type: 'SecureString', Value: uri },
];

function event(method, path, headers = {}, body) {
  return {
    version: '2.0',
    routeKey: method + ' ' + path,
    rawPath: path,
    rawQueryString: '',
    requestContext: { http: { method, path, sourceIp: '127.0.0.1' } },
    headers: { 'content-type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
    isBase64Encoded: false,
  };
}

const health = event('GET', '/health');
const originalEnv = { ...process.env };

beforeEach(() => {
  jest.resetModules();
  mongoose = require('mongoose');
  handler = require('../src/lambda').handler;
  process.env.SSM_SECRET_PREFIX = prefix;
  process.env.REPORT_DB_POOL_SIZE = '2';
  delete process.env.REPORT_API_KEY;
  delete process.env.MONGODB_URI;
  mockSend.mockReset().mockResolvedValue({ Parameters: parameters });
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = { ...originalEnv };
});

test('fails closed for missing, blank or unencrypted secrets and retries initialization', async () => {
  mockSend.mockRejectedValueOnce(new Error(key + uri))
    .mockResolvedValueOnce({ Parameters: [parameters[0]] })
    .mockResolvedValueOnce({ Parameters: [{ ...parameters[0], Value: ' ' }, ...parameters.slice(1)] })
    .mockResolvedValueOnce({ Parameters: [{ ...parameters[0], Type: 'String' }, ...parameters.slice(1)] });
  for (let i = 0; i < 4; i++) {
    const response = await handler(health);
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain(key);
    expect(process.env.MONGODB_URI).toBeUndefined();
    expect(process.env.REPORT_API_KEY).toBeUndefined();
  }
  expect(JSON.stringify(console.error.mock.calls)).not.toContain(key);
  const response = await handler(health);
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({ ok: true });
  expect(mongoose.connect).not.toHaveBeenCalled();
  expect(mockSend).toHaveBeenCalledWith({ input: {
    Names: [prefix + 'MONGODB_URI', prefix + 'REPORT_API_KEY', prefix + 'REPORT_READ_KEY', prefix + 'REPORT_STATUS_KEY', prefix + 'EVIDENCE_SIGNING_KEY'],
    WithDecryption: true,
  } });
});

test('keeps PATCH private and rejects anonymous traffic before opening MongoDB', async () => {
  expect((await handler(event('PATCH', '/reports/id/status', { 'x-api-key': key }))).statusCode).toBe(404);
  expect(mockSend).not.toHaveBeenCalled();
  expect((await handler(event('GET', '/reports'))).statusCode).toBe(401);
  expect(mongoose.connect).not.toHaveBeenCalled();
});

test('adapts HTTP API v2, retries Mongo failures, and reuses the warm connection', async () => {
  const connect = mongoose.connect.mockRejectedValueOnce(new Error(uri + key));
  const post = event('POST', '/reports', { 'x-api-key': key }, {});
  expect((await handler(post)).statusCode).toBe(503);
  expect(JSON.stringify(console.error.mock.calls)).not.toContain(uri);
  expect((await handler(post)).statusCode).toBe(400);
  mongoose.connection.readyState = 1;
  expect((await handler(event('GET', '/reports'))).statusCode).toBe(401);
  expect((await handler(event('POST', '/reports', {}, {}))).statusCode).toBe(401);
  expect((await handler(health)).statusCode).toBe(200);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(connect).toHaveBeenCalledWith(uri, expect.objectContaining({
    maxPoolSize: 2, autoCreate: false, autoIndex: false,
  }));
  expect(mockSend).toHaveBeenCalledTimes(1);
});

test('checks templated routes and rejects the worker key before connecting', async () => {
  for (const [method, suffix] of [['GET', ''], ['PATCH', '/status']]) {
    const req = event(method, '/reports/' + 'a'.repeat(64) + suffix, { 'x-api-key': key });
    req.routeKey = method + ' /reports/{id}' + suffix;
    expect((await handler(req)).statusCode).toBe(401);
    req.rawPath += '/extra';
    expect((await handler(req)).statusCode).toBe(404);
  }
  expect(mongoose.connect).not.toHaveBeenCalled();
});

test('a scoped editor still needs the published status switch', async () => {
  const req = event('PATCH', '/reports/' + 'a'.repeat(64) + '/status', { 'x-api-key': 'edit' }, {});
  req.routeKey = 'PATCH /reports/{id}/status';
  process.env.REPORT_STATUS_UPDATES_ENABLED = 'false';
  expect((await handler(req)).statusCode).toBe(403);
  expect(mongoose.connect).not.toHaveBeenCalled();
  process.env.REPORT_STATUS_UPDATES_ENABLED = 'true';
  expect((await handler(req)).statusCode).toBe(400);
  expect(mongoose.connect).toHaveBeenCalledTimes(1);
});
