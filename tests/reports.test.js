const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { createApp } = require('../src/app');
const { reportId, migrateLegacyStatuses } = require('../src/models/report');
const { API_ENDPOINTS } = require('../src/constants/apiEndpoints');

process.env.REPORT_API_KEY = 'test-report-key';
process.env.REPORT_READ_KEY = 'test-read';
process.env.REPORT_STATUS_KEY = 'test-edit';
const read = path => request(app).get(path).set('x-api-key', process.env.REPORT_READ_KEY);

let mongo;
let app;

const snapshot = {
  reported_id: 'event-1',
  event_name: 'Night walk',
  event_details: {
    description: 'Meet at the gate.',
    start_at: '2026-12-01T18:00:00.000Z',
    location_name: 'Cubbon Park',
    address: 'Kasturba Road',
    city: 'Bengaluru',
  },
  host: { user_id: 'host-1', username: 'hostuser' },
};

function reportBody(overrides = {}) {
  return {
    reporter: { id: 'reporter-1', name: 'Asha' },
    target_type: 'catchup',
    target_id: 'event-1',
    report_type: 'spam',
    description: 'Looks fake.',
    screenshot: null,
    snapshot,
    ...overrides,
  };
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

beforeEach(async () => {
  await mongoose.connection.collection('reports').deleteMany({});
});

describe('POST /reports', () => {
  test('parallel redelivery keeps exactly one entry per catchup reporter', async () => {
    const submit = (id) => request(app).post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', process.env.REPORT_API_KEY)
      .send(reportBody({ reporter: { id, name: 'Test reporter' } }));
    const replies = await Promise.all(Array.from({ length: 18 }, (_, i) => submit('user-' + (i % 3))));
    expect(replies.filter(r => r.status === 201)).toHaveLength(1);
    expect(replies.filter(r => r.status === 200)).toHaveLength(17);
    const rows = await mongoose.connection.collection('reports').find({}).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].reporters.map(r => r.id).sort()).toEqual(['user-0', 'user-1', 'user-2']);
  });

  test('rejects a call with no service key', async () => {
    const res = await request(app).post(API_ENDPOINTS.createReport.path).send(reportBody());
    expect(res.status).toBe(401);
  });

  test('rejects a user JWT in place of the service key', async () => {
    const res = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('Authorization', 'Bearer user-token')
      .send(reportBody());
    expect(res.status).toBe(401);
  });

  test('stores the snapshot once and keeps it when the same report is sent again', async () => {
    const first = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', process.env.REPORT_API_KEY)
      .send(reportBody());

    expect(first.status).toBe(201);
    expect(first.body.id).toBe(reportId('reporter-1', 'catchup', 'event-1'));
    expect(first.body.status).toBe('pending');

    const second = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', process.env.REPORT_API_KEY)
      .send(reportBody({
        description: 'Edited later. This must not replace the stored copy.',
        snapshot: { ...snapshot, event_name: 'Renamed' },
      }));

    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);

    const listed = await request(app)
      .get(`${API_ENDPOINTS.listReports.path}?target_type=catchup`)
      .set('x-api-key', process.env.REPORT_READ_KEY);

    expect(listed.status).toBe(200);
    expect(listed.body.count).toBe(1);
    expect(listed.body.results[0].snapshot).toBeUndefined();
    const { body: { report } } = await read('/reports/' + first.body.id);
    expect(report.snapshot.event_name).toBe('Night walk');
    expect(report.description).toBe('Looks fake.');
    expect(report.reporters).toHaveLength(1);
    expect(report.reporters[0].id).toBe('reporter-1');
  });

  test('a second person reporting the same catchup is stored on the same document', async () => {
    const first = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', process.env.REPORT_API_KEY)
      .send(reportBody());
    expect(first.status).toBe(201);

    const second = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', process.env.REPORT_API_KEY)
      .send(reportBody({
        reporter: { id: 'reporter-2', name: 'Vikram' },
        report_type: 'scam',
        description: 'I saw it too.',
        snapshot: { ...snapshot, event_name: 'Changed later' },
      }));

    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.id).toBe(reportId('reporter-2', 'catchup', 'event-1'));

    const listed = await request(app)
      .get(`${API_ENDPOINTS.listReports.path}?target_type=catchup`)
      .set('x-api-key', process.env.REPORT_READ_KEY);

    expect(listed.body.count).toBe(1);
    const stored = (await read('/reports/' + first.body.id)).body.report;
    expect(stored.snapshot.event_name).toBe('Night walk');
    expect(stored.description).toBe('Looks fake.');
    expect(stored.reporter).toEqual({ id: 'reporter-1', name: 'Asha' });
    expect(stored.reporters.map((entry) => entry.id)).toEqual(['reporter-1', 'reporter-2']);
    expect(stored.reporters[1]).toMatchObject({
      name: 'Vikram',
      report_type: 'scam',
      description: 'I saw it too.',
    });
  });

  test('two people reporting the same user still create two documents', async () => {
    const body = reportBody({
      target_type: 'user',
      target_id: 'user-9',
      snapshot: { id: 'user-9', username: 'asha' },
    });
    const first = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', process.env.REPORT_API_KEY)
      .send(body);
    const second = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', process.env.REPORT_API_KEY)
      .send({ ...body, reporter: { id: 'reporter-2', name: 'Vikram' } });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.id).not.toBe(first.body.id);

    const listed = await request(app)
      .get(`${API_ENDPOINTS.listReports.path}?target_type=user`)
      .set('x-api-key', process.env.REPORT_READ_KEY);
    expect(listed.body.count).toBe(2);
  });
});

