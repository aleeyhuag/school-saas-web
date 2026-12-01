import api from './client';

// The principal's report-card remarks, plus the closing / next-term dates.
export const getReportComments = (params) => api.get('/report-comments', { params }).then((r) => r.data);

// Drafts remarks for a few students; the AI call can take a while.
export const generateReportComments = (payload) =>
  api.post('/report-comments/generate', payload, { timeout: 90_000 }).then((r) => r.data);

export const saveReportComments = (payload) =>
  api.put('/report-comments', payload, { timeout: 60_000 }).then((r) => r.data);

export const updateTermDates = (payload) => api.put('/report-comments/term-dates', payload).then((r) => r.data);
