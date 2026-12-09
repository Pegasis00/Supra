import type { SupabaseClient } from '@supabase/supabase-js';
import type { Business, Customer } from './types';
import type {
  StatementBill,
  StatementInput,
  StatementPayment,
} from './statement';
import { groupPayments } from './ledger';
import { loadPages } from './load-pages';

export type StatementData = {
  kind: StatementInput['kind'];
  party: Customer;
  business: Business;
  input: Pick<StatementInput, 'bills' | 'openingBalance' | 'priorPayments'>;
};
type PaymentRecord = {
  id: string;
  amount: number | string;
  method: string;
  paid_on: string;
  note: string | null;
};
const payment = (row: PaymentRecord): StatementPayment => ({
  id: row.id,
  amount: row.amount,
  date: row.paid_on,
  method: row.method,
  note: row.note,
});

export async function loadStatementData(
  db: SupabaseClient,
  kind: StatementInput['kind'],
  id: string
): Promise<StatementData> {
  const customer = kind === 'customer';
  const [party, business, bills, payments, prior] = await Promise.all([
    db
      .from('parties')
      .select(
        'id,name,kind,gstin,address1,address2,phone,opening_receivable,opening_payable'
      )
      .eq('id', id)
      .single(),
    db.from('business').select('*').eq('id', 1).single(),
    customer
      ? loadPages<{
          id: string;
          invoice_no: number;
          invoice_date: string;
          total: number | string;
          status: string;
        }>((from, to) =>
          db
            .from('sales_invoices')
            .select('id,invoice_no,invoice_date,total,status')
            .eq('customer_id', id)
            .eq('status', 'final')
            .order('id')
            .range(from, to)
        ).then((rows) =>
          rows.map((row) => ({
            id: row.id,
            number: row.invoice_no,
            date: row.invoice_date,
            total: row.total,
            status: row.status,
          }))
        )
      : loadPages<{
          id: string;
          supplier_invoice_number: string | null;
          purchase_date: string;
          grand_total: number | string | null;
          status: string;
        }>((from, to) =>
          db
            .from('purchase_bills')
            .select(
              'id,supplier_invoice_number,purchase_date,grand_total,status'
            )
            .eq('supplier_id', id)
            .eq('status', 'confirmed')
            .order('id')
            .range(from, to)
        ).then((rows) =>
          rows.map((row) => {
            if (row.grand_total === null)
              throw new Error(
                `Purchase bill ${row.supplier_invoice_number ?? row.id} has no total.`
              );
            return {
              id: row.id,
              number: row.supplier_invoice_number ?? 'Unnumbered',
              date: row.purchase_date,
              total: row.grand_total,
              status: row.status,
            };
          })
        ),
    customer
      ? loadPages<PaymentRecord & { invoice_id: string }>((from, to) =>
          db
            .from('invoice_payments')
            .select(
              'id,invoice_id,amount,method,paid_on,note,bill:sales_invoices!inner(customer_id,status)'
            )
            .eq('bill.customer_id', id)
            .eq('bill.status', 'final')
            .order('id')
            .range(from, to)
        ).then((rows) =>
          rows.map((row) => ({ ...payment(row), billId: row.invoice_id }))
        )
      : loadPages<PaymentRecord & { purchase_bill_id: string }>((from, to) =>
          db
            .from('purchase_bill_payments')
            .select(
              'id,purchase_bill_id,amount,method,paid_on,note,bill:purchase_bills!inner(supplier_id,status)'
            )
            .eq('bill.supplier_id', id)
            .eq('bill.status', 'confirmed')
            .order('id')
            .range(from, to)
        ).then((rows) =>
          rows.map((row) => ({ ...payment(row), billId: row.purchase_bill_id }))
        ),
    loadPages<PaymentRecord>((from, to) =>
      db
        .from(`${kind}_prior_payments`)
        .select('id,amount,method,paid_on,note')
        .eq('party_id', id)
        .order('id')
        .range(from, to)
    ),
  ]);
  if (party.error) throw new Error(party.error.message);
  if (business.error) throw new Error(business.error.message);
  if (!party.data || !business.data)
    throw new Error('Party or business details are missing.');
  if (party.data.kind !== kind && party.data.kind !== 'both')
    throw new Error(`This party is not a ${kind}.`);
  const byBill = groupPayments(payments, (row) => row.billId);
  const normalized: StatementBill[] = bills.map((bill) => ({
    ...bill,
    payments: byBill.get(bill.id) ?? [],
  }));
  return {
    kind,
    party: party.data as Customer,
    business: business.data as Business,
    input: {
      bills: normalized,
      openingBalance:
        (customer
          ? party.data.opening_receivable
          : party.data.opening_payable) ?? 0,
      priorPayments: prior.map(payment),
    },
  };
}

export type UnlinkedBill = { id: string; name: string; number: string };
const normalizedName = (name: string) =>
  name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-IN');
export function sameNameUnlinkedBills(
  rows: UnlinkedBill[],
  name: string
): UnlinkedBill[] {
  return rows.filter(
    (row) => normalizedName(row.name) === normalizedName(name)
  );
}

export async function loadUnlinkedBills(
  db: SupabaseClient,
  kind: StatementInput['kind'],
  name: string
): Promise<UnlinkedBill[]> {
  // Filter names locally so literal %/_ characters and surrounding spaces cannot
  // turn a party name into a wildcard or hide a matching historical snapshot.
  const rows =
    kind === 'customer'
      ? await loadPages<{
          id: string;
          customer_name: string;
          invoice_no: number;
        }>((from, to) =>
          db
            .from('sales_invoices')
            .select('id,customer_name,invoice_no')
            .is('customer_id', null)
            .eq('status', 'final')
            .order('id')
            .range(from, to)
        ).then((rows) =>
          rows.map((row) => ({
            id: row.id,
            name: row.customer_name,
            number: String(row.invoice_no),
          }))
        )
      : await loadPages<{
          id: string;
          supplier_name: string;
          supplier_invoice_number: string | null;
        }>((from, to) =>
          db
            .from('purchase_bills')
            .select('id,supplier_name,supplier_invoice_number')
            .is('supplier_id', null)
            .eq('status', 'confirmed')
            .order('id')
            .range(from, to)
        ).then((rows) =>
          rows.map((row) => ({
            id: row.id,
            name: row.supplier_name,
            number: row.supplier_invoice_number ?? 'Unnumbered',
          }))
        );
  return sameNameUnlinkedBills(rows, name);
}
