const crypto = require('crypto');
const config = require('../config');

function keysMatch(received, expected) {
  const left = Buffer.from(String(received));
  const right = Buffer.from(String(expected));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Service credential for the Orbit backend. A user JWT is not accepted here.
 * The key is read on each request so tests can set it before the first call.
 */
function requireApiKey(req, res, next) {
  const expected = process.env.REPORT_API_KEY || config.REPORT_API_KEY;
  const received = req.headers['x-api-key'];

  if (!expected || !received || !keysMatch(received, expected)) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }

  next();
}

module.exports = { requireApiKey, keysMatch };
