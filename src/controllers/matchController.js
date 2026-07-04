const PurchaseOrder = require('../models/PurchaseOrder');
const GRN = require('../models/GRN');
const Invoice = require('../models/Invoice');
const { computeMatch } = require('../services/matchingService');

async function getMatch(req, res) {
  try {
    const { poNumber } = req.params;

    // Always recompute so the result reflects the current state of all
    // documents, even if they arrived out of order or were added after
    // the last cached computation.
    const matchResult = await computeMatch(poNumber);

    const [po, grns, invoices] = await Promise.all([
      PurchaseOrder.findOne({ poNumber }),
      GRN.find({ poNumber }),
      Invoice.find({ poNumber }),
    ]);

return res.json({
  poNumber,
  status: matchResult.status,
  reasons: matchResult.reasons,
  summary: matchResult.summary,
  itemResults: matchResult.itemResults,
  documents: {
    po: po || null,
    grns,
    invoices,
  },
});
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
}

module.exports = { getMatch };
