const express = require('express');
const { getMatch } = require('../controllers/matchController');

const router = express.Router();

router.get('/:poNumber', getMatch);

module.exports = router;