describe('PATCH /reports/:id/status', () => {
  const previousFlag = process.env.REPORT_STATUS_UPDATES_ENABLED;
  beforeAll(() => { process.env.REPORT_STATUS_UPDATES_ENABLED = 'true'; });
  afterAll(() => {
    if (previousFlag === undefined) delete process.env.REPORT_STATUS_UPDATES_ENABLED;
    else process.env.REPORT_STATUS_UPDATES_ENABLED = previousFlag;
  });
  const key = () => process.env.REPORT_API_KEY;
  const statusPath = (id) => API_ENDPOINTS.changeReportStatus.path.replace(':id', id);

  async function fileReport() {
    const res = await request(app)
      .post(API_ENDPOINTS.createReport.path)
      .set('x-api-key', key())
      .send(reportBody());
    return res.body.id;
  }

  const change = (id, body) =>
    request(app).patch(statusPath(id)).set('x-api-key', process.env.REPORT_STATUS_KEY).send({ expectedRevision: 1, ...body });

  test('rejects a call with no service key', async () => {
    const id = await fileReport();
    const res = await request(app).patch(statusPath(id)).send({ status: 'resolved', admin: 'admin' });
    expect(res.status).toBe(401);
  });

  test('moves a report through the lifecycle and records each step', async () => {
    const id = await fileReport();

    const review = await change(id, { status: 'under_review', admin: 'ops', note: 'Looking into it.' });
    expect(review.status).toBe(200);
    expect(review.body.report.status).toBe('under_review');

    const done = await change(id, { expectedRevision: 2, status: 'action_taken', admin: 'ops' });
    expect(done.status).toBe(200);
    expect(done.body.report.status).toBe('action_taken');
    expect(done.body.report.status_history).toMatchObject([
      { from: 'pending', to: 'under_review', admin: 'ops', note: 'Looking into it.' },
      { from: 'under_review', to: 'action_taken', admin: 'ops', note: '' },
    ]);

    const listed = await request(app)
      .get(`${API_ENDPOINTS.listReports.path}?status=action_taken`)
      .set('x-api-key', process.env.REPORT_READ_KEY);
    expect(listed.body.count).toBe(1);
  });

  test('a finished report can be reopened', async () => {
    const id = await fileReport();
    await change(id, { status: 'resolved', admin: 'ops' });
    const reopened = await change(id, { expectedRevision: 2, status: 'pending', admin: 'ops', note: 'New evidence.' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.report.status).toBe('pending');
  });

  test('refuses an unknown status, a missing admin and a long note', async () => {
    const id = await fileReport();
    expect((await change(id, { status: 'open', admin: 'ops' })).status).toBe(400);
    expect((await change(id, { status: 'resolved' })).status).toBe(400);
    expect((await change(id, { status: 'resolved', admin: 'ops', note: 'x'.repeat(501) })).status).toBe(400);
  });

  test('answers 404 for an unknown report and 409 when the status is unchanged', async () => {
    expect((await change('f'.repeat(64), { status: 'resolved', admin: 'ops' })).status).toBe(404);
    const id = await fileReport();
    expect((await change(id, { status: 'pending', admin: 'ops' })).status).toBe(409);
  });

  test('sequential stale edits fail even after the status changes back, including legacy records', async () => {
    const id = await fileReport();
    const records = mongoose.connection.collection('reports');
    await records.updateOne({ _id: id }, { $unset: { revision: 1 } });
    expect((await read('/reports/' + id)).body.report.revision).toBe(1);
    const body = { status: 'resolved', admin: 'first' };
    for (const expectedRevision of [undefined, '1', 0, 1.2, null]) {
      expect((await change(id, { ...body, expectedRevision })).status).toBe(400);
    }
    expect((await change(id, body)).body.report.revision).toBe(2);
    expect((await change(id, { status: 'under_review', admin: 'second' })).status).toBe(409);
    expect((await change(id, { status: 'pending', admin: 'first', expectedRevision: 2 })).body.report.revision).toBe(3);
    expect((await change(id, body)).status).toBe(409);
    expect((await records.findOne({ _id: id })).status_history).toHaveLength(2);
  });

  test('two admins acting on the same status cannot both win', async () => {
    const id = await fileReport();
    const results = await Promise.all([
      change(id, { status: 'under_review', admin: 'a' }),
      change(id, { status: 'resolved', admin: 'b' }),
    ]);
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([200, 409]);
  });
});

describe('legacy status names', () => {
  test('are renamed to the new lifecycle and left alone when run again', async () => {
    const reports = mongoose.connection.collection('reports');
    const legacy = { open: 'pending', reviewed: 'under_review', actioned: 'action_taken', dismissed: 'resolved' };
    await reports.insertMany(Object.keys(legacy).map((status) => ({
      _id: status,
      status,
      reporter: { id: status },
      target_type: 'user',
      target_id: status,
    })));

    await migrateLegacyStatuses();
    await migrateLegacyStatuses();

    for (const [old, current] of Object.entries(legacy)) {
      expect((await reports.findOne({ _id: old })).status).toBe(current);
    }
  });
});

test('ingestion, detail and status privileges are separate', async () => {
  const path = '/reports/' + 'a'.repeat(64);
  for (const key of [process.env.REPORT_API_KEY, process.env.REPORT_STATUS_KEY]) {
    expect((await request(app).get(path).set('x-api-key', key)).status).toBe(401);
    expect((await request(app).get('/reports').set('x-api-key', key)).status).toBe(401);
  }
  for (const key of [process.env.REPORT_API_KEY, process.env.REPORT_READ_KEY]) {
    expect((await request(app).patch(path + '/status').set('x-api-key', key)).status).toBe(401);
  }
  expect((await request(app).post('/reports').set('x-api-key', process.env.REPORT_READ_KEY)).status).toBe(401);
  expect((await read(path)).status).toBe(404);
});

test('50 maximum snapshots stay out of lists and the oldest unresolved row remains reachable', async () => {
  const content = 'x'.repeat(192 * 1024 - Buffer.byteLength(JSON.stringify({ content: '' })));
  const rows = Array.from({ length: 62 }, (_, i) => ({
    ...reportBody(), _id: i.toString(16).padStart(64, '0'), target_id: String(i),
    status: i === 1 ? 'under_review' : 'pending', created_at: new Date(1000000 + i),
    snapshot: { content }, screenshot: 'https://legacy.invalid/private',
  }));
  await mongoose.connection.collection('reports').insertMany(rows);
  const recent = await read('/reports');
  expect(recent.status).toBe(200);
  expect(recent.body.results).toHaveLength(50);
  expect(recent.body.results[0].id).toBe(rows[61]._id);
  expect(Buffer.byteLength(recent.text)).toBeLessThan(64000);
  expect(recent.text).not.toMatch(/snapshot|legacy.invalid|Looks fake|status_history/);
  const work = await read('/reports?outstanding=true');
  expect(work.body.results[0].id).toBe(rows[0]._id);
  expect(work.body.unresolvedCount).toBe(62);
  expect(work.body.oldestUnresolvedAt).toBe(rows[0].created_at.toISOString());
  expect((await read('/reports?outstanding=true&status=under_review')).body.results[0].id).toBe(rows[1]._id);
  expect((await read('/reports/' + rows[0]._id)).body.report.snapshot.content).toBe(content);
  await mongoose.connection.collection('reports').updateOne({ _id: rows[0]._id }, { $set: { status: 'resolved' } });
  const next = await read('/reports?outstanding=true');
  expect(next.body.results[49].id).toBe(rows[50]._id);
  expect(next.body.unresolvedCount).toBe(61);
});

test('evidence is scoped to its report and authorized on every read', async () => {
  const token = 'b'.repeat(64);
  const body = reportBody({ screenshot: token, snapshot: { image: 'https://legacy.invalid/secret' } });
  const create = data => request(app).post('/reports').set('x-api-key', process.env.REPORT_API_KEY).send(data);
  expect((await create({ ...body, screenshot: 'https://media.invalid/public.jpg' })).status).toBe(400);
  const { body: { id } } = await create(body);
  const path = '/reports/' + id + '/evidence/' + token;
  expect((await request(app).get(path)).status).toBe(401);
  expect((await request(app).get(path).set('x-api-key', process.env.REPORT_API_KEY)).status).toBe(401);
  expect((await read(path.replace(id, 'c'.repeat(64)))).status).toBe(404);
  expect((await read('/reports/' + id)).text).not.toContain('legacy.invalid');
  expect((await read('/reports')).text).not.toContain(token);
  const { privateKey } = require('node:crypto').generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.EVIDENCE_DOMAIN = 'testexample.cloudfront.net';
  process.env.EVIDENCE_SIGNING_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
  process.env.EVIDENCE_KEY_ID = 'fixture';
  const fetcher = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(
    Buffer.from([255,216,255,217]), { headers: { 'content-type': 'image/jpeg', 'content-length': '4' } }));
  try {
    const res = await read(path);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ jpeg: '/9j/2Q==' });
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(fetcher.mock.calls[0][0]).toContain('Signature=');
    expect(fetcher.mock.calls[0][1].redirect).toBe('error');
  } finally {
    fetcher.mockRestore();
    delete process.env.EVIDENCE_SIGNING_KEY;
  }
});

