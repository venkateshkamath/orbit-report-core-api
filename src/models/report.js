const crypto = require('crypto');
const mongoose = require('mongoose');

const TARGET_TYPES = ['user', 'catchup', 'message'];
const REPORT_TYPES = ['spam', 'harassment', 'inappropriate', 'scam', 'other'];
const STATUSES = ['open', 'reviewed', 'actioned', 'dismissed'];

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
    status: { type: String, enum: STATUSES, default: 'open' },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } },
);

reportSchema.index({ 'reporter.id': 1, target_type: 1, target_id: 1 }, { unique: true });

module.exports = {
  TARGET_TYPES,
  REPORT_TYPES,
  reportId,
  Report: mongoose.models.Report || mongoose.model('Report', reportSchema),
};
