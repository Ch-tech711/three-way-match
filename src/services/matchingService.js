const PurchaseOrder = require('../models/PurchaseOrder');
const GRN = require('../models/GRN');
const Invoice = require('../models/Invoice');
const MatchResult = require('../models/MatchResult');

/**
 * Item matching key strategy
 * --------------------------
 * Preferred key: itemCode (trimmed, case-insensitive), since it is the most
 * reliable identifier across PO/GRN/Invoice when present.
 *
 * Fallback key: normalized description (lowercased, trimmed, collapsed
 * whitespace) for rows where itemCode is missing/blank on that particular
 * document. This is common in real-world PDFs (e.g. PO rows that lose their
 * SKU column during layout parsing) but the description text is still enough
 * to line the item up with the same item on GRN/Invoice.
 *
 * See README.md for the full rationale.
 */
function itemKey(item) {
  const code = (item.itemCode || '').trim().toLowerCase();
  if (code) return `code:${code}`;
  const desc = (item.description || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `desc:${desc}`;
}

function sumQuantitiesByKey(docs, qtyField) {
  const totals = new Map(); // key -> { qty, description, itemCode }
  for (const doc of docs) {
    for (const item of doc.items || []) {
      const key = itemKey(item);
      const existing = totals.get(key) || {
        qty: 0,
        description: item.description || '',
        itemCode: item.itemCode || '',
      };
      existing.qty += Number(item[qtyField] || 0);
      totals.set(key, existing);
    }
  }
  return totals;
}

/**
 * Computes the three-way match result for a given poNumber based on the
 * PO (0 or 1), all GRNs, and all Invoices currently stored for it.
 */
async function computeMatch(poNumber) {
  const [po, grns, invoices, poDuplicates] = await Promise.all([
    PurchaseOrder.findOne({ poNumber }),
    GRN.find({ poNumber }),
    Invoice.find({ poNumber }),
    PurchaseOrder.countDocuments({ poNumber }),
  ]);

  const documents = {
    po: Boolean(po),
    grnCount: grns.length,
    invoiceCount: invoices.length,
  };

  const reasons = [];
  const itemResults = [];

  // duplicate_po should be structurally impossible since poNumber is unique
  // on the PurchaseOrder model, but we check defensively in case that
  // constraint is ever relaxed.
  if (poDuplicates > 1) {
    reasons.push('duplicate_po');
  }

  if (!po || (grns.length === 0 && invoices.length === 0)) {
    const result = {
      poNumber,
      status: 'insufficient_documents',
      reasons: !po ? ['po_not_found', ...reasons] : ['no_grn_or_invoice_found', ...reasons],
      itemResults: [],
      documents,
    };
    await persist(result);
    return result;
  }

  const poTotals = new Map(); // key -> { qty, description, itemCode }
  for (const item of po.items || []) {
    poTotals.set(itemKey(item), {
      qty: Number(item.quantity || 0),
      description: item.description || '',
      itemCode: item.itemCode || '',
    });
  }

  const grnTotals = sumQuantitiesByKey(grns, 'receivedQuantity');
  const invoiceTotals = sumQuantitiesByKey(invoices, 'quantity');

  // Union of all item keys seen across PO / GRN / Invoice
  const allKeys = new Set([...poTotals.keys(), ...grnTotals.keys(), ...invoiceTotals.keys()]);

  let allItemsFullyReceivedAndInvoiced = true;

  for (const key of allKeys) {
    const poEntry = poTotals.get(key);
    const grnEntry = grnTotals.get(key);
    const invoiceEntry = invoiceTotals.get(key);

    const poQty = poEntry ? poEntry.qty : 0;
    const grnQty = grnEntry ? grnEntry.qty : 0;
    const invoiceQty = invoiceEntry ? invoiceEntry.qty : 0;

    const itemReasons = [];

    if (!poEntry && (grnEntry || invoiceEntry)) {
      itemReasons.push('item_missing_in_po');
    }
    if (grnEntry && poEntry && grnQty > poQty) {
      itemReasons.push('grn_qty_exceeds_po_qty');
    }
    if (invoiceEntry && grnEntry && invoiceQty > grnQty) {
      itemReasons.push('invoice_qty_exceeds_grn_qty');
    }
    if (invoiceEntry && poEntry && invoiceQty > poQty) {
      itemReasons.push('invoice_qty_exceeds_po_qty');
    }
    // If invoice exists but no GRN at all has been recorded for this item,
    // there is nothing to validate it against on receipt - flag for visibility.
    if (invoiceEntry && !grnEntry) {
      itemReasons.push('invoice_qty_exceeds_grn_qty'); // 0 received so far
    }

    if (itemReasons.length > 0) {
      reasons.push(...itemReasons);
    }

    if (!(poQty > 0 && grnQty === poQty && invoiceQty === poQty)) {
      allItemsFullyReceivedAndInvoiced = false;
    }

    itemResults.push({
      itemCode: (poEntry || grnEntry || invoiceEntry)?.itemCode || '',
      description: (poEntry || grnEntry || invoiceEntry)?.description || '',
      poQty,
      grnQty,
      invoiceQty,
      reasons: itemReasons,
    });
  }

  // Document-level date rule
  const poDate = po.poDate;
  for (const inv of invoices) {
    if (poDate && inv.invoiceDate && inv.invoiceDate > poDate) {
      reasons.push('invoice_date_after_po_date');
      break;
    }
  }

  const uniqueReasons = [...new Set(reasons)];

  let status;
  if (uniqueReasons.length > 0) {
    status = 'mismatch';
  } else if (allItemsFullyReceivedAndInvoiced && grns.length > 0 && invoices.length > 0) {
    status = 'matched';
  } else {
    status = 'partially_matched';
  }

  const summary = {
    matchedItems: itemResults.filter((i) => i.reasons.length === 0 && i.poQty > 0 && i.grnQty === i.poQty && i.invoiceQty === i.poQty).length,
    partiallyMatchedItems: itemResults.filter((i) => i.reasons.length === 0 && !(i.poQty > 0 && i.grnQty === i.poQty && i.invoiceQty === i.poQty)).length,
    mismatchedItems: itemResults.filter((i) => i.reasons.length > 0).length,
    totalItems: itemResults.length,
  };

  const result = { poNumber, status, reasons: uniqueReasons, summary, itemResults, documents };
  await persist(result);
  return result;
}

async function persist(result) {
  await MatchResult.findOneAndUpdate(
    { poNumber: result.poNumber },
    { ...result, computedAt: new Date() },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

module.exports = { computeMatch, itemKey };
