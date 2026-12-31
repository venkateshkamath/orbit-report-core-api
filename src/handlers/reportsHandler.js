const { submitReport, listReports, changeStatus } = require('../services/reportService');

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

async function updateReportStatus(req, res) {
  const result = await changeStatus(req.params.id, req.body);
  if (!result.ok) {
    res.status(result.httpStatus).json({ error: result.error });
    return;
  }
  res.json({ report: result.report });
}

module.exports = { createReport, getReports, updateReportStatus };
