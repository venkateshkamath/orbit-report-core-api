const { Router } = require('express');
const { requireApiKey } = require('../middleware/apiKey');
const reportsHandler = require('../handlers/reportsHandler');
const { API_ENDPOINTS } = require('../constants/apiEndpoints');

const { getEvidence } = require('../services/evidence');
const router = Router();

router.get('/reports/:id/evidence/:token', requireApiKey, asyncRoute(async (req, res) => {
  const jpeg = await getEvidence(req.params.id, req.params.token);
  if (!jpeg) return res.status(404).json({ error: 'Evidence not found.' });
  res.json({ jpeg });
}));

function asyncRoute(fn) {
  return function asyncRoute(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

router.post(API_ENDPOINTS.createReport.path, requireApiKey, asyncRoute(reportsHandler.createReport));
router.get(API_ENDPOINTS.listReports.path, requireApiKey, asyncRoute(reportsHandler.getReports));
router.get(API_ENDPOINTS.reportDetail.path, requireApiKey, asyncRoute(reportsHandler.getDetail));
router.patch(
  API_ENDPOINTS.changeReportStatus.path,
  requireApiKey,
  asyncRoute(reportsHandler.updateReportStatus),
);

module.exports = router;
