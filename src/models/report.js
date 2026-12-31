const crypto = require('crypto');
const mongoose = require('mongoose');

const TARGET_TYPES = ['user', 'catchup', 'message'];
const REPORT_TYPES = ['spam', 'harassment', 'inappropriate', 'scam', 'other'];
const STATUSES = ['pending', 'under_review', 'resolved', 'action_taken'];

/** Values stored before the lifecycle was renamed. See migrateLegacyStatuses. */
const LEGACY_STATUSES = {
  open: 'pending',
  reviewed: 'under_review',
  actioned: 'action_taken',
  dismissed: 'resolved',
};

/**
 * Same derivation as the mobile backend.
 * A catchup is one row no matter who reports it. A user or message stays one
 * row per reporter.
 */
function reportId(reporterId, targetType, targetId) {
  const key = targetType === 'catchup'
    ? `catchup:${targetId}`
    : `${reporterId}:${targetType}:${targetId}`;
  return crypto.createHash('sha256').update(key).digest('hex');
}

const reportSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    reporter: {
      id: { type: String, required: true },
      name: { type: String, required: true },
    },
    target_type: { type: String, enum: TARGET_TYPES, required: true },
    target_id: { type: String, required: true },
    report_type: { type: String, enum: REPORT_TYPES, required: true },
    description: { type: String, default: '', maxlength: 500 },
    screenshot: { type: String, default: null },
    reporters: [
      {
        id: { type: String, required: true },
        name: { type: String, required: true },
        report_type: { type: String, enum: REPORT_TYPES, required: true },
        description: { type: String, default: '', maxlength: 500 },
        screenshot: { type: String, default: null },
        reported_at: { type: Date, required: true },
      },
    ],
    snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    revision: { type: Number, default: 1, min: 1 },
    status: { type: String, enum: STATUSES, default: 'pending' },
    status_history: [
      {
        _id: false,
        from: { type: String, enum: STATUSES, required: true },
        to: { type: String, enum: STATUSES, required: true },
        admin: { type: String, required: true },
        note: { type: String, default: '', maxlength: 500 },
        at: { type: Date, required: true },
      },
    ],
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } },
);

reportSchema.index({ 'reporter.id': 1, target_type: 1, target_id: 1 }, { unique: true });

reportSchema.index({ status: 1, created_at: 1, _id: 1 });
reportSchema.index({ created_at: -1, _id: -1 });

const Report = mongoose.models.Report || mongoose.model('Report', reportSchema);

/** One-off, safe to repeat: moves reports saved with the old status names to the new ones. */
async function migrateLegacyStatuses() {
  for (const [legacy, current] of Object.entries(LEGACY_STATUSES)) {
    await Report.collection.updateMany({ status: legacy }, { $set: { status: current } });
  }
}

module.exports = {
  STATUSES,
  migrateLegacyStatuses,
  TARGET_TYPES,
  REPORT_TYPES,
  reportId,
  Report,
};
