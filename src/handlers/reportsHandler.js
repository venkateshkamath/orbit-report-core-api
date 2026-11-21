const { submitReport, listReports } = require('../services/reportService');

async function createReport(req, res) {
  const result = await submitReport(req.body);
  if (!result.ok) {
    res.status(result.httpStatus).json({ error: result.error });
    return;
  }
  res.status(result.httpStatus).json({ id: result.id, status: result.reportStatus });
}

async function getReports(req, res) {
  const page = await listReports({
    status: req.query.status,
    targetType: req.query.target_type,
  });
  res.json(page);
}

module.exports = { createReport, getReports };
