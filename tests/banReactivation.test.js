const { isExpired, reactivateExpiredBans } = require('../src/jobs/banReactivation');

const NOW = new Date('2026-12-10T00:00:00.000Z');

const ban = (id, expires_at, starts_at = '2026-12-01T00:00:00.000Z') => ({
  user_id: id,
  starts_at,
  expires_at,
});

/** A stand-in for the Orbit API: holds bans, serves `pageSize` of them, deletes on request. */
function fakeOrbit(bans, { pageSize = 200 } = {}) {
  const calls = [];
  let rows = [...bans];
  const fetchImpl = jest.fn(async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'GET') {
      return { ok: true, json: async () => ({ results: rows.slice(0, pageSize) }) };
    }
    const ids = JSON.parse(init.body).bans.map((b) => b.user_id);
    rows = rows.filter((r) => !ids.includes(r.user_id));
    return { ok: true, json: async () => ({ reactivated: ids.length }) };
  });
  return { fetchImpl, calls, remaining: () => rows.map((r) => r.user_id) };
}

const run = (orbit) =>
  reactivateExpiredBans({
    now: NOW,
    fetchImpl: orbit.fetchImpl,
    baseUrl: 'http://orbit.test/',
    apiKey: 'key',
  });

test('a ban counts as expired only once its whole period has passed', () => {
  expect(isExpired(ban('a', '2026-12-09T23:59:59.999Z'), NOW)).toBe(true);
  expect(isExpired(ban('a', NOW.toISOString()), NOW)).toBe(true);
  expect(isExpired(ban('a', '2026-12-10T00:00:00.001Z'), NOW)).toBe(false);
  // Dates that cannot describe a real restriction period are left alone.
  expect(isExpired(ban('a', '2026-11-01T00:00:00.000Z'), NOW)).toBe(false);
  expect(isExpired(ban('a', 'soon'), NOW)).toBe(false);
  expect(isExpired(ban('a', '2026-12-09T00:00:00.000Z', null), NOW)).toBe(false);
});

test('reactivates expired accounts and leaves running bans', async () => {
  const orbit = fakeOrbit([ban('old', '2026-12-05T00:00:00.000Z'), ban('running', '2026-12-20T00:00:00.000Z')]);

  await expect(run(orbit)).resolves.toBe(1);

  expect(orbit.remaining()).toEqual(['running']);
  const [list, post] = orbit.calls;
  expect(list.url).toBe('http://orbit.test/api/internal/bans');
  expect(list.init.headers['x-api-key']).toBe('key');
  expect(post.url).toBe('http://orbit.test/api/internal/bans/reactivate');
  expect(JSON.parse(post.init.body)).toEqual({
    bans: [{ user_id: 'old', expires_at: '2026-12-05T00:00:00.000Z' }],
  });
});

test('sends nothing to reactivate when no ban has expired', async () => {
  const orbit = fakeOrbit([ban('running', '2026-12-20T00:00:00.000Z')]);
  await expect(run(orbit)).resolves.toBe(0);
  expect(orbit.calls).toHaveLength(1);
});

test('keeps going when there are more expired bans than one page', async () => {
  const orbit = fakeOrbit(
    ['a', 'b', 'c'].map((id) => ban(id, '2026-12-05T00:00:00.000Z')),
    { pageSize: 2 },
  );
  await expect(run(orbit)).resolves.toBe(3);
  expect(orbit.remaining()).toEqual([]);
});

test('fails when the Orbit API refuses the call', async () => {
  const orbit = { fetchImpl: jest.fn(async () => ({ ok: false, status: 401 })) };
  await expect(run(orbit)).rejects.toThrow('401');
});
