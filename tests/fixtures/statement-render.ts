import { buildStatement, type StatementInput } from '../../lib/statement';
import { buildStatementView } from '../../lib/statement-view';
import type { Business } from '../../lib/types';

export const statementBusiness: Business = {
  id: 1,
  name: 'Supra Marketing',
  address1: 'Appa Balwant Chowk, Pune',
  address2: 'Maharashtra 411002',
  gstin: '27ABCDE1234F1Z1',
  pan: 'ABCDE1234F',
  phone: '+91 98765 43210',
  bank_name: 'Bank of Maharashtra',
  bank_account: '60123456789',
  bank_ifsc: 'MAHB0000123',
  declaration: null,
  next_invoice_no: 5601,
};
export const statementParty = {
  name: 'Amar Book Centre',
  address1: '12 Book Market, Sadashiv Peth',
  address2: 'Pune, Maharashtra 411030',
  gstin: '27FGHIJ5678K1Z2',
  phone: '+91 91234 56789',
};
const bill = (
  index: number,
  kind: 'customer' | 'supplier' = 'customer',
  count = 2,
  settled = false
) => ({
  id: `statement-${index}`,
  number: `ST-${String(index).padStart(3, '0')}`,
  date: '2026-06-27',
  total: '12500.50',
  status: kind === 'customer' ? 'final' : 'confirmed',
  payments: Array.from({ length: count }, (_, payment) => ({
    id: `${index}-${payment}`,
    date: `2026-07-${String(payment + 1).padStart(2, '0')}`,
    amount: settled ? '12500.50' : payment === 0 ? '2500.25' : '1000.00',
    method:
      count > 2
        ? `Bank transfer (ref. ST${index}P${payment})`
        : payment === 0
          ? 'Bank transfer'
          : 'UPI',
  })),
});

export const statementRenderCases: { name: string; input: StatementInput }[] = [
  { name: 'one-bill', input: { kind: 'customer', bills: [bill(1)] } },
  {
    name: 'twelve-bills',
    input: {
      kind: 'customer',
      bills: Array.from({ length: 12 }, (_, index) =>
        bill(index + 1, 'customer', 4)
      ),
    },
  },
  {
    name: 'brought-forward',
    input: {
      kind: 'customer',
      openingBalance: '8500.75',
      priorPayments: [
        { id: 'prior', date: '2026-07-01', amount: 2000, method: 'UPI' },
      ],
      period: { mode: 'range', from: '2026-07-01', to: '2026-07-31' },
      bills: [bill(1)],
    },
  },
  {
    name: 'nil-balance',
    input: { kind: 'customer', bills: [bill(1, 'customer', 1, true)] },
  },
  {
    name: 'supplier',
    input: { kind: 'supplier', bills: [bill(1, 'supplier')] },
  },
];
export const renderCaseView = (item: (typeof statementRenderCases)[number]) =>
  buildStatementView(
    buildStatement(item.input),
    statementParty,
    statementBusiness,
    '2026-07-31'
  );
