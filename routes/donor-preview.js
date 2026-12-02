const express = require('express');
const data = require('../data/donor-preview');
const { buildDonorPage } = require('../services/donors');
const router = express.Router();

// Explicit opt-in, fictional data only. This is not authentication or an admin bypass.
router.get('/dev/donors', (req, res, next) => {
  if (process.env.DONOR_PREVIEW !== '1' || process.env.NODE_ENV === 'production') return next();
  res.set('Cache-Control', 'no-store');
  res.render('admin/donors', { title: 'Donor Page', ...buildDonorPage(data, req.query, '/dev/donors'), preview: true });
});
module.exports = router;
