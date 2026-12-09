import { isISODate } from './dates';

// Inputs are database amounts in rupees; every monetary output is integer paise.
export type StatementAmount = number | string;
export type StatementPayment = {
  id: string;
  date: string;
  method: string;
  amount: StatementAmount;
  note?: string | null;
};
export type StatementBill = {
  id: string;
  number: string | number;
  date: string;
  total: StatementAmount;
  status: string;
  payments: readonly StatementPayment[];
};
export type StatementPeriod =
  { mode: 'all-time' } | { mode: 'range'; from: string; to: string };
export type StatementInput = {
  kind: 'customer' | 'supplier';
  bills: readonly StatementBill[];
  openingBalance?: StatementAmount;
  priorPayments?: readonly StatementPayment[];
  period?: StatementPeriod;
  filter?: 'all' | 'unpaid';
};
export type StatementPaymentRow = Omit<StatementPayment, 'amount'> & {
  amountPaise: number;
};
export type StatementRow = {
  type: 'bill' | 'prior';
  id: string;
  number: string;
  date: string | null;
  broughtForward: boolean;
  totalPaise: number;
  billedPaise: number;
  paidBeforePaise: number;
  payments: StatementPaymentRow[];
  closingBalancePaise: number;
};
export type Statement = {
  kind: StatementInput['kind'];
  period: StatementPeriod;
  filter: 'all' | 'unpaid';
  rows: StatementRow[];
  openingBalancePaise: number;
  broughtForwardPaise: number;
  totals: { billedPaise: number; paymentsPaise: number };
  closingBalancePaise: number;
};

// Decimal rounding avoids binary floating-point errors such as 1.005 * 100.
function toPaise(value: StatementAmount): number {
  const raw = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(raw))
    throw new Error('Statement amounts must be finite, nonnegative decimals.');
  const [whole, fraction = ''] = raw.split('.');
  const result =
    BigInt(whole) * 100n +
    BigInt((fraction + '00').slice(0, 2)) +
    (Number(fraction[2] ?? 0) >= 5 ? 1n : 0n);
  if (result > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Statement amount exceeds safe integer paise.');
  return Number(result);
}

function add(a: number, b: number): number {
  const result = a + b;
  if (!Number.isSafeInteger(result))
    throw new Error('Statement totals exceed safe integer paise.');
  return result;
}

function checkDate(date: string) {
  if (!isISODate(date)) throw new Error(`Invalid statement date: ${date}`);
}

/**
 * As-of-end accounting: earlier bills and payments form brought-forward;
 * period bills and payments form movements. Older outstanding bills remain as
 * context with zero billed movement. Future payments never settle a past row.
 * The unpaid filter affects rows only; totals always describe the full account.
 * No mutation, clock, network, or database access.
 */
export function buildStatement(input: StatementInput): Statement {
  const period: StatementPeriod = input.period
    ? { ...input.period }
    : { mode: 'all-time' };
  const filter = input.filter ?? 'all';
  if (period.mode === 'range') {
    checkDate(period.from);
    checkDate(period.to);
    if (period.from > period.to)
      throw new Error('Statement start date must not follow end date.');
  }
  const before = (date: string) =>
    period.mode === 'range' && date < period.from;
  const after = (date: string) => period.mode === 'range' && date > period.to;
  const openingBalancePaise = toPaise(input.openingBalance ?? 0);
  let broughtForwardPaise = openingBalancePaise,
    billedPaise = 0,
    paymentsPaise = 0;
  const rows: StatementRow[] = [];

  function makeRow(
    type: 'bill' | 'prior',
    id: string,
    number: string,
    date: string | null,
    totalPaise: number,
    source: readonly StatementPayment[]
  ) {
    let paidBeforePaise = 0,
      paidPaise = 0;
    const payments: StatementPaymentRow[] = [];
    for (const payment of source) {
      checkDate(payment.date);
      const amountPaise = toPaise(payment.amount);
      if (after(payment.date)) continue;
      paidPaise = add(paidPaise, amountPaise);
      if (before(payment.date)) {
        paidBeforePaise = add(paidBeforePaise, amountPaise);
      } else {
        paymentsPaise = add(paymentsPaise, amountPaise);
        const { amount: _amount, ...details } = payment;
        payments.push({ ...details, amountPaise });
      }
    }
    const carried = type === 'prior' || (date !== null && before(date));
    if (type === 'bill' && carried)
      broughtForwardPaise = add(broughtForwardPaise, totalPaise);
    broughtForwardPaise = add(broughtForwardPaise, -paidBeforePaise);
    const movement = carried ? 0 : totalPaise;
    billedPaise = add(billedPaise, movement);
    // Omit old fully settled rows with no activity in the selected period.
    if (carried && totalPaise === paidBeforePaise && payments.length === 0)
      return;
    rows.push({
      type,
      id,
      number,
      date,
      broughtForward: carried,
      totalPaise,
      billedPaise: movement,
      paidBeforePaise,
      payments: payments.sort(
        (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
      ),
      closingBalancePaise: add(totalPaise, -paidPaise),
    });
  }

  makeRow(
    'prior',
    'prior',
    'Prior balance',
    null,
    openingBalancePaise,
    input.priorPayments ?? []
  );
  for (const bill of input.bills) {
    if (bill.status !== (input.kind === 'customer' ? 'final' : 'confirmed'))
      continue;
    checkDate(bill.date);
    if (after(bill.date)) continue;
    makeRow(
      'bill',
      bill.id,
      String(bill.number),
      bill.date,
      toPaise(bill.total),
      bill.payments
    );
  }
  rows.sort(
    (a, b) =>
      (a.date ?? '').localeCompare(b.date ?? '') ||
      a.number.localeCompare(b.number, 'en', { numeric: true }) ||
      a.id.localeCompare(b.id)
  );
  return {
    kind: input.kind,
    period,
    filter,
    rows:
      filter === 'unpaid'
        ? rows.filter((row) => row.closingBalancePaise > 0)
        : rows,
    openingBalancePaise,
    broughtForwardPaise,
    totals: { billedPaise, paymentsPaise },
    closingBalancePaise: add(
      add(broughtForwardPaise, billedPaise),
      -paymentsPaise
    ),
  };
}
