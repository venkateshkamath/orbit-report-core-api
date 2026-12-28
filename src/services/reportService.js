const { Report, STATUSES, TARGET_TYPES, REPORT_TYPES, reportId } = require('../models/report');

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
      status: 'pending',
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
    status_history: (row.status_history || []).map((entry) => ({
      from: entry.from,
      to: entry.to,
      admin: entry.admin,
      note: entry.note,
      at: entry.at,
    })),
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

async function keepExisting(row) {
  return { ok: true, httpStatus: 200, id: row._id, reportStatus: row.status };
}

async function appendCatchupReporter(row, doc) {
  const entry = reporterEntry(doc);
  // Duplicate SQS deliveries can observe the same row concurrently. MongoDB
  // must recheck the reporter ID as part of the write, including legacy rows.
  await Report.updateOne(
    { _id: row._id, 'reporter.id': { $ne: entry.id }, 'reporters.id': { $ne: entry.id } },
    { $push: { reporters: entry } },
  );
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

/**
 * Move a report to another status and record who did it. Any status can follow any other,
 * so a mistake can be undone. The write only applies if the status is still the one the
 * admin was looking at, so two admins cannot silently overwrite each other.
 */
async function changeStatus(id, body) {
  const status = body?.status;
  const admin = typeof body?.admin === 'string' ? body.admin.trim() : '';
  const note = typeof body?.note === 'string' ? body.note.trim() : '';

  if (!STATUSES.includes(status)) {
    return { ok: false, httpStatus: 400, error: `status must be one of: ${STATUSES.join(', ')}.` };
  }
  if (!admin) {
    return { ok: false, httpStatus: 400, error: 'admin is required.' };
  }
  if (note.length > 500) {
    return { ok: false, httpStatus: 400, error: 'note must be 500 characters or fewer.' };
  }

  const row = await Report.findById(id).lean();
  if (!row) return { ok: false, httpStatus: 404, error: 'Report not found.' };
  if (row.status === status) {
    return { ok: false, httpStatus: 409, error: 'The report already has this status.' };
  }

  const entry = { from: row.status, to: status, admin, note, at: new Date() };
  const updated = await Report.findOneAndUpdate(
    { _id: id, status: row.status },
    { $set: { status }, $push: { status_history: entry } },
    { new: true },
  ).lean();
  if (!updated) {
    return { ok: false, httpStatus: 409, error: 'The report was changed by someone else. Reload and try again.' };
  }
  return { ok: true, httpStatus: 200, report: present(updated) };
}

module.exports = { submitReport, listReports, changeStatus };
