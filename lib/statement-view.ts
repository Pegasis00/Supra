import type { Business, Customer } from './types';
import type { Statement } from './statement';
import { businessDate } from './dates';

export type StatementParty = Pick<
  Customer,
  'name' | 'gstin' | 'address1' | 'address2' | 'phone'
>;
export const STATEMENT_TABLE_WIDTHS = [35, 29, 32, 32, 32, 20] as const;

export const STATEMENT_WORDING = {
  customer: {
    title: 'STATEMENT OF ACCOUNT',
    party: 'Billed to',
    billed: 'Billed',
    received: 'Received',
    outstanding: 'Outstanding',
    payment: 'Received',
    billPath: 'bills',
  },
  supplier: {
    title: 'ACCOUNT STATEMENT',
    party: 'Supplier',
    billed: 'Purchased',
    received: 'Paid',
    outstanding: 'Payable',
    payment: 'Paid',
    billPath: 'purchase-bills',
  },
} as const;
const clean = (value: string | null | undefined) =>
  (value ?? '').trim().replace(/\u20b9/g, 'Rs.');
const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
export function statementDate(date: string): string {
  const [year, month, day] = date.split('-');
  return day + ' ' + months[Number(month) - 1] + ' ' + year;
}
export function statementMoney(paise: number, zero = 'Nil'): string {
  if (paise === 0) return zero;
  const value = BigInt(paise),
    absolute = value < 0n ? -value : value;
  return (
    (value < 0n ? '-' : '') +
    (absolute / 100n).toLocaleString('en-IN') +
    '.' +
    String(absolute % 100n).padStart(2, '0')
  );
}

const ONES = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];
function integerWords(value: number): string {
  if (value < 20) return ONES[value];
  if (value < 100)
    return (
      TENS[Math.floor(value / 10)] + (value % 10 ? ` ${ONES[value % 10]}` : '')
    );
  for (const [unit, name] of [
    [10000000, 'Crore'],
    [100000, 'Lakh'],
    [1000, 'Thousand'],
    [100, 'Hundred'],
  ] as const) {
    if (value >= unit)
      return `${integerWords(Math.floor(value / unit))} ${name}${value % unit ? ` ${integerWords(value % unit)}` : ''}`;
  }
  return '';
}

// Keep paise in the words; the invoice's words() intentionally rounds to rupees.
export function statementAmountInWords(paise: number): string {
  if (!Number.isSafeInteger(paise))
    throw new Error('Expected safe integer paise.');
  const value = BigInt(paise),
    absolute = value < 0n ? -value : value;
  const fraction = Number(absolute % 100n);
  return `${value < 0n ? 'Credit of ' : ''}Rupees ${integerWords(Number(absolute / 100n))}${fraction ? ` and Paise ${integerWords(fraction)}` : ''} Only`;
}

export function buildStatementView(
  statement: Statement,
  party: StatementParty,
  business: Business,
  asOn = businessDate()
) {
  const wording = STATEMENT_WORDING[statement.kind];
  const detail = (label: string, value: string | null | undefined) =>
    clean(value) ? label + clean(value) : '';
  const businessDetails = [
    clean(business.address1),
    clean(business.address2),
    detail('GSTIN: ', business.gstin),
    detail('PAN: ', business.pan),
    detail('Mobile: ', business.phone),
  ].filter(Boolean);
  const partyDetails = [
    clean(party.address1),
    clean(party.address2),
    detail('GSTIN: ', party.gstin),
    detail('Phone: ', party.phone),
  ].filter(Boolean);
  const bank = [
    clean(business.bank_name),
    detail('A/C ', business.bank_account),
    detail('IFSC ', business.bank_ifsc),
  ]
    .filter(Boolean)
    .join(', ');
  return {
    wording,
    businessName: clean(business.name),
    businessDetails,
    partyName: clean(party.name),
    partyDetails,
    asOn:
      'As on ' +
      statementDate(
        statement.period.mode === 'range' ? statement.period.to : asOn
      ),
    period:
      statement.period.mode === 'all-time'
        ? 'All time'
        : statementDate(statement.period.from) +
          ' - ' +
          statementDate(statement.period.to),
    scope:
      statement.filter === 'unpaid'
        ? 'Unpaid bills only; totals include all account activity.'
        : '',
    empty:
      statement.filter === 'unpaid'
        ? 'No unpaid bills for this period.'
        : 'No transactions for this period.',
    summary: [
      {
        label: wording.billed,
        amount: statementMoney(statement.totals.billedPaise),
        emphasis: false,
        note: '',
      },
      {
        label: wording.received,
        amount: statementMoney(statement.totals.paymentsPaise),
        emphasis: false,
        note: '',
      },
      {
        label:
          statement.closingBalancePaise < 0
            ? 'Credit balance'
            : wording.outstanding,
        amount: statementMoney(statement.closingBalancePaise),
        emphasis: true,
        note: statement.closingBalancePaise === 0 ? 'Account settled' : '',
      },
    ],
    columns: [
      'Bill no',
      'Bill date',
      'Amount (Rs.)',
      wording.received + ' (Rs.)',
      'Balance (Rs.)',
      'Status',
    ],
    rows: statement.rows.map((row) => {
      const paid = row.totalPaise - row.closingBalancePaise;
      const status =
        row.closingBalancePaise <= 0 ? 'Paid' : paid > 0 ? 'Part paid' : 'Due';
      return {
        key: row.type + ':' + row.id,
        reference:
          row.type === 'prior' ? 'Prior balance' : 'Bill #' + clean(row.number),
        href:
          row.type === 'bill' ? '/' + wording.billPath + '/' + row.id : null,
        date: row.date ? statementDate(row.date) : '',
        amount: statementMoney(row.totalPaise),
        received: statementMoney(paid, ''),
        balance: statementMoney(row.closingBalancePaise),
        status,
        tone:
          status === 'Paid'
            ? 'paid'
            : status === 'Part paid'
              ? 'partial'
              : 'due',
        context: row.broughtForward
          ? 'Brought forward' +
            (row.paidBeforePaise
              ? '; ' +
                wording.payment.toLowerCase() +
                ' before period ' +
                statementMoney(row.paidBeforePaise)
              : '')
          : '',
        payments: row.payments.map((payment) => ({
          id: payment.id,
          label:
            wording.payment +
            ' ' +
            statementDate(payment.date) +
            ' \u00b7 ' +
            clean(payment.method),
          amount: statementMoney(payment.amountPaise),
          note: clean(payment.note),
        })),
      };
    }),
    broughtForward: statement.broughtForwardPaise
      ? {
          label: 'Brought forward',
          amount: statementMoney(statement.broughtForwardPaise),
        }
      : null,
    totals: {
      label: 'Totals',
      amount: statementMoney(statement.totals.billedPaise),
      received: statementMoney(statement.totals.paymentsPaise),
      balance: statementMoney(statement.closingBalancePaise),
    },
    words:
      statement.closingBalancePaise > 0
        ? {
            label: 'Outstanding in words',
            text: statementAmountInWords(statement.closingBalancePaise),
          }
        : null,
    bank: bank ? 'Pay to: ' + bank : '',
    footer: 'Computer-generated statement',
    disclaimer: 'Statement of account, not a tax invoice',
    pageLabel: (page: number, pages: number) => 'Page ' + page + ' of ' + pages,
  };
}
export type StatementView = ReturnType<typeof buildStatementView>;
