const { getSignedUrl } = require('@aws-sdk/cloudfront-signer');
const { Report } = require('../models/report');
const fs = require('node:fs/promises');
const path = require('node:path');

const validId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function localEvidenceDirectory() {
  const env = process.env;
  if (env.REPORT_DELIVERY_MODE !== 'local-http') return null;
  if (env.NODE_ENV !== 'development' || env.AWS_LAMBDA_FUNCTION_NAME ||
      env.AWS_LAMBDA_RUNTIME_API || env.SSM_SECRET_PREFIX ||
      !/^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/orbit_reports_local$/.test(env.MONGODB_URI || '') ||
      !path.isAbsolute(env.REPORT_LOCAL_EVIDENCE_DIR || '')) {
    throw new Error('Local reports require a development database and private directory');
  }
  return env.REPORT_LOCAL_EVIDENCE_DIR;
}

async function getEvidence(id, token) {
  if (!validId(id) || !validId(token)) return null;
  const attached = await Report.exists({
    _id: id, $or: [{ screenshot: token }, { 'reporters.screenshot': token }],
  });
  if (!attached) return null;

  const directory = localEvidenceDirectory();
  if (directory) {
    const file = path.join(directory, id + '-' + token + '.jpg');
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size < 4 || stat.size > 2097152) return null;
      const bytes = await fs.readFile(file);
      if (bytes.length !== stat.size || bytes[0] !== 255 || bytes[1] !== 216) return null;
      return bytes.toString('base64');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  const domain = process.env.EVIDENCE_DOMAIN;
  if (!/^[a-z0-9]+\.cloudfront\.net$/.test(domain)) throw new Error('Missing evidence distribution');
  const url = getSignedUrl({
    url: 'https://' + domain + '/screenshots/' + id + '/' + token + '.jpg',
    keyPairId: process.env.EVIDENCE_KEY_ID,
    privateKey: process.env.EVIDENCE_SIGNING_KEY,
    dateLessThan: new Date(Date.now() + 30000).toISOString(),
  });
  // Never return or log the bearer URL. Each view goes through authorization.
  const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000) });
  const size = Number(response.headers.get('content-length'));
  if (!response.ok || response.headers.get('content-type') !== 'image/jpeg' ||
      !Number.isSafeInteger(size) || size < 4 || size > 2097152) {
    await response.body?.cancel();
    throw new Error('Evidence unavailable');
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length !== size || bytes[0] !== 255 || bytes[1] !== 216) throw new Error('Invalid evidence');
  return bytes.toString('base64');
}

module.exports = { getEvidence, validId, localEvidenceDirectory };
