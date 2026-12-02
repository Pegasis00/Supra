import assert from 'node:assert/strict';
import test from 'node:test';
import { paymentMovement, paymentOverview, type Receipt, type SupplierPayment } from '../lib/payments';

const sales = [
  { id: 'sale', invoice_no: 12, customer_name: 'Customer A', total: '100.30', status: 'final' },
  { id: 'cancelled', invoice_no: 13, customer_name: 'Cancelled customer', total: 1000, status: 'cancelled' },
];
const purchases = [
  { id: 'purchase', supplier_invoice_number: '12', supplier_name: 'Supplier A', grand_total: 80, status: 'confirmed' },
  { id: 'draft', supplier_invoice_number: '12', supplier_name: 'Draft supplier', grand_total: 900, status: 'draft' },
];
const receipt = (id: string, amount: number | string, invoice_id = 'sale'): Receipt => ({ id, invoice_id, amount, paid_on: '2026-12-02', method: 'UPI', note: null });
const paid: SupplierPayment = { id: 'out', purchase_bill_id: 'purchase', amount: 20, paid_on: '2026-11-30', method: 'Cash', note: 'Part payment' };

test('summarises split payments in paise and keeps receipts distinct from bill totals', () => {
  const result = paymentOverview(sales, purchases, [receipt('a', '0.10'), receipt('b', '0.20')], [paid]);
  assert.equal(result.sales, 100.30);
  assert.equal(result.received, 0.30);
  assert.equal(result.purchases, 80);
  assert.equal(result.paid, 20);
  assert.equal(result.receivable, 100);
  assert.equal(result.payable, 60);
  assert.equal(result.net, -19.70);
});

test('excludes inactive bills and orphaned payments, preserving bill-specific links', () => {
  const result = paymentOverview(sales, purchases, [receipt('ok', 10), receipt('cancel', 900, 'cancelled'), receipt('orphan', 30, 'missing')], [paid, { ...paid, id: 'draft-payment', purchase_bill_id: 'draft' }]);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].party, 'Customer A');
  assert.equal(result.entries[0].href, '/bills/sale');
  assert.equal(result.entries[1].href, '/purchase-bills/purchase');
  assert.equal(result.entries[0].billNumber, result.entries[1].billNumber);
});

test('orders by payment date and totals the visible movement independently', () => {
  const result = paymentOverview(sales, purchases, [{ ...receipt('old', 15), paid_on: '2025-01-01' }], [paid]);
  assert.equal(result.entries[0].paid_on, '2026-11-30');
  assert.deepEqual(paymentMovement(result.entries.filter(entry => entry.direction === 'received')), { received: 15, paid: 0, net: 15 });
  assert.equal(result.paid, 20);
});

test('handles empty history and caps outstanding balances per bill', () => {
  assert.equal(paymentOverview([], [], [], []).net, 0);
  const result = paymentOverview(sales, purchases, [receipt('overpaid', 110)], []);
  assert.equal(result.receivable, 0);
  assert.equal(result.payable, 80);
});
