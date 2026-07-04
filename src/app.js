const express = require('express');
const cors = require('cors');

const documentRoutes = require('./routes/documentRoutes');
const matchRoutes = require('./routes/matchRoutes');

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => res.json({ ok: true }));

app.use('/documents', documentRoutes);
app.use('/match', matchRoutes);

// Fallback error handler (e.g. multer file-type errors)
app.use((err, req, res, next) => {
  console.error(err);
  res.status(400).json({ error: err.message });
});

module.exports = app;
