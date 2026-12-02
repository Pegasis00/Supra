import assert from 'node:assert/strict';
import test from 'node:test';
import { businessDate, isISODate } from '../lib/dates';
import { normalizeExtraction, parseModelJson, validExtraction } from '../lib/purchase-extraction';
import { validatePurchaseLines } from '../lib/purchase-validation';
import { n } from '../lib/money';

test('business dates use India time across UTC midnight boundaries', () => {
  assert.equal(businessDate(new Date('2026-12-01T20:00:00Z')), '2026-12-02');
  assert.equal(isISODate('2026-02-30'), false);
  assert.equal(isISODate('2024-02-29'), true);
  assert.equal(isISODate('2026-02-29'), false);
});

test('normalises printed dates without accepting impossible calendar dates', () => {
  const invalid = normalizeExtraction({ date: '31/02/2026' }) as { purchase_date: string | null };
  const valid = normalizeExtraction({ date: '2/12/2026' }) as { purchase_date: string | null };
  assert.equal(invalid.purchase_date, null);
  assert.equal(valid.purchase_date, '2026-12-02');
});

test('converts explicit currency discounts to percent and preserves percentage fields', () => {
  const result = normalizeExtraction({ items: [
    { qty: 10, rate: 20, discount_amount: 10 },
    { qty: 10, rate: 20, discount_percent: '12%' },
  ] }) as { items: { discount: number }[] };
  assert.equal(result.items[0].discount, 5);
  assert.equal(result.items[1].discount, 12);
  assert.ok(validExtraction(result));
});

test('parses fenced JSON with quoted braces and rejects incomplete extraction', () => {
  assert.deepEqual(parseModelJson('Response: {"supplier_name":"A } B","items":[]} done'), { supplier_name: 'A } B', items: [] });
  assert.throws(() => parseModelJson('{"items":['));
  assert.equal(validExtraction({ items: [] }), false);
});

test('purchase review rejects missing rates, invalid GST and non-finite input', () => {
  const line = { description: 'Notebook', quantity: 1, unit_rate: 0, discount: 0, gst_rate: 0 };
  assert.equal(validatePurchaseLines([line]), null);
  assert.match(validatePurchaseLines([{ ...line, unit_rate: null }])!, /rate/);
  assert.match(validatePurchaseLines([{ ...line, gst_rate: 29 }])!, /GST/);
  assert.match(validatePurchaseLines([{ ...line, quantity: Infinity }])!, /quantity/);
  assert.match(validatePurchaseLines([{ ...line, discount: 101 }])!, /discount/);
  assert.equal(n('Infinity'), 0);
  assert.equal(n('12.50'), 12.5);
});
