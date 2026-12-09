'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import Shell from '@/components/Shell';
import PriorSchemaNotice from '@/components/PriorSchemaNotice';
import { loadPriorPayments } from '@/lib/prior-schema';
import PriorBalance from '@/components/PriorBalance';
import UnlinkedBillsWarning from '@/components/UnlinkedBillsWarning';
import { type PriorPayment } from '@/lib/ledger';
import { sb } from '@/lib/supabase';
import { businessDate, isISODate } from '@/lib/dates';
import { dmy, inr } from '@/lib/money';

import { loadPages } from '@/lib/load-pages';
import {
  customerLedgerTotals,
  groupPayments,
  paymentPaise,
} from '@/lib/ledger';

type Payment = {
  id: string;
  amount: number;
  method: string;
  paid_on: string;
  note: string | null;
};
type Bill = {
  id: string;
  invoice_no: number;
  invoice_date: string;
  customer_name: string;
  total: number;
  status: string;
  source: string;
  payments: Payment[];
};
const METHODS = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'Other'];
const paid = (bill: Bill) => paymentPaise(bill.payments) / 100;

export default function CustomerBillDetail() {
  const { id } = useParams<{ id: string }>();
  const [name, setName] = useState('Customer');
  const [openingReceivable, setOpeningReceivable] = useState(0);
  const [priorPayments, setPriorPayments] = useState<PriorPayment[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    amount: '',
    method: 'UPI',
    paid_on: businessDate(),
    note: '',
  });
  const [error, setError] = useState('');
  const [priorAvailable, setPriorAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [partyLoaded, setPartyLoaded] = useState(false);
  async function load() {
    setPartyLoaded(false);
    try {
      const db = sb();
      const [party, invoices, payments, prior] = await Promise.all([
        db
          .from('parties')
          .select('name,opening_receivable')
          .eq('id', id)
          .single(),
        loadPages<Omit<Bill, 'payments'>>((from, to) =>
          db
            .from('sales_invoices')
            .select(
              'id,invoice_no,invoice_date,customer_name,total,status,source'
            )
            .eq('customer_id', id)
            .order('invoice_no', { ascending: false })
            .order('invoice_date', { ascending: false })
            .order('id')
            .range(from, to)
        ),
        loadPages<Payment & { invoice_id: string }>((from, to) =>
          db
            .from('invoice_payments')
            .select(
              'id,invoice_id,amount,method,paid_on,note,bill:sales_invoices!inner(customer_id)'
            )
            .eq('bill.customer_id', id)
            .order('id')
            .range(from, to)
        ),
        loadPriorPayments(db, 'customer', id),
      ]);
      if (party.error) throw new Error(party.error.message);
      const paymentsByBill = groupPayments(
        payments,
        (payment) => payment.invoice_id
      );
      const rows = invoices.map((bill) => ({
        ...bill,
        payments: paymentsByBill.get(bill.id) ?? [],
      }));
      setPriorAvailable(prior.available);
      setBills(rows);
      setPriorPayments(prior.rows);
      setName(party.data?.name ?? rows[0]?.customer_name ?? 'Customer');
      setOpeningReceivable(Number(party.data?.opening_receivable ?? 0));
      setError('');
      setPartyLoaded(true);
    } catch (caught) {
      setBills([]);
      setError(
        caught instanceof Error ? caught.message : 'Could not load ledger.'
      );
    }
  }
  useEffect(() => {
    void load();
  }, [id]);
  const {
    total,
    received: actual,
    due: outstanding,
  } = useMemo(
    () => customerLedgerTotals(bills, openingReceivable, priorPayments),
    [bills, openingReceivable, priorPayments]
  );
  function startNew(bill: Bill) {
    setEditing(`new:${bill.id}`);
    setDraft({
      amount: Math.max(0, Number(bill.total) - paid(bill)).toFixed(2),
      method: 'UPI',
      paid_on: businessDate(),
      note: '',
    });
    setError('');
  }
  function startEdit(payment: Payment) {
    setEditing(payment.id);
    setDraft({
      amount: String(payment.amount),
      method: METHODS.includes(payment.method) ? payment.method : 'Other',
      paid_on: payment.paid_on,
      note: payment.note ?? '',
    });
    setError('');
  }
  async function save(bill: Bill) {
    const method =
      draft.method === 'Other' ? draft.note.trim() || 'Other' : draft.method;
    const amount = Number(draft.amount);
    if (
      busy ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !method ||
      !isISODate(draft.paid_on)
    )
      return setError('Enter a valid amount and payment method.');
    setBusy(true);
    setError('');
    const isNew = editing?.startsWith('new:');
    const result = isNew
      ? await sb().rpc('record_invoice_payment', {
          p_invoice_id: bill.id,
          p_amount: amount,
          p_method: method,
          p_paid_on: draft.paid_on,
          p_note: draft.note,
        })
      : await sb().rpc('update_invoice_payment', {
          p_payment_id: editing,
          p_amount: amount,
          p_method: method,
          p_paid_on: draft.paid_on,
          p_note: draft.note,
        });
    setBusy(false);
    if (result.error) return setError(result.error.message);
    setEditing(null);
    await load();
  }
  async function remove(payment: Payment) {
    if (!confirm('Delete this payment record?')) return;
    const { error: removeError } = await sb().rpc('delete_invoice_payment', {
      p_payment_id: payment.id,
    });
    if (removeError) setError(removeError.message);
    else await load();
  }
  return (
    <Shell title={name} back="/customer-bills">
      <div className="between">
        <div>
          <p className="eyebrow">CUSTOMER LEDGER</p>
          <h2>{name}</h2>
        </div>
        <div className="row">
          <span className="muted small">{bills.length} bills</span>
          <Link
            className="btn alt small"
            href={`/customer-bills/${id}/statement`}
          >
            Statement
          </Link>
        </div>
      </div>
      {partyLoaded && <UnlinkedBillsWarning kind="customer" name={name} />}
      {partyLoaded &&
        (priorAvailable ? (
          <PriorBalance
            key={id}
            partyId={id}
            kind="customer"
            opening={openingReceivable}
            payments={priorPayments}
            onChanged={load}
          />
        ) : (
          <PriorSchemaNotice />
        ))}
      <div className="list" style={{ marginTop: 14 }}>
        {bills.map((bill) => {
          const got = paid(bill);
          const due = Math.max(0, Number(bill.total) - got);
          return (
            <div className="bill-row" key={bill.id}>
              <Link className="bill-main" href={`/bills/${bill.id}`}>
                <div className="between">
                  <strong>
                    #{bill.invoice_no} · {bill.customer_name}
                  </strong>
                  <strong>₹ {inr(Number(bill.total))}</strong>
                </div>
                <div className="between small muted">
                  <span>{dmy(bill.invoice_date)}</span>
                  <span>
                    {bill.source === 'excel_import' ? 'Imported' : 'Created'}
                  </span>
                </div>
              </Link>
              <div className="bill-payment">
                <button
                  className="bill-payment-summary"
                  onClick={() =>
                    setExpanded(expanded === bill.id ? null : bill.id)
                  }
                >
                  <span
                    className={
                      due <= 0.01
                        ? 'payment-paid'
                        : got > 0
                          ? 'payment-partial'
                          : 'payment-unpaid'
                    }
                  >
                    {due <= 0.01 ? 'PAID' : got > 0 ? 'PARTLY PAID' : 'UNPAID'}
                  </span>
                  <span>
                    {due <= 0.01
                      ? `Received ₹ ${inr(got)}`
                      : `Due ₹ ${inr(due)}`}
                  </span>
                </button>
                {expanded === bill.id && (
                  <div className="bill-payment-details">
                    {bill.payments.map((payment) => (
                      <div className="payment-detail" key={payment.id}>
                        <span>
                          <strong>₹ {inr(Number(payment.amount))}</strong> ·{' '}
                          {payment.method} · {dmy(payment.paid_on)}
                        </span>
                        <span className="row">
                          <button
                            className="alt small"
                            onClick={() => startEdit(payment)}
                          >
                            Edit
                          </button>
                          <button
                            className="danger small"
                            onClick={() => void remove(payment)}
                          >
                            Delete
                          </button>
                        </span>
                      </div>
                    ))}
                    {due > 0.01 && !editing && (
                      <button
                        className="alt small"
                        style={{ marginTop: 8 }}
                        onClick={() => startNew(bill)}
                      >
                        Add payment
                      </button>
                    )}
                    {editing &&
                      (editing === `new:${bill.id}` ||
                        bill.payments.some(
                          (payment) => payment.id === editing
                        )) && (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            void save(bill);
                          }}
                          style={{ marginTop: 8 }}
                        >
                          <div className="row">
                            <div>
                              <label>Amount</label>
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={draft.amount}
                                onChange={(event) =>
                                  setDraft({
                                    ...draft,
                                    amount: event.target.value,
                                  })
                                }
                              />
                            </div>
                            <div>
                              <label>Date</label>
                              <input
                                type="date"
                                value={draft.paid_on}
                                onChange={(event) =>
                                  setDraft({
                                    ...draft,
                                    paid_on: event.target.value,
                                  })
                                }
                              />
                            </div>
                          </div>
                          <label>Method</label>
                          <select
                            value={draft.method}
                            onChange={(event) =>
                              setDraft({ ...draft, method: event.target.value })
                            }
                          >
                            {METHODS.map((option) => (
                              <option key={option}>{option}</option>
                            ))}
                          </select>
                          {draft.method === 'Other' && (
                            <input
                              placeholder="Payment method"
                              value={draft.note}
                              onChange={(event) =>
                                setDraft({ ...draft, note: event.target.value })
                              }
                              style={{ marginTop: 6 }}
                            />
                          )}
                          {error && <p className="bad small">{error}</p>}
                          <div className="row" style={{ marginTop: 7 }}>
                            <button type="submit" disabled={busy}>
                              {busy ? 'Saving...' : 'Save payment'}
                            </button>
                            <button
                              type="button"
                              className="alt"
                              onClick={() => setEditing(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <div className="between">
          <strong>Total to be received</strong>
          <strong>₹ {inr(total)}</strong>
        </div>
        <div className="between" style={{ marginTop: 8 }}>
          <span>Actually received</span>
          <strong>₹ {inr(actual)}</strong>
        </div>
        <div className="between" style={{ marginTop: 8 }}>
          <span>Outstanding due</span>
          <strong>₹ {inr(outstanding)}</strong>
        </div>
      </div>
      {error && <p className="bad small">{error}</p>}
    </Shell>
  );
}
