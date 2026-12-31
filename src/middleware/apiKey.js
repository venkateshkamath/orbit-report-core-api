const crypto = require('crypto');

function keysMatch(received, expected) {
  const left = Buffer.from(String(received));
  const right = Buffer.from(String(expected));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

// The dispatch secret authorizes ingestion only. Refuse ambiguous configurations.
const keys = { POST: 'REPORT_API_KEY', GET: 'REPORT_READ_KEY', PATCH: 'REPORT_STATUS_KEY' };

function authorized(method, received) {
  const expected = process.env[keys[method]];
  return Boolean(expected?.trim() && received && keysMatch(received, expected) &&
    Object.values(keys).every(name => name === keys[method] || process.env[name] !== expected));
}

function requireApiKey(req, res, next) {
  if (!authorized(req.method, req.headers['x-api-key'])) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  next();
}

module.exports = { requireApiKey, authorized, keysMatch };
