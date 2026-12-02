'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Shell from '@/components/Shell';
import { sb } from '@/lib/supabase';
import { dmy, inr } from '@/lib/money';
import { paymentMovement, paymentOverview, type PaymentEntry, type SalesPaymentBill, type PurchasePaymentBill, type Receipt, type SupplierPayment } from '@/lib/payments';

const PAGE = 1000;
async function loadPages<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}
const money = (value: number) => `₹ ${inr(value)}`;
const monthLabel = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long' });
type Overview = ReturnType<typeof paymentOverview>;

function Movement({ entries }: { entries: PaymentEntry[] }) {
  const totals = paymentMovement(entries);
  return <span className="payment-group-totals"><span>In {money(totals.received)}</span><span>Out {money(totals.paid)}</span><strong>Net {money(totals.net)}</strong></span>;
}

export default function Payments() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState<'all' | 'received' | 'paid'>('all');
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true); setError(''); setOverview(null);
      try {
        const db = sb();
        const [sales, purchases, receipts, payments] = await Promise.all([
          loadPages<SalesPaymentBill>((from, to) => db.from('sales_invoices').select('id,invoice_no,customer_name,total,status').eq('status', 'final').order('id').range(from, to)),
          loadPages<PurchasePaymentBill>((from, to) => db.from('purchase_bills').select('id,supplier_invoice_number,supplier_name,grand_total,status').eq('status', 'confirmed').order('id').range(from, to)),
          loadPages<Receipt>((from, to) => db.from('invoice_payments').select('id,invoice_id,amount,paid_on,method,note').order('id').range(from, to)),
          loadPages<SupplierPayment>((from, to) => db.from('purchase_bill_payments').select('id,purchase_bill_id,amount,paid_on,method,note').order('id').range(from, to)),
        ]);
        if (!active) return;
        const result = paymentOverview(sales, purchases, receipts, payments);
        setOverview(result);
        const latest = result.entries[0]?.paid_on;
        setOpen(new Set(latest ? [latest.slice(0, 4), latest.slice(0, 7)] : []));
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : 'Could not load payments.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [attempt]);

  const years = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const entries = (overview?.entries ?? []).filter(entry =>
      (direction === 'all' || entry.direction === direction) &&
      (!needle || `${entry.party} ${entry.billNumber} ${entry.paid_on} ${dmy(entry.paid_on)} ${entry.method} ${entry.note ?? ''}`.toLowerCase().includes(needle)));
    const groups = new Map<string, Map<string, PaymentEntry[]>>();
    for (const entry of entries) {
      const year = entry.paid_on.slice(0, 4), month = entry.paid_on.slice(0, 7);
      if (!groups.has(year)) groups.set(year, new Map());
      const months = groups.get(year)!;
      if (!months.has(month)) months.set(month, []);
      months.get(month)!.push(entry);
    }
    return [...groups].sort(([a], [b]) => b.localeCompare(a)).map(([year, months]) => ({
      year, entries: [...months.values()].flat(),
      months: [...months].sort(([a], [b]) => b.localeCompare(a)).map(([month, rows]) => ({
        month, rows, dates: [...new Set(rows.map(row => row.paid_on))].sort().reverse(),
      })),
    }));
  }, [overview, query, direction]);
  const toggle = (key: string) => setOpen(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const isOpen = (key: string) => open.has(key);
  const expandHistory = () => setOpen(new Set((overview?.entries ?? []).flatMap(entry => [entry.paid_on.slice(0, 4), entry.paid_on.slice(0, 7)])));

  return <Shell title="Payments" back="/">
    <div className="section-intro"><p>Customer receipts and supplier payments, organised by payment date.</p><span>All time</span></div>
    {loading && <p className="muted" role="status">Loading payment history…</p>}
    {error && <div className="card"><p className="bad" role="alert">Could not load payments: {error}</p><button className="alt" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>}
    {overview && <>
      <section className="payments-summary" aria-label="All-time payment totals">
        <div><span>Total sales</span><strong>{money(overview.sales)}</strong><small>Final sales bills</small></div>
        <div><span>Total received</span><strong>{money(overview.received)}</strong><small>Customer payments</small></div>
        <div><span>Total purchase bills</span><strong>{money(overview.purchases)}</strong><small>Confirmed purchases</small></div>
        <div><span>Total paid</span><strong>{money(overview.paid)}</strong><small>Supplier payments</small></div>
      </section>
      <section className={`payments-net${overview.net < 0 ? ' payments-net-negative' : ''}`} aria-label="Net money received">
        <div><span>Net money received</span><strong>{money(overview.net)}</strong><p>Customer receipts minus supplier payments</p></div>
        <div className="payments-outstanding"><span>Customers still owe <b>{money(overview.receivable)}</b></span><span>Still to pay on purchases <b>{money(overview.payable)}</b></span></div>
      </section>
      <p className="muted small">All-time totals cover final sales and confirmed purchases. Net includes recorded bill payments only; opening balances and other expenses are excluded.</p>
      <section className="payments-history" aria-label="Payment history">
        <div className="section-heading"><h2>Payment history</h2><span className="muted small">Newest payment date first</span></div>
        <div className="payments-filters">
          <div className="segmented" role="group" aria-label="Payment direction">{(['all', 'received', 'paid'] as const).map(value => <button key={value} type="button" className={direction === value ? '' : 'alt'} aria-pressed={direction === value} onClick={() => { setDirection(value); expandHistory(); }}>{value === 'all' ? 'All' : value === 'received' ? 'Received' : 'Paid'}</button>)}</div>
          <input aria-label="Search payment history" placeholder="Search name, bill, payment date or method…" value={query} onChange={event => { setQuery(event.target.value); expandHistory(); }} />
        </div>
        <p className="muted small">History filters affect the groups below. The all-time totals above stay unchanged.</p>
        {years.map(year => <section key={year.year} className="payment-year">
          <button type="button" className="alt payment-group-toggle" aria-expanded={isOpen(year.year)} aria-controls={`payments-${year.year}`} onClick={() => toggle(year.year)}><span>{isOpen(year.year) ? '▾' : '▸'} {year.year} <small>· {year.entries.length} payments</small></span><Movement entries={year.entries} /></button>
          {isOpen(year.year) && <div id={`payments-${year.year}`} className="payment-months">{year.months.map(month => <section key={month.month}>
            <button type="button" className="alt payment-group-toggle payment-month-toggle" aria-expanded={isOpen(month.month)} aria-controls={`payments-${month.month}`} onClick={() => toggle(month.month)}><span>{isOpen(month.month) ? '▾' : '▸'} {monthLabel(month.month)}</span><Movement entries={month.rows} /></button>
            {isOpen(month.month) && <div id={`payments-${month.month}`}>{month.dates.map(date => <section key={date} className="payment-day">
              <h3>{dmy(date)}</h3>
              {month.rows.filter(row => row.paid_on === date).map(entry => <article className="payment-entry" key={`${entry.direction}-${entry.id}`}>
                <div className="payment-entry-party"><span className={`payment-direction ${entry.direction}`}>{entry.direction === 'received' ? 'Received' : 'Paid'}</span><strong>{entry.party}</strong><Link href={entry.href}>{entry.direction === 'received' ? 'Sales bill' : 'Purchase bill'} #{entry.billNumber} ↗</Link></div>
                <div className="payment-entry-detail"><strong>{money(Number(entry.amount))}</strong><span>{entry.method}</span>{entry.note && <p>{entry.note}</p>}</div>
              </article>)}
            </section>)}</div>}
          </section>)}</div>}
        </section>)}
        {!years.length && <div className="empty-state"><strong>{overview.entries.length ? 'No matching payments' : 'No payments recorded yet'}</strong><p>{overview.entries.length ? 'Try a different search or payment direction.' : 'Record customer receipts in Customer ledger and supplier payments in Supplier ledger.'}</p></div>}
      </section>
    </>}
  </Shell>;
}
