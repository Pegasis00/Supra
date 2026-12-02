import { isISODate } from './dates';

const nullableString = (value: unknown) => value === null || typeof value === 'string';
const nullableNumber = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));

function asString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return text || null;
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[₹$,\s]/g, '').replace(/,/g, '');
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

function pick(source: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) if (source[key] !== undefined) return source[key];
  return null;
}

function normalizeDate(value: unknown): string | null {
  const text = asString(value);
  if (!text) return null;
  if (isISODate(text)) return text;
  const match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const date = match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : '';
  return isISODate(date) ? date : null;
}

export function normalizeExtraction(value: unknown): unknown {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const rawItems = pick(source, 'items', 'line_items', 'lines', 'products');
  const items = (Array.isArray(rawItems) ? rawItems : rawItems && typeof rawItems === 'object' ? [rawItems] : []).slice(0, 500);
  const result: Record<string, unknown> = {
    supplier_name: asString(pick(source, 'supplier_name', 'supplier', 'vendor_name', 'vendor')),
    supplier_mobile: asString(pick(source, 'supplier_mobile', 'supplier_phone', 'phone', 'mobile', 'vendor_phone')),
    supplier_gstin: asString(pick(source, 'supplier_gstin', 'gstin', 'vendor_gstin')),
    supplier_address: asString(pick(source, 'supplier_address', 'address', 'vendor_address')),
    supplier_invoice_number: asString(pick(source, 'supplier_invoice_number', 'invoice_number', 'bill_number', 'bill_no', 'invoice_no')),
    purchase_date: normalizeDate(pick(source, 'purchase_date', 'bill_date', 'invoice_date', 'date')),
    purchase_order_number: asString(pick(source, 'purchase_order_number', 'po_number', 'po_no')),
    challan_number: asString(pick(source, 'challan_number', 'challan_no')),
    subtotal: asNumber(pick(source, 'subtotal', 'sub_total', 'taxable_total')),
    tax_total: asNumber(pick(source, 'tax_total', 'tax', 'total_tax', 'gst_total')),
    round_off: asNumber(pick(source, 'round_off', 'rounding')),
    grand_total: asNumber(pick(source, 'grand_total', 'total', 'invoice_total', 'bill_total')),
    items: items.map(item => {
      const row = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {};
      return {
        description: asString(pick(row, 'description', 'product_name', 'item_name', 'name')),
        hsn: asString(pick(row, 'hsn', 'hsn_code')),
        quantity: asNumber(pick(row, 'quantity', 'qty')),
        unit: asString(pick(row, 'unit', 'uom')),
        unit_rate: asNumber(pick(row, 'unit_rate', 'rate', 'price')),
        discount: discountPercent(row),
        line_total: asNumber(pick(row, 'line_total', 'amount', 'total', 'taxable_amount')),
        gst_rate: asNumber(pick(row, 'gst_rate', 'gst', 'tax_rate')),
        cgst: asNumber(pick(row, 'cgst')),
        sgst: asNumber(pick(row, 'sgst')),
        igst: asNumber(pick(row, 'igst')),
      };
    }),
  };
  return result;
}

export function validExtraction(value: unknown): value is Record<string, unknown> & { items: unknown[] } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const bill = value as Record<string, unknown>;
  if (!nullableString(bill.supplier_name) || !nullableString(bill.supplier_invoice_number) || !nullableString(bill.purchase_date) || !Array.isArray(bill.items) || bill.items.length > 500) return false;
  if (bill.purchase_date !== null && !isISODate(bill.purchase_date as string)) return false;
  if (!['subtotal','tax_total','round_off','grand_total'].every(key => nullableNumber(bill[key]))) return false;
  return bill.items.every(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const line = item as Record<string, unknown>;
    return nullableString(line.description) && nullableString(line.hsn) && nullableString(line.unit) &&
      ['quantity','unit_rate','discount','line_total','gst_rate','cgst','sgst','igst'].every(key => nullableNumber(line[key]));
  });
}

export function parseModelJson(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); } catch { /* Some vision models wrap JSON in a sentence or code fence. */ }
  const start = cleaned.indexOf('{');
  if (start < 0) throw new Error(`Model returned no JSON object. Response: ${cleaned.slice(0, 220)}`);
  let depth = 0; let inString = false; let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const char = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) {
      try { return JSON.parse(cleaned.slice(start, i + 1)); }
      catch { throw new Error(`Model returned malformed JSON. Response: ${cleaned.slice(start, Math.min(i + 1, start + 220))}`); }
    }
  }
  throw new Error(`Model returned incomplete JSON. Response: ${cleaned.slice(start, start + 220)}`);
}


function discountPercent(row: Record<string, unknown>): number | null {
  const percent = pick(row, 'discount_percent', 'discount_percentage', 'discount', 'disc');
  if (percent !== null) return asNumber(typeof percent === 'string' ? percent.replace(/%$/, '') : percent);
  const amount = asNumber(row.discount_amount);
  if (amount === null) return 0;
  const quantity = asNumber(pick(row, 'quantity', 'qty'));
  const rate = asNumber(pick(row, 'unit_rate', 'rate', 'price'));
  const gross = (quantity ?? 0) * (rate ?? 0);
  return gross > 0 ? Math.round(amount / gross * 10000) / 100 : null;
}
