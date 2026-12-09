'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Shell from '@/components/Shell';
import { sb } from '@/lib/supabase';
import { inr } from '@/lib/money';

import { loadPages } from '@/lib/load-pages';
import {
  customerLedgerTotals,
  groupPayments,
  priorBalanceTotals,
  type PriorPayment,
} from '@/lib/ledger';

type Payment = { amount: number };
type Bill = {
  id: string;
  customer_id: string | null;
  customer_name: string;
  total: number;
  status: string;
  payments: Payment[];
};
type CustomerTotal = {
  id: string;
  name: string;
  bills: number;
  total: number;
  received: number;
  due: number;
  opening_receivable: number;
};

export default function CustomerBills() {
  const [rows, setRows] = useState<CustomerTotal[]>([]);
  const [q, setQ] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const db = sb();
        const [parties, invoices, payments, prior] = await Promise.all([
          loadPages<{ id: string; name: string; opening_receivable: number }>(
            (from, to) =>
              db
                .from('parties')
                .select('id,name,opening_receivable')
                .in('kind', ['customer', 'both'])
                .order('name')
                .order('id')
                .range(from, to)
          ),
          loadPages<Omit<Bill, 'payments'>>((from, to) =>
            db
              .from('sales_invoices')
              .select('id,customer_id,customer_name,total,status')
              .order('id')
              .range(from, to)
          ),
          loadPages<Payment & { invoice_id: string }>((from, to) =>
            db
              .from('invoice_payments')
              .select('id,invoice_id,amount')
              .order('id')
              .range(from, to)
          ),
          loadPages<PriorPayment>((from, to) =>
            db
              .from('customer_prior_payments')
              .select('id,party_id,amount,method,paid_on,note')
              .order('id')
              .range(from, to)
          ),
        ]);
        if (!active) return;
        const priorByParty = groupPayments(
          prior,
          (payment) => payment.party_id
        );
        const paymentsByBill = groupPayments(
          payments,
          (payment) => payment.invoice_id
        );
        const billsByCustomer = groupPayments(
          invoices.filter((bill) => bill.customer_id),
          (bill) => bill.customer_id!
        );
        setRows(
          parties
            .map((party) => {
              const bills = billsByCustomer.get(party.id) ?? [];
              const totals = customerLedgerTotals(
                bills.map((bill) => ({
                  ...bill,
                  payments: paymentsByBill.get(bill.id) ?? [],
                })),
                party.opening_receivable,
                priorByParty.get(party.id) ?? []
              );
              return {
                id: party.id,
                name: bills[bills.length - 1]?.customer_name ?? party.name,
                bills: bills.length,
                total: totals.total,
                received: totals.received,
                due: totals.due,
                opening_receivable: priorBalanceTotals(
                  party.opening_receivable,
                  priorByParty.get(party.id) ?? []
                ).due,
              };
            })
            .sort((a, b) => a.name.localeCompare(b.name))
        );
        setLoaded(true);
      } catch (caught) {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : 'Could not load customer ledger.'
          );
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);
  const filtered = useMemo(
    () =>
      rows.filter((row) =>
        row.name.toLowerCase().includes(q.trim().toLowerCase())
      ),
    [rows, q]
  );
  return (
    <Shell title="Customer ledger" back="/">
      <div className="section-intro">
        <div>
          <p className="eyebrow">RECEIVABLES</p>
          <h2>Customers and payments</h2>
        </div>
        <span className="muted small">
          Open a customer to manage every bill and payment.
        </span>
      </div>
      <input
        placeholder="Search customer..."
        value={q}
        onChange={(event) => setQ(event.target.value)}
      />
      <div className="list" style={{ marginTop: 12 }}>
        {filtered.map((row) => (
          <Link
            href={`/customer-bills/${row.id}`}
            className="item"
            key={row.id}
          >
            <div className="between">
              <strong>{row.name}</strong>
              <strong>₹ {inr(row.total)}</strong>
            </div>
            <div className="between muted small">
              <span>
                {row.bills} bills
                {row.opening_receivable > 0
                  ? ` · Prior ₹ ${inr(row.opening_receivable)}`
                  : ''}
              </span>
              <span>
                Received ₹ {inr(row.received)} · Due ₹ {inr(row.due)}
              </span>
            </div>
          </Link>
        ))}
      </div>
      {error && (
        <p className="bad" role="alert">
          Could not load customer ledger: {error}
        </p>
      )}
      {loaded && filtered.length === 0 && (
        <p className="muted">No customers found.</p>
      )}
    </Shell>
  );
}
