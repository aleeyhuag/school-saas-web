import api from './client';

// Patch 13 — report card style + skills & behaviour.

// The school's report-card style and its list of skills & behaviour items (management only).
export const getReportCardSettings = () => api.get('/report-card-settings').then((r) => r.data);
export const updateReportCardTemplate = (template) =>
  api.put('/report-card-settings', { template }).then((r) => r.data);
export const saveReportTraits = (traits) => api.put('/report-card-traits', { traits }).then((r) => r.data);

// Each student's ratings for a class and term (class teacher or management).
export const getTraitRatings = (params) => api.get('/trait-ratings', { params }).then((r) => r.data);
export const saveTraitRatings = (payload) => api.put('/trait-ratings', payload, { timeout: 60_000 }).then((r) => r.data);
