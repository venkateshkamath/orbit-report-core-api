const { Report } = require('../models/report');

// Emit aggregate numbers only. A repeated target needs human review.
async function emitReviewMetrics(now = Date.now()) {
  const [oldest, peak] = await Promise.all([
    Report.findOne({ status: { $in: ['pending', 'under_review'] } })
      .sort({ created_at: 1 }).select('created_at').lean(),
    Report.aggregate([
      { $match: { status: { $in: ['pending', 'under_review'] } } },
      { $project: { target_type: 1, target_id: 1, ids: { $setUnion: [
        ['$reporter.id'], { $ifNull: ['$reporters.id', []] },
      ] } } },
      { $unwind: '$ids' },
      { $group: { _id: { type: '$target_type', id: '$target_id' }, reporters: { $addToSet: '$ids' } } },
      { $project: { _id: 0, count: { $size: '$reporters' } } },
      { $sort: { count: -1 } }, { $limit: 1 },
    ]),
  ]);
  const metrics = {
    OldestUnresolvedSeconds: oldest ? Math.max(0, Math.floor((now - oldest.created_at.getTime()) / 1000)) : 0,
    PeakTargetReporters: peak[0]?.count ?? 0,
  };
  console.log(JSON.stringify({
    _aws: { Timestamp: now, CloudWatchMetrics: [{
      Namespace: 'Orbit/Reports', Dimensions: [[]], Metrics: [
        { Name: 'OldestUnresolvedSeconds', Unit: 'Seconds' },
        { Name: 'PeakTargetReporters', Unit: 'Count' },
      ],
    }] },
    ...metrics,
  }));
  return metrics;
}
module.exports = { emitReviewMetrics };
