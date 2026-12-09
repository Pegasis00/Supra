'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import Shell from '@/components/Shell';
import { sb } from '@/lib/supabase';
import { inr } from '@/lib/money';
import { loadPages } from '@/lib/load-pages';
import { groupPayments, paise, paymentPaise } from '@/lib/ledger';

type SupplierBill = { id: string; supplier_id: string; grand_total: number };
type Supplier = {
  id: string;
  name: string;
  bills: number;
  total: number;
  paid: number;
};
export default function SupplierLedger() {
  const [rows, setRows] = useState<Supplier[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const db = sb();
        const [parties, bills, payments] = await Promise.all([
          loadPages<{ id: string; name: string }>((from, to) =>
            db
              .from('parties')
              .select('id,name')
              .in('kind', ['supplier', 'both'])
              .order('name')
              .order('id')
              .range(from, to)
          ),
          loadPages<SupplierBill>((from, to) =>
            db
              .from('purchase_bills')
              .select('id,supplier_id,grand_total')
              .eq('status', 'confirmed')
              .order('id')
              .range(from, to)
          ),
          loadPages<{ purchase_bill_id: string; amount: number }>((from, to) =>
            db
              .from('purchase_bill_payments')
              .select('id,purchase_bill_id,amount')
              .order('id')
              .range(from, to)
          ),
        ]);
        if (!active) return;
        const paymentsByBill = groupPayments(
          payments,
          (payment) => payment.purchase_bill_id
        );
        const map = new Map<string, Supplier>(
          parties.map((p) => [
            p.id,
            { id: p.id, name: p.name, bills: 0, total: 0, paid: 0 },
          ])
        );
        for (const bill of bills) {
          const row = map.get(bill.supplier_id);
          if (!row) continue;
          row.bills += 1;
          row.total += paise(bill.grand_total);
          row.paid += paymentPaise(paymentsByBill.get(bill.id) ?? []);
        }
        setRows(
          [...map.values()]
            .filter((row) => row.bills > 0)
            .map((row) => ({
              ...row,
              total: row.total / 100,
              paid: row.paid / 100,
            }))
        );
        setLoaded(true);
      } catch (caught) {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : 'Could not load supplier ledger.'
          );
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);
  return (
    <Shell title="Supplier ledger" back="/">
      <div className="section-intro">
        <div>
          <p className="eyebrow">PAYABLES</p>
          <h2>Suppliers and payments</h2>
        </div>
        <span className="muted small">
          Open a supplier to manage bills and payments.
        </span>
      </div>
      <input
        placeholder="Search supplier..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="list" style={{ marginTop: 12 }}>
        {rows
          .filter((row) => row.name.toLowerCase().includes(query.toLowerCase()))
          .map((row) => (
            <Link
              href={`/supplier-ledger/${row.id}`}
              className="item"
              key={row.id}
            >
              <div className="between">
                <strong>{row.name}</strong>
                <strong>₹ {inr(row.total)}</strong>
              </div>
              <div className="between muted small">
                <span>
                  {row.bills} bills · Paid ₹ {inr(row.paid)}
                </span>
                <span>Due ₹ {inr(Math.max(0, row.total - row.paid))}</span>
              </div>
            </Link>
          ))}
      </div>
      {error && (
        <p className="bad" role="alert">
          Could not load supplier ledger: {error}
        </p>
      )}
      {loaded && !rows.length && (
        <p className="muted">No suppliers with purchase bills.</p>
      )}
    </Shell>
  );
}
