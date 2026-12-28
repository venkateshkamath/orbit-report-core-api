/** HTTP endpoints this service exposes. Host and port come from the environment. */
const API_ENDPOINTS = {
  health: { method: 'GET', path: '/health' },
  createReport: { method: 'POST', path: '/reports' },
  listReports: { method: 'GET', path: '/reports' },
  changeReportStatus: { method: 'PATCH', path: '/reports/:id/status' },
};

module.exports = { API_ENDPOINTS };
