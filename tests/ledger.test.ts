import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPages } from '../lib/load-pages';
import { customerLedgerTotals, groupPayments } from '../lib/ledger';

test('loads beyond 1000 rows, including exact page boundaries and empty collections', async () => {
  for (const count of [0, 1, 1000, 1001, 2000, 2501]) {
    const source = Array.from({ length: count }, (_, id) => ({ id }));
    const ranges: number[][] = [];
    const rows = await loadPages((from, to) => {
      ranges.push([from, to]);
      return Promise.resolve({ data: source.slice(from, to + 1), error: null });
    });
    assert.deepEqual(rows, source);
    assert.equal(ranges.length, Math.floor(count / 1000) + 1);
    ranges.forEach(([from, to], index) =>
      assert.deepEqual([from, to], [index * 1000, index * 1000 + 999])
    );
  }
});

test('rejects a later failed page instead of returning partial ledger totals', async () => {
  await assert.rejects(
    loadPages<number>((from) =>
      Promise.resolve(
        from === 0
          ? { data: Array(1000).fill(1), error: null }
          : { data: null, error: { message: 'Page unavailable' } }
      )
    ),
    /Page unavailable/
  );
  assert.deepEqual(
    await loadPages(() => Promise.resolve({ data: null, error: null })),
    []
  );
});

test('customer receipts include only final bills, summing each payment in paise', () => {
  const bills = [
    {
      status: 'final',
      total: '1.10',
      payments: [{ amount: '0.10' }, { amount: 0.2 }],
    },
    { status: 'final', total: 0.2, payments: [{ amount: 0.1 }] },
    { status: 'cancelled', total: 100, payments: [{ amount: 90 }] },
    { status: 'draft', total: 100, payments: [{ amount: 50 }] },
  ];
  assert.deepEqual(customerLedgerTotals(bills, '0.10'), {
    total: 1.4,
    received: 0.4,
    due: 1,
  });
  assert.deepEqual(customerLedgerTotals([], '12.34'), {
    total: 12.34,
    received: 0,
    due: 12.34,
  });
  assert.equal(
    customerLedgerTotals([
      { status: 'final', total: 1, payments: [{ amount: 2 }] },
    ]).due,
    0
  );
});

test('independently paginated bills and payments preserve every receipt and exclude inactive bills', async () => {
  const bills = Array.from({ length: 1001 }, (_, id) => ({
    id: String(id),
    status: 'final',
    total: '0.30',
  }));
  const receipts = bills.flatMap((bill) => [
    { invoice_id: bill.id, amount: '0.10' },
    { invoice_id: bill.id, amount: '0.20' },
  ]);
  bills.push({ id: 'cancelled', status: 'cancelled', total: '50' });
  receipts.push(
    { invoice_id: 'cancelled', amount: '50' },
    { invoice_id: 'missing', amount: '90' }
  );
  const fetchAll = <T>(rows: T[]) =>
    loadPages<T>((from, to) =>
      Promise.resolve({ data: rows.slice(from, to + 1), error: null })
    );
  const [allBills, allReceipts] = await Promise.all([
    fetchAll(bills),
    fetchAll(receipts),
  ]);
  const byBill = groupPayments(allReceipts, (receipt) => receipt.invoice_id);
  assert.deepEqual(
    customerLedgerTotals(
      allBills.map((bill) => ({ ...bill, payments: byBill.get(bill.id) ?? [] }))
    ),
    { total: 300.3, received: 300.3, due: 0 }
  );
});
