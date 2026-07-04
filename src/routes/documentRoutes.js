const express = require('express');
const upload = require('../middleware/upload');
const { uploadDocument, getDocument } = require('../controllers/documentController');

const router = express.Router();

router.post('/upload', upload.single('file'), uploadDocument);
router.get('/:id', getDocument);

module.exports = router;
