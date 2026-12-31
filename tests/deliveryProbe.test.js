const { checkDelivery } = require('../scripts/check-delivery.cjs');
const env = {
  ORBIT_API_URL: 'https://orbit.invalid', REPORT_API_URL: 'https://reports.invalid',
  SYNTHETIC_USER_JWT: 'fixture-token', REPORT_READ_KEY: 'read-only-fixture',
  SYNTHETIC_TARGET_ID: 'b'.repeat(24), CONFIRM_SYNTHETIC_WRITE: 'yes',
};

test('probe requires explicit consent, separates credentials and rejects an old receipt', async () => {
  const http = jest.fn();
  await expect(checkDelivery({}, http)).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
  const id = 'a'.repeat(64);
  let body;
  http.mockImplementation(async (url, init) => {
    if (init.method === 'POST') {
      expect(init.headers['x-api-key']).toBeUndefined();
      body = JSON.parse(init.body);
      return Response.json({ id }, { status: 202 });
    }
    expect(init.headers.authorization).toBeUndefined();
    expect(init.headers['x-api-key']).toBe(env.REPORT_READ_KEY);
    return Response.json({ report: { ...body, id } });
  });
  await expect(checkDelivery(env, http)).resolves.toBeGreaterThanOrEqual(0);
  const stale = { ...body, id };
  http.mockResolvedValueOnce(Response.json({ id }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ report: stale }));
  await expect(checkDelivery(env, http)).rejects.toThrow('Stale receipt');
});
