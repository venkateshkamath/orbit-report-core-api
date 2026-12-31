const { Report, STATUSES, TARGET_TYPES, REPORT_TYPES, reportId } = require('../models/report');

const { validId } = require('./evidence');
const { messageMetadata } = require('./messageMetadata');

// No external media links are returned from a report. Existing public uploads
// must be migrated separately. Never fetch arbitrary URLs supplied in reports.
function privateSnapshot(snapshot) {
  const { avatar, image, events, ...fields } = snapshot || {};
  if (Array.isArray(events)) fields.events = events.map(({ image: cover, ...event }) => event);
  return fields;
}

function readReport(body) {
  const reporterId = body?.reporter?.id;
  const reporterName = body?.reporter?.name;
  const targetType = body?.target_type;
  const targetId = body?.target_id;
  const reportType = body?.report_type;
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const screenshot = body?.screenshot ?? null;
  if (screenshot !== null && !validId(screenshot)) return { error: 'Invalid evidence reference.' };
  const snapshot = body?.snapshot;

  if (!reporterId || typeof reporterId !== 'string' || reporterId.length > 128 ||
      !reporterName || typeof reporterName !== 'string' || reporterName.length > 256) {
    return { error: 'Reporter id and name are required.' };
  }
  if (!TARGET_TYPES.includes(targetType)) {
    return { error: 'target_type must be user, catchup, or message.' };
  }
  if (!targetId || typeof targetId !== 'string' || targetId.length > 128) {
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
      snapshot: targetType === 'message' ? messageMetadata(snapshot) : snapshot,
      status: 'pending',
    },
  };
}

function present(row) {
  return {
    id: row._id,
    revision: row.revision ?? 1,
    reporter: row.reporter,
    reporters: (row.reporters || []).map((entry) => ({
      id: entry.id,
      name: entry.name,
      report_type: entry.report_type,
      description: entry.description,
      screenshot: validId(entry.screenshot) ? entry.screenshot : null,
      reported_at: entry.reported_at,
    })),
    target_type: row.target_type,
    target_id: row.target_id,
    report_type: row.report_type,
    description: row.description,
    screenshot: validId(row.screenshot) ? row.screenshot : null,
    snapshot: row.target_type === 'message' ? messageMetadata(row.snapshot) : privateSnapshot(row.snapshot),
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

const outstandingStatuses = ['pending', 'under_review'];
const unresolved = { status: { $in: outstandingStatuses } };

async function getReport(id) {
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  const row = await Report.findById(id).lean();
  return row && present(row);
}

// Return a bounded projection even when every snapshot is at the byte limit.
// Keep message text, attachment references, notes and reporter statements off lists.
async function listReports({ status, targetType, outstanding = false } = {}) {
  const query = outstanding ? { ...unresolved } : {};
  if (status) {
    if (!(outstanding ? outstandingStatuses : STATUSES).includes(status)) return { error: 'Invalid status.' };
    query.status = status;
  }
  if (targetType) {
    if (!TARGET_TYPES.includes(targetType)) return { error: 'Invalid target type.' };
    query.target_type = targetType;
  }
  const direction = outstanding ? 1 : -1;
  const [rows, unresolvedCount, oldest] = await Promise.all([
    Report.aggregate([
      { $match: query }, { $sort: { created_at: direction, _id: direction } }, { $limit: 50 },
      { $project: {
        _id: 0, id: '$_id', revision: { $ifNull: ['$revision', 1] },
        status: 1, created_at: 1, target_type: 1, target_id: 1, report_type: 1,
        reporter: 1,
        reporter_count: { $max: [1, { $size: { $ifNull: ['$reporters', []] } }] },
        reporters: { $map: {
          input: { $slice: [{ $ifNull: ['$reporters', []] }, 20] }, as: 'p',
          in: { id: '$p.id', name: '$p.name', report_type: '$p.report_type' },
        } },
        target_label: { $substrCP: [{ $convert: {
          input: { $switch: { branches: [
            { case: { $eq: ['$target_type', 'user'] }, then: '$snapshot.username' },
            { case: { $eq: ['$target_type', 'catchup'] }, then: '$snapshot.event_name' },
          ], default: '$target_id' } }, to: 'string', onNull: '', onError: '',
        } }, 0, 80] },
        has_evidence: { $or: [
          { $toBool: '$screenshot' },
          { $anyElementTrue: [{ $map: { input: { $ifNull: ['$reporters', []] }, as: 'p', in: { $toBool: '$p.screenshot' } } }] },
        ] },
      } },
    ]),
    Report.countDocuments(unresolved),
    Report.findOne(unresolved).sort({ created_at: 1, _id: 1 }).select('created_at').lean(),
  ]);
  return {
    count: rows.length, results: rows, unresolvedCount,
    oldestUnresolvedAt: oldest?.created_at ?? null,
  };
}

async function changeStatus(id, body) {
  const expected = body?.expectedRevision;
  if (!Number.isSafeInteger(expected) || expected < 1 || expected >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, httpStatus: 400, error: 'A positive expectedRevision is required.' };
  }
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

  const row = await Report.findById(id).select('status revision').lean();
  if (!row) return { ok: false, httpStatus: 404, error: 'Report not found.' };
  const conflict = { ok: false, httpStatus: 409,
    error: 'This report has been updated since you opened it. Refresh to see the latest changes.' };
  if ((row.revision ?? 1) !== expected) return conflict;
  if (row.status === status) {
    return { ok: false, httpStatus: 409, error: 'The report already has this status.' };
  }

  const entry = { from: row.status, to: status, admin, note, at: new Date() };
  const updated = await Report.findOneAndUpdate(
    // Existing unversioned records start at revision one. The same atomic
    // compare-and-set promotes them directly to two on the first edit.
    { _id: id, status: row.status, ...(expected === 1
      ? { $or: [{ revision: 1 }, { revision: { $exists: false } }] }
      : { revision: expected }) },
    { $set: { status, revision: expected + 1 }, $push: { status_history: entry } },
    { new: true },
  ).lean();
  if (!updated) return conflict;
  const { id: reportId, status: current, status_history, revision } = present(updated);
  return { ok: true, httpStatus: 200, report: { id: reportId, status: current, status_history, revision } };
}

module.exports = { submitReport, listReports, getReport, changeStatus };
