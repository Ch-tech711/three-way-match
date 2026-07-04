const mongoose = require('mongoose');

const invoiceItemSchema = new mongoose.Schema(
  {
    itemCode: { type: String, default: '' },
    description: { type: String, default: '' },
    quantity: { type: Number, required: true },
  },
  { _id: false }
);

const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, required: true },
    poNumber: { type: String, required: true, index: true },
    invoiceDate: { type: Date, required: true },
    items: { type: [invoiceItemSchema], default: [] },
    sourceFile: { type: String, default: '' },
    rawExtraction: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Invoice', invoiceSchema);
