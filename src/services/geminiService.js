const fs = require('fs');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';

/**
 * Prompts are intentionally strict: we ask Gemini to return ONLY JSON matching
 * a fixed schema, so downstream code can safely JSON.parse() the reply without
 * needing extra NLP-style cleanup.
 */
const PROMPTS = {
  po: `You are a document extraction engine. Extract structured data from this Purchase Order (PO) document.

Return ONLY a valid JSON object (no markdown fences, no commentary) with this exact shape:
{
  "poNumber": string,
  "poDate": string (ISO 8601 date, e.g. "2026-03-17"),
  "vendorName": string,
  "items": [
    {
      "itemCode": string,   // SKU / item code if present, else empty string
      "description": string,
      "quantity": number
    }
  ]
}

Rules:
- "quantity" must be the ordered quantity (Qty column), as a number.
- Include every line item found in the PO table.
- If itemCode is missing for a row, still include the row with itemCode: "".
- Dates must be normalized to YYYY-MM-DD.
- Do not invent values that are not present in the document.`,

  grn: `You are a document extraction engine. Extract structured data from this Goods Receipt Note (GRN) document.

Return ONLY a valid JSON object (no markdown fences, no commentary) with this exact shape:
{
  "grnNumber": string,
  "poNumber": string,
  "grnDate": string (ISO 8601 date, e.g. "2026-03-24"),
  "items": [
    {
      "itemCode": string,
      "description": string,
      "receivedQuantity": number
    }
  ]
}

Rules:
- "receivedQuantity" is the actual received quantity (e.g. "Recv Qty" column), NOT the expected quantity.
- Include every line item found in the GRN table.
- Dates must be normalized to YYYY-MM-DD.
- Do not invent values that are not present in the document.`,

  invoice: `You are a document extraction engine. Extract structured data from this Invoice document.

Return ONLY a valid JSON object (no markdown fences, no commentary) with this exact shape:
{
  "invoiceNumber": string,
  "poNumber": string,   // the referenced customer order / PO number on the invoice
  "invoiceDate": string (ISO 8601 date, e.g. "2026-03-24"),
  "items": [
    {
      "itemCode": string,
      "description": string,
      "quantity": number
    }
  ]
}

Rules:
- Include every line item found in the invoice table.
- Dates must be normalized to YYYY-MM-DD.
- Do not invent values that are not present in the document.`,
};

function mimeTypeFor(filePath) {
  const ext = filePath.toLowerCase().split('.').pop();
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function stripCodeFences(text) {
  return text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/, '')
    .replace(/```\s*$/, '')
    .trim();
}

/**
 * Sends the uploaded file to Gemini along with a schema-specific prompt and
 * returns the parsed JSON object.
 */
async function parseDocument(filePath, documentType) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set in environment');
  }

  const prompt = PROMPTS[documentType];
  if (!prompt) {
    throw new Error(`Unsupported documentType: ${documentType}`);
  }

  const fileBuffer = fs.readFileSync(filePath);
  const base64Data = fileBuffer.toString('base64');
  const mimeType = mimeTypeFor(filePath);

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;

  const body = {
    contents: [
      {
        parts: [
          { inline_data: { mime_type: mimeType, data: base64Data } },
          { text: prompt },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
    },
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!rawText) {
    throw new Error('Gemini returned no extractable text');
  }

  const cleaned = stripCodeFences(rawText);

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`Failed to parse Gemini JSON output: ${err.message}`);
  }

  return parsed;
}

module.exports = { parseDocument };
