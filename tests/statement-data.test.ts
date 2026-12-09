import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadStatementData,
  loadUnlinkedBills,
  sameNameUnlinkedBills,
} from '../lib/statement-data';
import { buildStatement } from '../lib/statement';
import { isMissingPriorTable, loadPriorPayments } from '../lib/prior-schema';

type Row = Record<string, unknown>;
function mockDb(
  tables: Record<string, Row[]>,
  failTable = '',
  failure: { message: string; code?: string } = { message: 'Read failed' }
) {
  const queries: {
    table: string;
    columns: string;
    filters: [string, unknown][];
    range?: number[];
  }[] = [];
  const db = {
    from(table: string) {
      const query = {
        table,
        columns: '',
        filters: [] as [string, unknown][],
        range: undefined as number[] | undefined,
      };
      queries.push(query);
      const result = () => {
        if (table === failTable) return { data: null, error: failure };
        let rows = (tables[table] ?? []).filter((row) =>
          query.filters.every(
            ([key, value]) => key.includes('.') || row[key] === value
          )
        );
        if (query.range) rows = rows.slice(query.range[0], query.range[1] + 1);
        return { data: rows, error: null };
      };
      const builder = {
        select(columns: string) {
          query.columns = columns;
          return builder;
        },
        eq(key: string, value: unknown) {
          query.filters.push([key, value]);
          return builder;
        },
        is(key: string, value: unknown) {
          query.filters.push([key, value]);
          return builder;
        },
        order() {
          return builder;
        },
        range(from: number, to: number) {
          query.range = [from, to];
          return builder;
        },
        single() {
          const value = result();
          return Promise.resolve({ ...value, data: value.data?.[0] ?? null });
        },
        then(
          resolve: (value: ReturnType<typeof result>) => unknown,
          reject?: (error: unknown) => unknown
        ) {
          return Promise.resolve(result()).then(resolve, reject);
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  return { db, queries };
}

test('customer statement loader paginates independently and maps linked bill/prior payments', async () => {
  const bills = Array.from({ length: 1001 }, (_, i) => ({
    id: String(i),
    customer_id: 'party',
    invoice_no: i,
    invoice_date: '2026-12-01',
    total: '0.30',
    status: 'final',
  }));
  const receipts = bills.flatMap((bill) =>
    [0.1, 0.2].map((amount, index) => ({
      id: `${bill.id}-${index}`,
      invoice_id: bill.id,
      amount,
      method: 'Cash',
      paid_on: '2026-12-02',
      note: null,
    }))
  );
  const { db, queries } = mockDb({
    parties: [
      {
        id: 'party',
        kind: 'customer',
        name: 'Book Centre',
        opening_receivable: '1.30',
      },
    ],
    business: [{ id: 1, name: 'Supra' }],
    sales_invoices: [
      ...bills,
      { ...bills[0], id: 'cancelled', status: 'cancelled' },
    ],
    invoice_payments: receipts,
    customer_prior_payments: [
      {
        id: 'prior',
        party_id: 'party',
        amount: '0.20',
        method: 'UPI',
        paid_on: '2026-12-03',
        note: 'Prior receipt',
      },
    ],
  });
  const data = await loadStatementData(db, 'customer', 'party');
  const statement = buildStatement({ kind: 'customer', ...data.input });
  assert.equal(data.input.bills.length, 1001);
  assert.equal(statement.totals.billedPaise, 30030);
  assert.equal(statement.totals.paymentsPaise, 30050);
  assert.equal(statement.closingBalancePaise, 110);
  assert.equal(data.input.bills[1000].payments.length, 2);
  assert.ok(
    queries.some(
      (query) => query.table === 'invoice_payments' && query.range?.[0] === 2000
    )
  );
  assert.ok(
    queries
      .filter((query) => query.table === 'invoice_payments')
      .every((query) =>
        query.filters.some(
          ([key, value]) => key === 'bill.customer_id' && value === 'party'
        )
      )
  );
});

test('supplier loader uses confirmed purchases, prior payable, and correct payment foreign key', async () => {
  const tables = {
    parties: [
      { id: 'party', kind: 'both', name: 'Supplier', opening_payable: '10.30' },
    ],
    business: [{ id: 1 }],
    purchase_bills: [
      {
        id: 'purchase',
        supplier_id: 'party',
        supplier_invoice_number: 'SUP-12',
        purchase_date: '2026-12-01',
        grand_total: 20,
        status: 'confirmed',
      },
    ],
    purchase_bill_payments: [
      {
        id: 'paid',
        purchase_bill_id: 'purchase',
        amount: 5,
        method: 'UPI',
        paid_on: '2026-12-02',
      },
    ],
    supplier_prior_payments: [
      {
        id: 'prior',
        party_id: 'party',
        amount: '0.30',
        method: 'Cash',
        paid_on: '2026-12-03',
      },
    ],
  };
  const data = await loadStatementData(mockDb(tables).db, 'supplier', 'party');
  assert.equal(data.input.bills[0].number, 'SUP-12');
  assert.equal(
    buildStatement({ kind: 'supplier', ...data.input }).closingBalancePaise,
    2500
  );
  await assert.rejects(
    loadStatementData(
      mockDb(tables, 'purchase_bill_payments').db,
      'supplier',
      'party'
    ),
    /Read failed/
  );
});

test('same-name unlinked warnings normalize whitespace/case and treat wildcard characters literally', async () => {
  assert.deepEqual(
    sameNameUnlinkedBills(
      [
        { id: 'yes', name: '  A%_   Books  ', number: '1' },
        { id: 'no', name: 'ABC Books', number: '2' },
      ],
      'a%_ books'
    ).map((row) => row.id),
    ['yes']
  );
  const { db } = mockDb({
    sales_invoices: [
      {
        id: 'yes',
        customer_name: '  Book  Centre ',
        customer_id: null,
        invoice_no: 1,
        status: 'final',
      },
      {
        id: 'linked',
        customer_name: 'Book Centre',
        customer_id: 'party',
        invoice_no: 2,
        status: 'final',
      },
      {
        id: 'cancelled',
        customer_name: 'Book Centre',
        customer_id: null,
        invoice_no: 3,
        status: 'cancelled',
      },
    ],
  });
  assert.deepEqual(
    (await loadUnlinkedBills(db, 'customer', 'book centre')).map(
      (row) => row.id
    ),
    ['yes']
  );
});

test('missing prior-payment tables allow legacy ledger reads but mark statements unavailable', async () => {
  for (const kind of ['customer', 'supplier'] as const) {
    const table = kind + '_prior_payments';
    const error = {
      code: 'PGRST205',
      message:
        "Could not find the table 'public." + table + "' in the schema cache",
    };
    const { db } = mockDb(
      {
        parties: [{ id: 'party', kind, name: 'Party', opening_receivable: 10 }],
        business: [{ id: 1, name: 'Supra' }],
      },
      table,
      error
    );
    const prior = await loadPriorPayments(db, kind, 'party');
    assert.deepEqual(prior, { rows: [], available: false });
    const statementData = await loadStatementData(db, kind, 'party');
    assert.equal(statementData.priorAvailable, false);
    assert.deepEqual(statementData.input.priorPayments, []);
    assert.equal(
      statementData.input.openingBalance,
      kind === 'customer' ? 10 : 0
    );
  }
});

test('supplier schema is unavailable when opening_payable is absent, even with a payment table', async () => {
  const data = await loadStatementData(
    mockDb({
      parties: [{ id: 'party', kind: 'supplier', name: 'Supplier' }],
      business: [{ id: 1 }],
    }).db,
    'supplier',
    'party'
  );
  assert.equal(data.priorAvailable, false);
});

test('fallback is limited to the matching missing prior table and preserves other errors', async () => {
  assert.equal(
    isMissingPriorTable(
      {
        code: '42P01',
        message: 'relation public.customer_prior_payments does not exist',
      },
      'customer'
    ),
    true
  );
  assert.equal(
    isMissingPriorTable(
      {
        code: '42P01',
        message: 'relation public.invoice_payments does not exist',
      },
      'customer'
    ),
    false
  );
  assert.equal(
    isMissingPriorTable(
      { code: 'PGRST205', message: 'public.customer_prior_payments missing' },
      'supplier'
    ),
    false
  );
  for (const error of [
    { code: '42501', message: 'permission denied for customer_prior_payments' },
    { code: 'PGRST301', message: 'JWT expired' },
    { message: 'Network request failed' },
  ]) {
    await assert.rejects(
      loadPriorPayments(
        mockDb({}, 'customer_prior_payments', error).db,
        'customer'
      ),
      (caught) => {
        assert.equal((caught as Error).message, error.message);
        assert.equal(
          (caught as { code?: string }).code,
          'code' in error ? error.code : undefined
        );
        return true;
      }
    );
  }
});
