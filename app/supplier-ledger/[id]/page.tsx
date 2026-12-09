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
import { groupPayments, paise, paymentPaise } from '@/lib/ledger';

type Payment = {
  id: string;
  amount: number;
  method: string;
  paid_on: string;
  note: string | null;
};
type Bill = {
  id: string;
  supplier_invoice_number: string;
  supplier_name: string;
  purchase_date: string;
  grand_total: number;
  status: string;
  payments: Payment[];
};
const METHODS = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'Other'];
const paid = (bill: Bill) => paymentPaise(bill.payments) / 100;

export default function SupplierDetail() {
  const { id } = useParams<{ id: string }>();
  const [name, setName] = useState('Supplier');
  const [priorPayments, setPriorPayments] = useState<PriorPayment[]>([]);
  const [openingPayable, setOpeningPayable] = useState(0);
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
        db.from('parties').select('*').eq('id', id).single(),
        loadPages<Omit<Bill, 'payments'>>((from, to) =>
          db
            .from('purchase_bills')
            .select(
              'id,supplier_invoice_number,supplier_name,purchase_date,grand_total,status'
            )
            .eq('supplier_id', id)
            .eq('status', 'confirmed')
            .order('supplier_invoice_number', { ascending: false })
            .order('purchase_date', { ascending: false })
            .order('id')
            .range(from, to)
        ),
        loadPages<Payment & { purchase_bill_id: string }>((from, to) =>
          db
            .from('purchase_bill_payments')
            .select(
              'id,purchase_bill_id,amount,method,paid_on,note,bill:purchase_bills!inner(supplier_id,status)'
            )
            .eq('bill.supplier_id', id)
            .eq('bill.status', 'confirmed')
            .order('id')
            .range(from, to)
        ),
        loadPriorPayments(db, 'supplier', id),
      ]);
      if (party.error) throw new Error(party.error.message);
      const paymentsByBill = groupPayments(
        payments,
        (payment) => payment.purchase_bill_id
      );
      const rows = invoices.map((bill) => ({
        ...bill,
        payments: paymentsByBill.get(bill.id) ?? [],
      }));
      setPriorAvailable(
        prior.available &&
          Object.prototype.hasOwnProperty.call(party.data, 'opening_payable')
      );
      setBills(rows);
      setPriorPayments(prior.rows);
      setName(party.data?.name ?? 'Supplier');
      setOpeningPayable(Number(party.data?.opening_payable ?? 0));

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

  function startNew(bill: Bill) {
    setExpanded(bill.id);
    setEditing(`new:${bill.id}`);
    setDraft({
      amount: Math.max(0, Number(bill.grand_total) - paid(bill)).toFixed(2),
      method: 'UPI',
      paid_on: businessDate(),
      note: '',
    });
    setError('');
  }
  function startEdit(payment: Payment, billId: string) {
    setExpanded(billId);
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
      ? await sb().rpc('record_purchase_bill_payment', {
          p_bill_id: bill.id,
          p_amount: amount,
          p_method: method,
          p_paid_on: draft.paid_on,
          p_note: draft.note,
        })
      : await sb().rpc('update_purchase_bill_payment', {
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
    setBusy(true);
    const { error: removeError } = await sb().rpc(
      'delete_purchase_bill_payment',
      { p_payment_id: payment.id }
    );
    setBusy(false);
    if (removeError) setError(removeError.message);
    else await load();
  }

  const total = useMemo(
    () =>
      (paise(openingPayable) +
        bills.reduce((sum, bill) => sum + paise(bill.grand_total ?? 0), 0)) /
      100,
    [bills, openingPayable]
  );
  const actuallyPaid = useMemo(
    () =>
      (paymentPaise(priorPayments) +
        bills.reduce((sum, bill) => sum + paymentPaise(bill.payments), 0)) /
      100,
    [bills, priorPayments]
  );
  return (
    <Shell title={name} back="/supplier-ledger">
      <div className="between">
        <div>
          <p className="eyebrow">SUPPLIER LEDGER</p>
          <h2>{name}</h2>
        </div>
        <div className="row">
          <span className="muted small">{bills.length} bills</span>
          <Link
            className="btn alt small"
            href={`/supplier-ledger/${id}/statement`}
          >
            Statement
          </Link>
        </div>
      </div>
      {partyLoaded && <UnlinkedBillsWarning kind="supplier" name={name} />}
      {partyLoaded &&
        (priorAvailable ? (
          <PriorBalance
            key={id}
            partyId={id}
            kind="supplier"
            opening={openingPayable}
            payments={priorPayments}
            onChanged={load}
          />
        ) : (
          <PriorSchemaNotice />
        ))}
      <div className="list" style={{ marginTop: 14 }}>
        {bills.map((bill) => {
          const got = paid(bill);
          const due = Math.max(0, Number(bill.grand_total) - got);
          const isExpanded = expanded === bill.id;
          return (
            <div className="bill-row" key={bill.id}>
              <Link className="bill-main" href={`/purchase-bills/${bill.id}`}>
                <div className="between">
                  <strong>
                    #{bill.supplier_invoice_number} · {bill.supplier_name}
                  </strong>
                  <strong>₹ {inr(Number(bill.grand_total))}</strong>
                </div>
                <div className="between small muted">
                  <span>{dmy(bill.purchase_date)}</span>
                  <span>Purchase bill</span>
                </div>
              </Link>
              <div className="bill-payment">
                <button
                  className="bill-payment-summary"
                  onClick={() => setExpanded(isExpanded ? null : bill.id)}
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
                    {due <= 0.01 ? `Paid ₹ ${inr(got)}` : `Due ₹ ${inr(due)}`}
                  </span>
                </button>
                {isExpanded && (
                  <div className="bill-payment-details">
                    {bill.payments.map((payment) => (
                      <div className="payment-detail" key={payment.id}>
                        <span>
                          ₹ {inr(Number(payment.amount))} · {payment.method} ·{' '}
                          {dmy(payment.paid_on)}
                        </span>
                        <span className="row">
                          <button
                            className="alt small"
                            onClick={() => startEdit(payment, bill.id)}
                          >
                            Edit
                          </button>
                          <button
                            className="danger small"
                            disabled={busy}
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
                                max={
                                  editing.startsWith('new:')
                                    ? due.toFixed(2)
                                    : undefined
                                }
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
          <strong>Total payable</strong>
          <strong>₹ {inr(total)}</strong>
        </div>
        <div className="between" style={{ marginTop: 8 }}>
          <span>Actually paid</span>
          <strong>₹ {inr(actuallyPaid)}</strong>
        </div>
        <div className="between" style={{ marginTop: 8 }}>
          <span>Outstanding due</span>
          <strong>₹ {inr(Math.max(0, total - actuallyPaid))}</strong>
        </div>
      </div>
      {error && <p className="bad small">{error}</p>}
    </Shell>
  );
}
