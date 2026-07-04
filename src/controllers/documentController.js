const PurchaseOrder = require('../models/PurchaseOrder');
const GRN = require('../models/GRN');
const Invoice = require('../models/Invoice');
const { parseDocument } = require('../services/geminiService');
const { computeMatch } = require('../services/matchingService');

const MODEL_BY_TYPE = { po: PurchaseOrder, grn: GRN, invoice: Invoice };

function toDate(value) {
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

async function uploadDocument(req, res) {
  try {
    const { documentType } = req.body;
    if (!['po', 'grn', 'invoice'].includes(documentType)) {
      return res.status(400).json({
        error: "documentType must be one of 'po', 'grn', 'invoice'",
      });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'file is required' });
    }

    const extracted = await parseDocument(req.file.path, documentType);

    let saved;

    if (documentType === 'po') {
      if (!extracted.poNumber) {
        return res.status(422).json({ error: 'Gemini extraction did not return a poNumber', extracted });
      }
      // Only 1 PO per poNumber is allowed -> upsert.
      saved = await PurchaseOrder.findOneAndUpdate(
        { poNumber: extracted.poNumber },
        {
          poNumber: extracted.poNumber,
          poDate: toDate(extracted.poDate),
          vendorName: extracted.vendorName || '',
          items: (extracted.items || []).map((i) => ({
            itemCode: i.itemCode || '',
            description: i.description || '',
            quantity: Number(i.quantity || 0),
          })),
          sourceFile: req.file.filename,
          rawExtraction: extracted,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } else if (documentType === 'grn') {
      if (!extracted.poNumber) {
        return res.status(422).json({ error: 'Gemini extraction did not return a poNumber', extracted });
      }
      saved = await GRN.create({
        grnNumber: extracted.grnNumber || '',
        poNumber: extracted.poNumber,
        grnDate: toDate(extracted.grnDate),
        items: (extracted.items || []).map((i) => ({
          itemCode: i.itemCode || '',
          description: i.description || '',
          receivedQuantity: Number(i.receivedQuantity || 0),
        })),
        sourceFile: req.file.filename,
        rawExtraction: extracted,
      });
    } else {
      if (!extracted.poNumber) {
        return res.status(422).json({ error: 'Gemini extraction did not return a poNumber', extracted });
      }
      saved = await Invoice.create({
        invoiceNumber: extracted.invoiceNumber || '',
        poNumber: extracted.poNumber,
        invoiceDate: toDate(extracted.invoiceDate),
        items: (extracted.items || []).map((i) => ({
          itemCode: i.itemCode || '',
          description: i.description || '',
          quantity: Number(i.quantity || 0),
        })),
        sourceFile: req.file.filename,
        rawExtraction: extracted,
      });
    }

    // Attempt/refresh matching now that a related document has arrived.
    // Works regardless of arrival order since computeMatch re-reads
    // whatever PO/GRN/Invoice docs currently exist for this poNumber.
    const matchResult = await computeMatch(saved.poNumber);

    return res.status(201).json({
      documentType,
      document: saved,
      matchResult,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
}

async function getDocument(req, res) {
  try {
    const { id } = req.params;
    const doc =
      (await PurchaseOrder.findById(id).catch(() => null)) ||
      (await GRN.findById(id).catch(() => null)) ||
      (await Invoice.findById(id).catch(() => null));

    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    return res.json(doc);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
}

module.exports = { uploadDocument, getDocument };
