/**
 * Reactivates accounts whose temporary ban has run out.
 *
 * Users belong to the Orbit backend, so this job reads each ban's start and expiry dates
 * from it, picks the finished ones, and asks it to clear them. This service never opens
 * the Orbit database.
 */

const cron = require('node-cron');
const config = require('../config');

const LIST_PATH = '/api/internal/bans';
const REACTIVATE_PATH = '/api/internal/bans/reactivate';
const TIMEOUT_MS = 15000;

/** True only for a well-formed ban whose whole restriction period has passed. */
function isExpired(ban, now) {
  const start = Date.parse(ban?.starts_at);
  const end = Date.parse(ban?.expires_at);
  return end > start && end <= now.getTime();
}

async function callOrbit(path, { body, fetchImpl, baseUrl, apiKey }) {
  const res = await fetchImpl(`${baseUrl}${path}`, {
    redirect: 'error',
    method: body ? 'POST' : 'GET',
    headers: {
      'x-api-key': apiKey,
      accept: 'application/json',
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Orbit API answered ${res.status} for ${path}.`);
  }
  return res.json();
}

/**
 * One pass. The list is ordered by expiry and capped by the Orbit API, so it is read again
 * for as long as the previous batch cleared something.
 * Returns the number of accounts reactivated.
 */
async function reactivateExpiredBans({
  now = new Date(),
  fetchImpl = fetch,
  baseUrl = config.ORBIT_API_URL,
  apiKey = process.env.BAN_CLEANUP_KEY,
} = {}) {
  const options = { fetchImpl, baseUrl: baseUrl.replace(/\/+$/, ''), apiKey };
  let total = 0;

  for (;;) {
    const { results } = await callOrbit(LIST_PATH, options);
    const expired = results
      .filter((ban) => isExpired(ban, now))
      .map(({ user_id, expires_at }) => ({ user_id, expires_at }));
    if (!expired.length) return total;

    const { reactivated } = await callOrbit(REACTIVATE_PATH, { ...options, body: { bans: expired } });
    if (!reactivated) return total;
    total += reactivated;
  }
}

async function run() {
  try {
    const count = await reactivateExpiredBans();
    console.log(`[ban-reactivation] reactivated ${count} account(s)`);
  } catch (error) {
    // The next run retries; an expired ban already stops applying in the Orbit API.
    console.error('[ban-reactivation] failed:', error.message);
  }
}

/** Start the schedule, plus one pass now to cover runs missed while the service was down. */
function startBanReactivationJob() {
  if (!config.ORBIT_API_URL || !process.env.BAN_CLEANUP_KEY || process.env.BAN_CLEANUP_KEY === process.env.REPORT_API_KEY) {
    console.warn('[ban-reactivation] Missing endpoint or dedicated credential; the job is disabled.');
    return null;
  }
  const task = cron.schedule(config.BAN_REACTIVATION_CRON, run, { timezone: 'UTC', noOverlap: true });
  console.log(`[ban-reactivation] scheduled "${config.BAN_REACTIVATION_CRON}" (UTC)`);
  void run();
  return task;
}

module.exports = { isExpired, reactivateExpiredBans, startBanReactivationJob };
