import assert from 'node:assert/strict';
import test from 'node:test';
import { validateBillLines } from '../lib/bill-validation';

const item = { description: 'Notebook', qty: '2', rate: '12.50', gst: '18' };

test('allows fractional quantities and zero-rated items', () => {
  assert.equal(validateBillLines([{ ...item, qty: '0.5', rate: '0', gst: '0' }]), null);
});

test('rejects empty bills and incomplete rows instead of silently omitting them', () => {
  assert.ok(validateBillLines([]));
  assert.match(validateBillLines([item, { ...item, qty: '' }])!, /Item 2/);
});

test('rejects invalid numeric values before conversion', () => {
  for (const value of ['', ' ', 'abc', 'Infinity', '-1']) {
    assert.ok(validateBillLines([{ ...item, qty: value }]), `quantity: ${value}`);
    assert.ok(validateBillLines([{ ...item, rate: value }]), `rate: ${value}`);
    assert.ok(validateBillLines([{ ...item, gst: value }]), `GST: ${value}`);
  }
  assert.ok(validateBillLines([{ ...item, qty: '0' }]));
  assert.ok(validateBillLines([{ ...item, gst: '29' }]));
  assert.ok(validateBillLines([{ ...item, description: '  ' }]));
});
