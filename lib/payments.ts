export type Amount = number | string;
export type SalesPaymentBill = { id: string; invoice_no: number; customer_name: string; total: Amount; status: string };
export type PurchasePaymentBill = { id: string; supplier_invoice_number: string | null; supplier_name: string; grand_total: Amount | null; status: string };
export type RecordedPayment = { id: string; amount: Amount; paid_on: string; method: string; note: string | null };
export type Receipt = RecordedPayment & { invoice_id: string };
export type SupplierPayment = RecordedPayment & { purchase_bill_id: string };
export type PaymentEntry = RecordedPayment & { direction: 'received' | 'paid'; party: string; billNumber: string; href: string };
const paise = (value: Amount | null) => Math.round(Number(value ?? 0) * 100);

export function paymentOverview(sales: SalesPaymentBill[], purchases: PurchasePaymentBill[], receipts: Receipt[], payments: SupplierPayment[]) {
  const activeSales = sales.filter(bill => bill.status === 'final');
  const activePurchases = purchases.filter(bill => bill.status === 'confirmed');
  const salesById = new Map(activeSales.map(bill => [bill.id, bill]));
  const purchasesById = new Map(activePurchases.map(bill => [bill.id, bill]));
  const entries: PaymentEntry[] = [];
  const receivedByBill = new Map<string, number>();
  const paidByBill = new Map<string, number>();
  for (const payment of receipts) {
    const bill = salesById.get(payment.invoice_id);
    if (!bill) continue;
    receivedByBill.set(bill.id, (receivedByBill.get(bill.id) ?? 0) + paise(payment.amount));
    entries.push({ ...payment, direction: 'received', party: bill.customer_name, billNumber: String(bill.invoice_no), href: `/bills/${bill.id}` });
  }
  for (const payment of payments) {
    const bill = purchasesById.get(payment.purchase_bill_id);
    if (!bill) continue;
    paidByBill.set(bill.id, (paidByBill.get(bill.id) ?? 0) + paise(payment.amount));
    entries.push({ ...payment, direction: 'paid', party: bill.supplier_name, billNumber: bill.supplier_invoice_number || 'Unnumbered', href: `/purchase-bills/${bill.id}` });
  }
  const salesTotal = activeSales.reduce((sum, bill) => sum + paise(bill.total), 0);
  const purchasesTotal = activePurchases.reduce((sum, bill) => sum + paise(bill.grand_total), 0);
  const received = [...receivedByBill.values()].reduce((sum, value) => sum + value, 0);
  const paid = [...paidByBill.values()].reduce((sum, value) => sum + value, 0);
  const receivable = activeSales.reduce((sum, bill) => sum + Math.max(0, paise(bill.total) - (receivedByBill.get(bill.id) ?? 0)), 0);
  const payable = activePurchases.reduce((sum, bill) => sum + Math.max(0, paise(bill.grand_total) - (paidByBill.get(bill.id) ?? 0)), 0);
  return { entries: entries.sort((a, b) => b.paid_on.localeCompare(a.paid_on) || a.id.localeCompare(b.id)),
    sales: salesTotal / 100, purchases: purchasesTotal / 100, received: received / 100, paid: paid / 100,
    receivable: receivable / 100, payable: payable / 100, net: (received - paid) / 100 };
}

export function paymentMovement(entries: PaymentEntry[]) {
  const received = entries.filter(entry => entry.direction === 'received').reduce((sum, entry) => sum + paise(entry.amount), 0);
  const paid = entries.filter(entry => entry.direction === 'paid').reduce((sum, entry) => sum + paise(entry.amount), 0);
  return { received: received / 100, paid: paid / 100, net: (received - paid) / 100 };
}
