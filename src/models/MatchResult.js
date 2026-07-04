const mongoose = require('mongoose');

const matchResultSchema = new mongoose.Schema(
  {
    poNumber: { type: String, required: true, unique: true, index: true },
    status: {
      type: String,
      enum: ['matched', 'partially_matched', 'mismatch', 'insufficient_documents'],
      required: true,
    },
    reasons: { type: [String], default: [] },
    itemResults: { type: mongoose.Schema.Types.Mixed, default: [] },
    documents: {
      po: { type: Boolean, default: false },
      grnCount: { type: Number, default: 0 },
      invoiceCount: { type: Number, default: 0 },
    },
    computedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model('MatchResult', matchResultSchema);
