const mongoose = require('mongoose');

const poItemSchema = new mongoose.Schema(
  {
    itemCode: { type: String, default: '' },
    description: { type: String, default: '' },
    quantity: { type: Number, required: true },
  },
  { _id: false }
);

const purchaseOrderSchema = new mongoose.Schema(
  {
    poNumber: { type: String, required: true, unique: true, index: true },
    poDate: { type: Date, required: true },
    vendorName: { type: String, default: '' },
    items: { type: [poItemSchema], default: [] },
    sourceFile: { type: String, default: '' },
    rawExtraction: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PurchaseOrder', purchaseOrderSchema);
