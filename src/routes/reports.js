const { Router } = require('express');
const { requireApiKey } = require('../middleware/apiKey');
const reportsHandler = require('../handlers/reportsHandler');
const { API_ENDPOINTS } = require('../constants/apiEndpoints');

const router = Router();

function asyncRoute(fn) {
  return function asyncRoute(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

router.post(API_ENDPOINTS.createReport.path, requireApiKey, asyncRoute(reportsHandler.createReport));
router.get(API_ENDPOINTS.listReports.path, requireApiKey, asyncRoute(reportsHandler.getReports));
router.patch(
  API_ENDPOINTS.changeReportStatus.path,
  requireApiKey,
  asyncRoute(reportsHandler.updateReportStatus),
);

module.exports = router;
