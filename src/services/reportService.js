const { Report, TARGET_TYPES, REPORT_TYPES, reportId } = require('../models/report');

function readReport(body) {
  const reporterId = body?.reporter?.id;
  const reporterName = body?.reporter?.name;
  const targetType = body?.target_type;
  const targetId = body?.target_id;
  const reportType = body?.report_type;
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const screenshot = typeof body?.screenshot === 'string' && body.screenshot ? body.screenshot : null;
  const snapshot = body?.snapshot;

  if (!reporterId || typeof reporterId !== 'string' || !reporterName || typeof reporterName !== 'string') {
    return { error: 'Reporter id and name are required.' };
  }
  if (!TARGET_TYPES.includes(targetType)) {
    return { error: 'target_type must be user, catchup, or message.' };
  }
  if (!targetId || typeof targetId !== 'string') {
    return { error: 'target_id is required.' };
  }
  if (!REPORT_TYPES.includes(reportType)) {
    return { error: 'report_type is invalid.' };
  }
  if (description.length > 500) {
    return { error: 'description must be 500 characters or fewer.' };
  }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return { error: 'snapshot is required.' };
  }

  return {
    value: {
      _id: reportId(reporterId, targetType, targetId),
      reporter: { id: reporterId, name: reporterName },
      target_type: targetType,
      target_id: targetId,
      report_type: reportType,
      description,
      screenshot,
      snapshot,
      status: 'open',
    },
  };
}

function present(row) {
  return {
    id: row._id,
    reporter: row.reporter,
    reporters: (row.reporters || []).map((entry) => ({
      id: entry.id,
      name: entry.name,
      report_type: entry.report_type,
      description: entry.description,
      screenshot: entry.screenshot,
      reported_at: entry.reported_at,
    })),
    target_type: row.target_type,
    target_id: row.target_id,
    report_type: row.report_type,
    description: row.description,
    screenshot: row.screenshot,
    snapshot: row.snapshot,
    status: row.status,
    created_at: row.created_at,
  };
}

function reporterEntry(doc) {
  return {
    id: doc.reporter.id,
    name: doc.reporter.name,
    report_type: doc.report_type,
    description: doc.description,
    screenshot: doc.screenshot,
    reported_at: new Date(),
  };
}

function alreadyReported(row, reporterId) {
  if (row.reporter?.id === reporterId) return true;
  return (row.reporters || []).some((entry) => entry.id === reporterId);
}

async function keepExisting(row) {
  return { ok: true, httpStatus: 200, id: row._id, reportStatus: row.status };
}

async function appendCatchupReporter(row, doc) {
  const entry = reporterEntry(doc);
  if (!alreadyReported(row, entry.id)) {
    await Report.updateOne({ _id: row._id }, { $push: { reporters: entry } });
  }
  const stored = await Report.findById(row._id).lean();
  return keepExisting(stored);
}

async function submitReport(body) {
  const parsed = readReport(body);
  if (parsed.error) {
    return { ok: false, httpStatus: 400, error: parsed.error };
  }

  const doc = { ...parsed.value, reporters: [reporterEntry(parsed.value)] };
  const existing = await Report.findById(doc._id).lean();
  if (existing) {
    if (doc.target_type === 'catchup') return appendCatchupReporter(existing, doc);
    return keepExisting(existing);
  }

  try {
    const created = await Report.create(doc);
    return { ok: true, httpStatus: 201, id: created._id, reportStatus: created.status };
  } catch (error) {
    if (error.code === 11000) {
      const row = await Report.findById(doc._id).lean();
      if (!row) throw error;
      if (doc.target_type === 'catchup') return appendCatchupReporter(row, doc);
      return keepExisting(row);
    }
    throw error;
  }
}

async function listReports({ status, targetType } = {}) {
  const query = {};
  if (status) query.status = String(status);
  if (targetType) query.target_type = String(targetType);

  const rows = await Report.find(query).sort({ created_at: -1 }).limit(50).lean();
  return {
    count: rows.length,
    results: rows.map(present),
  };
}

module.exports = { submitReport, listReports };
