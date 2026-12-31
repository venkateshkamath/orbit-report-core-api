const request = require('supertest');
const { createApp } = require('../src/app');
const { Report } = require('../src/models/report');
const { getReport, submitReport } = require('../src/services/reportService');

const originalEnv = process.env;
beforeEach(() => {
  process.env = { ...originalEnv, REPORT_API_KEY: 'ingest', REPORT_READ_KEY: 'read', REPORT_STATUS_KEY: 'edit' };
  delete process.env.REPORT_STATUS_UPDATES_ENABLED;
});
afterEach(() => {
  process.env = originalEnv;
  jest.restoreAllMocks();
});

test.each([undefined, 'false', '1', 'TRUE'])('Express refuses editing with switch %s', async value => {
  if (value !== undefined) process.env.REPORT_STATUS_UPDATES_ENABLED = value;
  const find = jest.spyOn(Report, 'findById').mockImplementation(() => { throw new Error('unexpected lookup'); });
  const path = '/reports/' + 'a'.repeat(64) + '/status';
  const app = createApp();
  await request(app).patch(path).set('x-api-key', 'read').send({}).expect(401);
  await request(app).patch(path).set('x-api-key', 'edit')
    .send({ expectedRevision: 1, status: 'resolved', admin: 'fixture' }).expect(403);
  expect(find).not.toHaveBeenCalled();
});

test('new and legacy message reports only expose metadata, statement and private evidence', async () => {
  const input = {
    target_type: 'message', target_id: 'm1', report_type: 'spam',
    reporter: { id: 'r1', name: 'Reporter' }, description: 'My statement', screenshot: 'b'.repeat(64),
    snapshot: {
      id: 'm1', content: 'private fixture', image: 'https://example.invalid/chat.jpg',
      sender: { id: 's1', content: 'private fixture' },
      event: { id: 'e1', host: { username: 'host', extra: 'private fixture' } },
    },
  };
  const find = jest.spyOn(Report, 'findById').mockReturnValue({ lean: async () => null });
  const create = jest.spyOn(Report, 'create').mockImplementation(async doc => doc);
  const receipt = await submitReport(input);
  expect(receipt.httpStatus).toBe(201);
  find.mockReturnValue({ lean: async () => ({ ...input, _id: receipt.id }) });
  const detail = await getReport(receipt.id);
  for (const row of [create.mock.calls[0][0], detail]) {
    expect(JSON.stringify(row)).not.toMatch(/private fixture|chat\.jpg/);
    expect(row.snapshot.sender.id).toBe('s1');
    expect(row.snapshot.event.host.username).toBe('host');
    expect(row.description).toBe(input.description);
    expect(row.screenshot).toBe(input.screenshot);
  }
});
