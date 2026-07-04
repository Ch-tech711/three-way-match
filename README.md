# Three-Way Match Engine

Backend service that ingests Purchase Order (PO), Goods Receipt Note (GRN), and Invoice
documents, extracts structured data from them using the Gemini API, stores the extracted
data in MongoDB, and performs a three-way match linked by `poNumber`.

## Stack

Node.js, Express, MongoDB (Mongoose), Gemini API (`gemini-2.0-flash`), Multer for file
uploads.

## Setup

```bash
npm install
cp .env.example .env   # then fill in MONGO_URI and GEMINI_API_KEY
npm start               # or: npm run dev (nodemon)
```

The server starts on `PORT` (default `4000`). MongoDB must be running and reachable at
`MONGO_URI`.

## API

### 1. `POST /documents/upload`
`multipart/form-data` with fields:
- `file`: the PDF/image of the document
- `documentType`: one of `po`, `grn`, `invoice`

Uploads the file, sends it to Gemini for extraction, stores the structured result in
MongoDB, and (re)computes the match state for that `poNumber`.

Response: `{ documentType, document, matchResult }`

### 2. `GET /documents/:id`
Returns the stored parsed document (PO, GRN, or Invoice — whichever matches the id).

### 3. `GET /match/:poNumber`
Recomputes and returns the current match state for a PO number:
`{ poNumber, status, reasons, itemResults, documents: { po, grns, invoices } }`

See `postman_collection.json` for ready-to-use requests, and `samples/` for example
parsed JSON and match-result output (based on the sample PO/GRN/Invoice documents used
to build this).

## Data Model

Three separate Mongoose collections, linked by `poNumber` (a plain string field, not a
Mongo relation, since documents can legitimately arrive before the PO they reference
exists yet):

- **PurchaseOrder** — `poNumber` is a **unique** index, enforcing "only 1 PO per
  poNumber." Uploading another PO with the same number **upserts** (updates) the
  existing record rather than creating a duplicate, since a PO is logically a single
  document that may be re-uploaded/corrected.
- **GRN** — `poNumber` is indexed but not unique; every upload creates a new document,
  since a PO can have multiple partial deliveries/GRNs.
- **Invoice** — same shape as GRN: indexed, non-unique `poNumber`, one new document per
  upload (a PO can be invoiced in multiple parts).
- **MatchResult** — a small cache table keyed by `poNumber` storing the last computed
  match state, so `GET /match/:poNumber` doesn't strictly need to recompute from scratch
  every time (though the current implementation recomputes on every GET anyway, to
  guarantee freshness — see Tradeoffs).

Each document also stores `sourceFile` (the saved upload filename) and `rawExtraction`
(the raw Gemini JSON output), so the original extraction is always auditable even if the
normalized fields are later reprocessed.

## Parsing Flow

1. File is uploaded via Multer and saved to `/uploads`.
2. `geminiService.parseDocument()` sends the file (as base64 inline data) to Gemini along
   with a **document-type-specific prompt** that fixes the exact JSON schema expected
   (poNumber/poDate/vendorName/items for PO, etc.) and instructs Gemini to return *only*
   JSON — no markdown fences or commentary — using `responseMimeType: application/json`.
3. The response is parsed with `JSON.parse` (with a fallback that strips accidental code
   fences, just in case).
4. Fields are normalized (dates to `Date`, quantities to `Number`) and saved via the
   matching Mongoose model.

## Matching Logic

### Item matching key
The primary key is **`itemCode`** (trimmed, lower-cased), since it's the most reliable
identifier across PO/GRN/Invoice when present. As a **fallback**, when `itemCode` is
missing/blank on a given row (which happens in practice — e.g. some PO line items lose
their SKU column during PDF extraction, as seen in the real sample PO used for this
assignment), the normalized `description` (lower-cased, trimmed, whitespace-collapsed)
is used instead. This two-tier key means an item is still matched correctly across
documents even if one source document is missing the code for that row.

### Per-item validation (for every item key seen across PO ∪ GRN ∪ Invoice)
- `grn_qty_exceeds_po_qty` — total received quantity (summed across all GRNs) > PO qty
- `invoice_qty_exceeds_grn_qty` — total invoiced quantity (summed across all invoices) >
  total received quantity (also flagged if an invoice exists for an item with **zero**
  GRN quantity recorded yet)
