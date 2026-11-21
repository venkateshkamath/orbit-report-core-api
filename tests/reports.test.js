const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { createApp } = require('../src/app');
const { reportId } = require('../src/models/report');
const { API_ENDPOINTS } = require('../src/constants/apiEndpoints');

process.env.REPORT_API_KEY = 'test-report-key';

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
    expect(first.body.status).toBe('open');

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
      .set('x-api-key', process.env.REPORT_API_KEY);

    expect(listed.status).toBe(200);
    expect(listed.body.count).toBe(1);
    expect(listed.body.results[0].snapshot.event_name).toBe('Night walk');
    expect(listed.body.results[0].description).toBe('Looks fake.');
    expect(listed.body.results[0].reporters).toHaveLength(1);
    expect(listed.body.results[0].reporters[0].id).toBe('reporter-1');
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
      .set('x-api-key', process.env.REPORT_API_KEY);

    expect(listed.body.count).toBe(1);
    const stored = listed.body.results[0];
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
      .set('x-api-key', process.env.REPORT_API_KEY);
    expect(listed.body.count).toBe(2);
  });
});
