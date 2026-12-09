import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStatement,
  type StatementBill,
  type StatementInput,
  type StatementPayment,
} from '../lib/statement';

const payment = (
  id: string,
  amount: number | string,
  date = '2026-12-05'
): StatementPayment => ({ id, date, method: 'UPI', amount });
const bill = (
  id: string,
  total: number | string,
  payments: StatementPayment[] = [],
  date = '2026-12-01',
  status = 'final'
): StatementBill => ({ id, number: id, date, total, status, payments });
const range = { mode: 'range', from: '2026-12-01', to: '2026-12-31' } as const;

test('split payments nest under their bill and every returned amount is in paise', () => {
  const result = buildStatement({
    kind: 'customer',
    bills: [bill('12', '100.30', [payment('b', '0.20'), payment('a', '0.10')])],
  });
  assert.equal(result.broughtForwardPaise, 0);
  assert.deepEqual(result.totals, { billedPaise: 10030, paymentsPaise: 30 });
  assert.equal(result.closingBalancePaise, 10000);
  assert.equal(result.rows[0].totalPaise, 10030);
  assert.deepEqual(
    result.rows[0].payments.map((p) => [p.id, p.amountPaise]),
    [
      ['a', 10],
      ['b', 20],
    ]
  );
});

test('late payments on earlier bills appear in the period without charging the bill twice', () => {
  const result = buildStatement({
    kind: 'customer',
    period: range,
    bills: [
      bill(
        'old',
        100,
        [
          payment('before', 20, '2026-11-30'),
          payment('late', 30, '2026-12-31'),
          payment('future', 50, '2027-01-01'),
        ],
        '2026-11-01'
      ),
      bill('current', 40, [payment('start', 10, '2026-12-01')]),
      bill('future-bill', 999, [], '2027-01-01'),
    ],
  });
  assert.equal(result.broughtForwardPaise, 8000);
  assert.deepEqual(result.totals, { billedPaise: 4000, paymentsPaise: 4000 });
  assert.equal(result.closingBalancePaise, 8000);
  const old = result.rows[0];
  assert.equal(old.billedPaise, 0);
  assert.equal(old.paidBeforePaise, 2000);
  assert.equal(old.closingBalancePaise, 5000);
  assert.deepEqual(
    old.payments.map((p) => p.id),
    ['late']
  );
});

test('customers exclude cancelled/draft bills and suppliers accept only confirmed bills', () => {
  const bills = ['final', 'cancelled', 'draft', 'confirmed'].map((status) =>
    bill(status, 100, [payment(status, 25)], '2026-12-01', status)
  );
  for (const kind of ['customer', 'supplier'] as const) {
    const result = buildStatement({ kind, bills });
    assert.equal(result.rows.length, 1);
    assert.equal(
      result.rows[0].id,
      kind === 'customer' ? 'final' : 'confirmed'
    );
    assert.equal(result.closingBalancePaise, 7500);
  }
});

test('prior balances and dated prior payments reconcile in all-time and range statements', () => {
  const input: StatementInput = {
    kind: 'customer',
    openingBalance: '10.30',
    bills: [],
    priorPayments: [
      payment('before', '0.10', '2026-11-30'),
      payment('during', '0.20'),
      payment('future', 1, '2027-01-01'),
    ],
  };
  const all = buildStatement(input);
  assert.equal(all.broughtForwardPaise, 1030);
  assert.equal(all.totals.paymentsPaise, 130);
  assert.equal(all.closingBalancePaise, 900);
  const ranged = buildStatement({ ...input, kind: 'supplier', period: range });
  assert.equal(ranged.broughtForwardPaise, 1020);
  assert.equal(ranged.totals.paymentsPaise, 20);
  assert.equal(ranged.closingBalancePaise, 1000);
  assert.equal(ranged.rows[0].type, 'prior');
  assert.equal(ranged.rows[0].totalPaise, 1030);
});

test('unpaid is evaluated at period end and hides settled rows without changing account totals', () => {
  const input: StatementInput = {
    kind: 'customer',
    period: range,
    bills: [
      bill('settled', 1, [payment('settled', 1)]),
      bill('late', 2, [payment('future', 2, '2027-01-01')]),
      bill('older-unpaid', 3, [], '2026-11-01'),
      bill('older-settled', 4, [payment('old', 4, '2026-11-02')], '2026-11-01'),
    ],
  };
  const all = buildStatement(input),
    unpaid = buildStatement({ ...input, filter: 'unpaid' });
  assert.deepEqual(
    unpaid.rows.map((row) => row.id),
    ['older-unpaid', 'late']
  );
  assert.deepEqual(unpaid.totals, all.totals);
  assert.equal(unpaid.broughtForwardPaise, 300);
  assert.equal(unpaid.closingBalancePaise, 500);
  assert.equal(
    all.rows.some((row) => row.id === 'older-settled'),
    false
  );
});

test('decimal amounts round individually half up, including binary float trouble cases', () => {
  const result = buildStatement({
    kind: 'customer',
    bills: [
      bill('round', '2.675', [payment('a', 1.005), payment('b', '0.105')]),
    ],
  });
  assert.equal(result.rows[0].totalPaise, 268);
  assert.deepEqual(
    result.rows[0].payments.map((p) => p.amountPaise),
    [101, 11]
  );
  assert.equal(result.closingBalancePaise, 156);
});

test('empty parties return zero balances and an empty statement in either mode', () => {
  for (const period of [{ mode: 'all-time' } as const, range]) {
    const result = buildStatement({ kind: 'supplier', bills: [], period });
    assert.deepEqual(result.rows, []);
    assert.equal(result.broughtForwardPaise, 0);
    assert.deepEqual(result.totals, { billedPaise: 0, paymentsPaise: 0 });
    assert.equal(result.closingBalancePaise, 0);
  }
});

test('does not mutate input and returns independent, deterministically ordered rows', () => {
  const input: StatementInput = {
    kind: 'customer',
    bills: [bill('20', 2), bill('3', 1)],
  };
  const original = JSON.stringify(input);
  const result = buildStatement(input);
  assert.deepEqual(
    result.rows.map((row) => row.number),
    ['3', '20']
  );
  result.rows[0].payments.push({
    id: 'new',
    date: '2026-12-01',
    method: 'Cash',
    amountPaise: 1,
  });
  assert.equal(JSON.stringify(input), original);
});

test('rejects invalid dates, reversed ranges, non-finite amounts, and unsafe totals', () => {
  assert.throws(
    () =>
      buildStatement({
        kind: 'customer',
        bills: [],
        period: { mode: 'range', from: '2026-12-02', to: '2026-12-01' },
      }),
    /start date/
  );
  assert.throws(
    () =>
      buildStatement({
        kind: 'customer',
        bills: [bill('bad', 1, [], '2026-02-30')],
      }),
    /Invalid statement date/
  );
  for (const amount of [NaN, Infinity, -1, 'no', '90071992547409.92']) {
    assert.throws(() =>
      buildStatement({ kind: 'customer', bills: [bill('bad', amount)] })
    );
  }
  assert.throws(
    () =>
      buildStatement({
        kind: 'customer',
        bills: [bill('a', '90071992547409.91'), bill('b', 1)],
      }),
    /safe integer/
  );
});

test('preserves credit balances instead of silently clamping them to zero', () => {
  const result = buildStatement({
    kind: 'customer',
    bills: [bill('credit', 1, [payment('paid', 2)])],
  });
  assert.equal(result.closingBalancePaise, -100);
  assert.equal(result.rows[0].closingBalancePaise, -100);
});