test('local evidence requires a read key, attachment match and a local development database', async () => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const original = process.env;
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'orbit-evidence-'));
  const token = 'c'.repeat(64);
  const { localEvidenceDirectory } = require('../src/services/evidence');
  const fetcher = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('No network allowed'));
  try {
    process.env = { ...original, NODE_ENV: 'development', REPORT_DELIVERY_MODE: 'local-http',
      REPORT_LOCAL_EVIDENCE_DIR: dir, MONGODB_URI: 'mongodb://127.0.0.1:27017/orbit_reports_local',
      AWS_LAMBDA_FUNCTION_NAME: '', AWS_LAMBDA_RUNTIME_API: '', SSM_SECRET_PREFIX: '' };
    const created = await request(app).post('/reports').set('x-api-key', process.env.REPORT_API_KEY)
      .send(reportBody({ screenshot: token }));
    expect(created.status).toBe(201);
    const id = created.body.id;
    const url = '/reports/' + id + '/evidence/' + token;
    const file = path.join(dir, id + '-' + token + '.jpg');
    expect((await read(url)).status).toBe(404);
    const bytes = Buffer.from([255, 216, 255, 217]);
    await fs.writeFile(file, bytes);
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set('x-api-key', process.env.REPORT_API_KEY)).status).toBe(401);
    const result = await read(url);
    expect(result.status).toBe(200);
    expect(result.body.jpeg).toBe(bytes.toString('base64'));
    expect(result.headers['cache-control']).toContain('no-store');
    const other = 'd'.repeat(64);
    await fs.writeFile(path.join(dir, id + '-' + other + '.jpg'), bytes);
    expect((await read('/reports/' + id + '/evidence/' + other)).status).toBe(404);
    await fs.writeFile(file, 'not a jpeg');
    expect((await read(url)).status).toBe(404);
    for (const extra of [{ NODE_ENV: 'production' }, { AWS_LAMBDA_FUNCTION_NAME: 'lambda' },
      { MONGODB_URI: 'mongodb+srv://example.invalid/orbit_reports' }, { REPORT_LOCAL_EVIDENCE_DIR: 'relative' }]) {
      const valid = process.env;
      process.env = { ...valid, ...extra };
      expect(localEvidenceDirectory).toThrow();
      process.env = valid;
    }
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    process.env = original;
    fetcher.mockRestore();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('review metrics count distinct reporters without emitting names or punishing targets', async () => {
  const { emitReviewMetrics } = require('../src/services/reviewMetrics');
  const now = new Date('2026-12-01T05:00:00Z');
  for (let i = 0; i < 5; i++) {
    const res = await request(app).post('/reports').set('x-api-key', process.env.REPORT_API_KEY)
      .send(reportBody({ reporter: { id: 'user-' + i, name: 'Synthetic Private' } }));
    expect([200,201]).toContain(res.status);
  }
  const records = mongoose.connection.collection('reports');
  await records.updateMany({}, { $set: { created_at: now } });
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const metrics = await emitReviewMetrics(now.getTime() + 86400000);
    expect(metrics).toEqual({ PeakTargetReporters: 5, OldestUnresolvedSeconds: 86400 });
    expect(JSON.stringify(output.mock.calls)).not.toMatch(/Synthetic Private|event-1|user-/);
    expect((await records.findOne({})).status).toBe('pending');
  } finally { output.mockRestore(); }
});
