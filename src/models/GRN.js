const mongoose = require('mongoose');

const grnItemSchema = new mongoose.Schema(
  {
    itemCode: { type: String, default: '' },
    description: { type: String, default: '' },
    receivedQuantity: { type: Number, required: true },
  },
  { _id: false }
);

const grnSchema = new mongoose.Schema(
  {
    grnNumber: { type: String, required: true },
    poNumber: { type: String, required: true, index: true },
    grnDate: { type: Date, required: true },
    items: { type: [grnItemSchema], default: [] },
    sourceFile: { type: String, default: '' },
    rawExtraction: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

module.exports = mongoose.model('GRN', grnSchema);
