type Amount = number | string | null;
export const paise = (value: Amount) => Math.round(Number(value ?? 0) * 100);
export const paymentPaise = (payments: { amount: Amount }[]) =>
  payments.reduce((sum, payment) => sum + paise(payment.amount), 0);

export type PriorPayment = {
  id: string;
  party_id: string;
  amount: number | string;
  method: string;
  paid_on: string;
  note: string | null;
};

export function priorBalanceTotals(
  opening: Amount,
  payments: { amount: Amount }[]
) {
  const total = paise(opening),
    paid = paymentPaise(payments);
  return {
    total: total / 100,
    paid: paid / 100,
    due: Math.max(0, total - paid) / 100,
  };
}

export function customerLedgerTotals(
  bills: { status: string; total: Amount; payments: { amount: Amount }[] }[],
  opening: Amount = 0,
  priorPayments: { amount: Amount }[] = []
) {
  let total = paise(opening),
    received = paymentPaise(priorPayments);
  for (const bill of bills) {
    if (bill.status !== 'final') continue;
    total += paise(bill.total);
    received += paymentPaise(bill.payments);
  }
  return {
    total: total / 100,
    received: received / 100,
    due: Math.max(0, total - received) / 100,
  };
}

export function groupPayments<T>(
  payments: T[],
  billId: (payment: T) => string
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const payment of payments) {
    const id = billId(payment);
    const rows = groups.get(id) ?? [];
    rows.push(payment);
    groups.set(id, rows);
  }
  return groups;
}
