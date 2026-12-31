// One run per approved, unique synthetic user/target pair. No credentials on the CLI.
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');

function origin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value) throw new Error('HTTPS origin required');
  return url.origin;
}

async function checkDelivery(env, http = fetch) {
  if (env.CONFIRM_SYNTHETIC_WRITE !== 'yes' || !env.SYNTHETIC_USER_JWT ||
      !env.REPORT_READ_KEY || !/^[a-f0-9]{24}$/.test(env.SYNTHETIC_TARGET_ID)) {
    throw new Error('Missing explicit probe inputs');
  }
  const api = origin(env.ORBIT_API_URL);
  const reports = origin(env.REPORT_API_URL);
  const marker = 'Synthetic delivery check ' + randomUUID();
  const start = Date.now();
  const accepted = await http(api + '/api/reports', {
    redirect: 'error', method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { authorization: 'Bearer ' + env.SYNTHETIC_USER_JWT, 'content-type': 'application/json' },
    body: JSON.stringify({ target_type: 'user', target_id: env.SYNTHETIC_TARGET_ID, report_type: 'other', description: marker }),
  });
  if (accepted.status !== 202) throw new Error('Intake failed');
  const { id } = await accepted.json();
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid receipt');
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const read = await http(reports + '/reports/' + id, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      headers: { 'x-api-key': env.REPORT_READ_KEY },
    });
    if (read.status === 404) {
      await wait(1500);
      continue;
    }
    if (!read.ok) throw new Error('Read failed');
    const { report } = await read.json();
    if (report?.id !== id || report?.target_id !== env.SYNTHETIC_TARGET_ID ||
        report?.description !== marker) throw new Error('Stale receipt or wrong report');
    return Date.now() - start;
  }
  throw new Error('Delivery timed out');
}

if (require.main === module) {
  checkDelivery(process.env).then(ms => console.log('Synthetic delivery verified in', ms, 'ms'))
    .catch(() => {
      console.error('Synthetic report delivery failed. Check intake, worker, DLQ and receipt.');
      process.exitCode = 1;
    });
}
module.exports = { checkDelivery };