- `invoice_qty_exceeds_po_qty` — total invoiced quantity > PO qty
- `item_missing_in_po` — an item appears on a GRN/Invoice but not on the PO at all

### Document-level validation
- `invoice_date_after_po_date` — any invoice's date is after the PO's date
- `duplicate_po` — defensive check (the unique index on `PurchaseOrder.poNumber` already
  prevents this at the DB level, but the check exists for safety)

### Overall status
- **`insufficient_documents`** — no PO exists yet for the poNumber, or a PO exists but
  neither a GRN nor an Invoice has arrived yet
- **`mismatch`** — one or more of the reasons above were triggered
- **`matched`** — no violations, at least one GRN and one Invoice exist, and every PO
  item's GRN quantity and Invoice quantity both exactly equal the PO quantity
- **`partially_matched`** — no violations, but quantities aren't fully reconciled yet
  (e.g. a partial delivery has been received/invoiced so far, which is legitimate and
  not an error)

## Out-of-Order Upload Handling

Nothing in the system assumes a particular arrival order:
- PO, GRN, and Invoice are stored **independently** as soon as they're uploaded and
  parsed — there is no foreign-key/reference requirement enforced at write time.
- `poNumber` is a plain string on every model, not a Mongo `ObjectId` reference, so a
  GRN or Invoice can be saved even if no PO with that number exists yet.
- On every upload, `computeMatch(poNumber)` is triggered, which **re-queries** the PO,
  all GRNs, and all Invoices currently in the database for that `poNumber` — it doesn't
  rely on anything being present at write time. So if an Invoice arrives first, the
  match simply comes back `insufficient_documents` until the PO/GRN show up; once they
  do, the next write (or the next `GET /match/:poNumber` call) recomputes the same way,
  arriving at the correct result regardless of arrival order.
- `GET /match/:poNumber` also recomputes live rather than only reading the cached
  `MatchResult`, so the "latest match state" is always accurate even if, say, a
  document was deleted/edited directly in the DB.

## Assumptions

- One PO document can be uploaded (or re-uploaded/corrected) per `poNumber`; the latest
  upload for a given PO number replaces the previous one.
- GRNs and Invoices are always additive — every upload is a new receipt/invoice event,
  never an update to a previous one.
- Quantities are compared in whatever unit the source document uses (no unit conversion
  is performed); this mirrors the sample documents, where PO/GRN/Invoice quantities are
  already in the same unit (e.g. pieces or the packed unit like "g"/"kg" per the PO
  line, not a raw weight).
- Gemini is treated as a reliable-enough OCR/extraction layer for this assignment's
  scope; extraction failures surface as a `422` with the raw Gemini output attached, so
  they're visible for debugging rather than silently swallowed.

## Tradeoffs / What I'd Improve With More Time

- **Idempotency / duplicate uploads**: currently, re-uploading the same GRN/Invoice file
  twice creates two separate documents (correctly reflecting "multiple GRNs/Invoices are
  allowed"), but there's no dedupe against, e.g., the same `grnNumber` being uploaded
  twice by mistake. I'd add a uniqueness check on `(poNumber, grnNumber)` /
  `(poNumber, invoiceNumber)`.
- **Async processing**: Gemini calls happen synchronously inside the upload request. For
  a production system I'd move parsing to a background job/queue and let the client poll
  or use a webhook, so upload latency isn't tied to Gemini's response time.
- **Fuzzy description matching**: the description-fallback key currently requires an
  exact (normalized) string match. A production version would benefit from fuzzy
  matching (e.g. token-overlap or embedding similarity) to handle minor wording
  differences between PO/GRN/Invoice descriptions (which does happen in practice — see
  the sample invoice's descriptions vs. the PO's).
- **Validation layer**: I'd add stricter schema validation (e.g. Zod/Joi) on the Gemini
  output before saving, instead of relying on defensive `|| ''`/`Number(...||0)`
  fallbacks.
- **Auth**: no authentication/authorization is implemented, as it's out of scope for
  this assignment.
- **Testing**: given the 2–3 day scope, I validated the matching logic with a standalone
  script against the sample PO/GRN/Invoice data (see `samples/`) rather than writing a
  full Jest test suite; I'd add proper unit tests for `matchingService.js` next.
