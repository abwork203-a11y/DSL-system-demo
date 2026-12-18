 const express = require('express');
  const { requireAuth } = require('../middleware/auth');
  const { withRls } = require('../middleware/rls');
  const controller = require('../controllers/settingsController');
 
  const router = express.Router();
 
  router.get('/credit', requireAuth, withRls(controller.getCredit));
  router.put('/credit', requireAuth, withRls(controller.updateCredit));
 
  module.exports = router;