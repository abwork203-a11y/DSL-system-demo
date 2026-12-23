const express = require('express');
// Copy these two import lines from zonesRoutes.js if the paths differ.
const { requireAuth } = require('../middleware/auth');
const controller = require('../controllers/resetController');

// No withRls here: the controller uses the pool directly (see resetController.js).
// It checks the admin role itself, and it refuses to run unless ALLOW_DATA_RESET=true.
const router = express.Router();

router.get('/', requireAuth, controller.status);
router.post('/', requireAuth, controller.run);

module.exports = router;
