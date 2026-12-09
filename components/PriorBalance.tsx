'use client';

import { useState } from 'react';
import { sb } from '@/lib/supabase';
import { businessDate, isISODate } from '@/lib/dates';
import { dmy, inr } from '@/lib/money';
import { paise, priorBalanceTotals, type PriorPayment } from '@/lib/ledger';

const METHODS = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'Other'];
const emptyDraft = () => ({
  amount: '',
  method: 'UPI',
  paid_on: businessDate(),
  note: '',
});

export default function PriorBalance({
  partyId,
  kind,
  opening,
  payments,
  onChanged,
}: {
  partyId: string;
  kind: 'customer' | 'supplier';
  opening: number;
  payments: PriorPayment[];
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [openingDraft, setOpeningDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const totals = priorBalanceTotals(opening, payments);
  const received = kind === 'customer';
  const selected = payments.find((payment) => payment.id === editing);
  const limit = totals.due + Number(selected?.amount ?? 0);

  async function savePayment(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const amount = Number(draft.amount);
    if (
      !Number.isFinite(amount) ||
      paise(amount) <= 0 ||
      !isISODate(draft.paid_on) ||
      !draft.method.trim()
    ) {
      setError('Enter a positive amount, payment method, and valid date.');
      return;
    }
    if (paise(amount) > paise(limit)) {
      setError('Payment exceeds the remaining prior balance.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { error: saveError } = await sb().rpc(
        `${editing === 'new' ? 'record' : 'update'}_${kind}_prior_payment`,
        {
          ...(editing === 'new'
            ? { p_party_id: partyId }
            : { p_payment_id: editing }),
          p_amount: amount,
          p_method: draft.method,
          p_paid_on: draft.paid_on,
          p_note: draft.note,
        }
      );
      if (saveError) throw new Error(saveError.message);
      setEditing(null);
      await onChanged();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Could not save payment.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function remove(payment: PriorPayment) {
    if (busy || !confirm('Delete this prior balance payment?')) return;
    setBusy(true);
    setError('');
    try {
      const { error: removeError } = await sb().rpc(
        `delete_${kind}_prior_payment`,
        { p_payment_id: payment.id }
      );
      if (removeError) throw new Error(removeError.message);
      if (editing === payment.id) setEditing(null);
      await onChanged();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Could not delete payment.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveOpening(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const value = Number(openingDraft);
    if (
      !openingDraft?.trim() ||
      !Number.isFinite(value) ||
      paise(value) < 0 ||
      paise(value) < paise(totals.paid)
    ) {
      setError('Prior balance must be at least the amount already paid.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { error: saveError } = await sb()
        .from('parties')
        .update({
          [received ? 'opening_receivable' : 'opening_payable']: value,
        })
        .eq('id', partyId);
      if (saveError) throw new Error(saveError.message);
      setOpeningDraft(null);
      await onChanged();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not save prior balance.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="card"
      style={{ marginTop: 14 }}
      aria-label="Prior balance payments"
    >
      <div className="between">
        <strong>Prior {received ? 'receivable' : 'payable'}</strong>
        <button
          className="alt small"
          disabled={busy}
          onClick={() => {
            setOpeningDraft(String(opening));
            setEditing(null);
            setError('');
          }}
        >
          Edit prior balance
        </button>
      </div>
      <div className="between" style={{ marginTop: 10 }}>
        <span>Original prior balance</span>
        <strong>₹ {inr(opening)}</strong>
      </div>
      <div className="between small" style={{ marginTop: 8 }}>
        <span>{received ? 'Received' : 'Paid'} against prior balance</span>
        <span>₹ {inr(totals.paid)}</span>
      </div>
      <div className="between" style={{ marginTop: 8 }}>
        <span>Prior outstanding</span>
        <strong>₹ {inr(totals.due)}</strong>
      </div>
      {openingDraft !== null && (
        <form onSubmit={saveOpening} style={{ marginTop: 10 }}>
          <label htmlFor="prior-opening">Balance carried forward</label>
          <input
            id="prior-opening"
            type="number"
            min={totals.paid}
            step="0.01"
            value={openingDraft}
            onChange={(event) => setOpeningDraft(event.target.value)}
            required
            disabled={busy}
          />
          <div className="row" style={{ marginTop: 7 }}>
            <button disabled={busy}>Save prior balance</button>
            <button
              type="button"
              className="alt"
              disabled={busy}
              onClick={() => setOpeningDraft(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <div style={{ marginTop: 10 }}>
        {payments.map((payment) => (
          <div className="payment-detail" key={payment.id}>
            <div>
              <strong>₹ {inr(Number(payment.amount))}</strong> ·{' '}
              {payment.method} · {dmy(payment.paid_on)}
              {payment.note && <p className="muted small">{payment.note}</p>}
            </div>
            <span className="row">
              <button
                className="alt small"
                disabled={busy}
                onClick={() => {
                  setEditing(payment.id);
                  setOpeningDraft(null);
                  setDraft({
                    amount: String(payment.amount),
                    method: payment.method,
                    paid_on: payment.paid_on,
                    note: payment.note ?? '',
                  });
                  setError('');
                }}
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
      </div>
      {totals.due > 0 && !editing && openingDraft === null && (
        <button
          className="alt small"
          style={{ marginTop: 8 }}
          disabled={busy}
          onClick={() => {
            setEditing('new');
            setDraft({ ...emptyDraft(), amount: totals.due.toFixed(2) });
            setError('');
          }}
        >
          Add prior balance payment
        </button>
      )}
      {editing && (
        <form onSubmit={savePayment} style={{ marginTop: 10 }}>
          <div className="row">
            <div>
              <label htmlFor="prior-amount">Amount</label>
              <input
                id="prior-amount"
                type="number"
                min="0.01"
                max={limit.toFixed(2)}
                step="0.01"
                required
                disabled={busy}
                value={draft.amount}
                onChange={(event) =>
                  setDraft({ ...draft, amount: event.target.value })
                }
              />
            </div>
            <div>
              <label htmlFor="prior-date">Date</label>
              <input
                id="prior-date"
                type="date"
                required
                disabled={busy}
                value={draft.paid_on}
                onChange={(event) =>
                  setDraft({ ...draft, paid_on: event.target.value })
                }
              />
            </div>
          </div>
          <label htmlFor="prior-method">Method</label>
          <input
            id="prior-method"
            list="prior-methods"
            required
            disabled={busy}
            value={draft.method}
            onChange={(event) =>
              setDraft({ ...draft, method: event.target.value })
            }
          />
          <datalist id="prior-methods">
            {METHODS.map((method) => (
              <option key={method} value={method} />
            ))}
          </datalist>
          <label htmlFor="prior-note">Note (optional)</label>
          <input
            id="prior-note"
            disabled={busy}
            value={draft.note}
            onChange={(event) =>
              setDraft({ ...draft, note: event.target.value })
            }
          />
          <div className="row" style={{ marginTop: 7 }}>
            <button disabled={busy}>
              {busy ? 'Saving...' : 'Save payment'}
            </button>
            <button
              type="button"
              className="alt"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="bad small" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
