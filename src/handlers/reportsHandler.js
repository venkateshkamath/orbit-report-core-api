const { submitReport, listReports, getReport, changeStatus } = require('../services/reportService');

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
    outstanding: req.query.outstanding === 'true',
    status: req.query.status,
    targetType: req.query.target_type,
  });
  if (page.error) return res.status(400).json(page);
  res.json(page);
}

async function getDetail(req, res) {
  const report = await getReport(req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  res.json({ report });
}

async function updateReportStatus(req, res) {
  // Standalone Express and Lambda must both default to read-only.
  if (process.env.REPORT_STATUS_UPDATES_ENABLED !== 'true') {
    return res.status(403).json({ error: 'Status changes are disabled.' });
  }
  const result = await changeStatus(req.params.id, req.body);
  if (!result.ok) {
    res.status(result.httpStatus).json({ error: result.error });
    return;
  }
  res.json({ report: result.report });
}

module.exports = { createReport, getReports, getDetail, updateReportStatus };
