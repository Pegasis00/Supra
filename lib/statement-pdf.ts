import type { CellInput, Table, UserOptions } from 'jspdf-autotable';
import type { jsPDF as PdfDocument } from 'jspdf';
import type { Business, Customer } from './types';
import type { Statement } from './statement';
import { dmy } from './money';

export type StatementParty = Pick<
  Customer,
  'name' | 'gstin' | 'address1' | 'address2'
>;
const L = 10,
  R = 200,
  W = 190;
const clean = (value: string | null | undefined) =>
  (value ?? '').replace(/\u20b9/g, 'Rs.');

function money(paise: number): string {
  const value = BigInt(paise),
    absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${(absolute / 100n).toLocaleString('en-IN')}.${String(absolute % 100n).padStart(2, '0')}`;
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

/** A4 account statement, with the invoice's Helvetica type and thin black rules. */
export async function buildStatementDoc(
  statement: Statement,
  party: StatementParty,
  biz: Business
) {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setProperties({
    title: `Statement of account - ${clean(party.name)}`,
    subject: 'Statement of account, not a tax invoice',
    author: clean(biz.name),
  });
  const period =
    statement.period.mode === 'all-time'
      ? 'All time'
      : `${dmy(statement.period.from)} to ${dmy(statement.period.to)} (inclusive)`;
  const received = statement.kind === 'customer';
  const headedPages = new Set<number>();
  const text = (
    value: string,
    x: number,
    y: number,
    size = 9,
    bold = false,
    align: 'left' | 'center' | 'right' = 'left'
  ) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(0);
    doc.text(clean(value), x, y, { align });
  };
  const lastY = () =>
    (doc as PdfDocument & { lastAutoTable: Table }).lastAutoTable.finalY ?? 20;
  const common: UserOptions = {
    margin: { left: L, right: 10, top: 26, bottom: 20 },
    tableWidth: W,
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      textColor: 0,
      lineColor: 0,
      lineWidth: 0.2,
      overflow: 'linebreak',
      cellPadding: 2,
      valign: 'top',
    },
    rowPageBreak: 'avoid',
    willDrawPage: () => {
      // Full business/party details appear first; a compact identity repeats later.
      const page = doc.getCurrentPageInfo().pageNumber;
      if (page > 1 && !headedPages.has(page)) {
        headedPages.add(page);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        const name = doc.splitTextToSize(
          `${clean(biz.name)} - Statement of account`,
          W
        ) as string[];
        text(name[0], L, 12, 9, true);
        const context = doc.splitTextToSize(
          `${clean(party.name)} | ${period}`,
          W
        ) as string[];
        text(context[0], L, 18, 8);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);
        doc.line(L, 21, R, 21);
      }
    },
  };

  text('STATEMENT OF ACCOUNT', 105, 15.5, 13, true, 'center');
  doc.setDrawColor(0);
  doc.setLineWidth(0.2);
  doc.line(L, 18, R, 18);
  autoTable(doc, {
    ...common,
    startY: 20,
    columnStyles: { 0: { cellWidth: 110 }, 1: { cellWidth: 80 } },
    body: [
      [
        {
          content: [
            clean(biz.name),
            clean(biz.address1),
            clean(biz.address2),
            `Mob: ${clean(biz.phone)}`,
            `GSTIN: ${clean(biz.gstin)}`,
            `PAN: ${clean(biz.pan)}`,
          ]
            .filter(Boolean)
            .join('\n'),
          styles: { fontStyle: 'bold', fontSize: 9 },
        },
        [
          'Company Bank Details',
          `Bank: ${clean(biz.bank_name)}`,
          `A/C No.: ${clean(biz.bank_account)}`,
          `IFSC: ${clean(biz.bank_ifsc)}`,
        ].join('\n'),
      ],
    ],
  });
  autoTable(doc, {
    ...common,
    startY: lastY(),
    columnStyles: { 0: { cellWidth: 110 }, 1: { cellWidth: 80 } },
    body: [
      [
        [
          `${received ? 'Customer' : 'Supplier'} account`,
          clean(party.name),
          clean(party.address1),
          clean(party.address2),
          `GSTIN: ${clean(party.gstin)}`,
        ]
          .filter(Boolean)
          .join('\n'),
        `Period: ${period}\nRows: ${statement.filter === 'unpaid' ? 'Unpaid only' : 'All'}\nCurrency: INR (Rs.)`,
      ],
    ],
  });
  autoTable(doc, {
    ...common,
    startY: lastY() + 3,
    body: [
      [
        { content: 'Brought forward', styles: { fontStyle: 'bold' } },
        {
          content: `Rs. ${money(statement.broughtForwardPaise)}`,
          styles: { fontStyle: 'bold', halign: 'right' },
        },
      ],
    ],
    columnStyles: { 0: { cellWidth: 140 }, 1: { cellWidth: 50 } },
  });

  const body: CellInput[][] = [];
  for (const row of statement.rows) {
    const reference =
      row.type === 'prior' ? 'Prior balance' : `Bill #${clean(row.number)}`;
    let description = reference;
    if (row.broughtForward)
      description += ` (brought forward)\nOriginal Rs. ${money(row.totalPaise)}; paid before Rs. ${money(row.paidBeforePaise)}`;
    let balance = row.totalPaise - row.paidBeforePaise;
    body.push([
      row.date ? dmy(row.date) : '-',
      { content: description, styles: { fontStyle: 'bold' } },
      money(row.billedPaise),
      '',
      money(balance),
    ]);
    for (const payment of row.payments) {
      balance -= payment.amountPaise;
      body.push([
        dmy(payment.date),
        {
          content: `Payment - ${reference}\n${clean(payment.method)}${payment.note ? ` | ${clean(payment.note)}` : ''}`,
          styles: {
            cellPadding: { top: 2, bottom: 2, left: 6, right: 2 },
            textColor: 65,
          },
        },
        '',
        money(payment.amountPaise),
        money(balance),
      ]);
    }
  }
  if (body.length === 0)
    body.push([
      {
        content:
          statement.filter === 'unpaid'
            ? 'No unpaid rows for this period.'
            : 'No transactions for this period.',
        colSpan: 5,
      },
    ]);
  autoTable(doc, {
    ...common,
    startY: lastY() + 3,
    showHead: 'everyPage',
    head: [
      [
        'Date',
        'Bill / payment',
        'Billed (Rs.)',
        `${received ? 'Received' : 'Paid'} (Rs.)`,
        'Bill due (Rs.)',
      ],
    ],
    headStyles: {
      fontStyle: 'bold',
      fillColor: [245, 245, 245],
      textColor: 0,
      lineColor: 0,
      lineWidth: 0.2,
      halign: 'center',
    },
    columnStyles: {
      0: { cellWidth: 23 },
      1: { cellWidth: 65 },
      2: { cellWidth: 34, halign: 'right' },
      3: { cellWidth: 34, halign: 'right' },
      4: { cellWidth: 34, halign: 'right' },
    },
    body,
  });
  autoTable(doc, {
    ...common,
    startY: lastY() + 3,
    pageBreak: 'avoid',
    columnStyles: {
      0: { cellWidth: 140 },
      1: { cellWidth: 50, halign: 'right' },
    },
    body: [
      ['Brought forward', `Rs. ${money(statement.broughtForwardPaise)}`],
      ['Bills in period', `Rs. ${money(statement.totals.billedPaise)}`],
      [
        `Payments ${received ? 'received' : 'paid'} in period`,
        `Rs. ${money(statement.totals.paymentsPaise)}`,
      ],
      [
        {
          content:
            statement.closingBalancePaise < 0
              ? 'Closing credit balance'
              : 'Closing outstanding',
          styles: { fontStyle: 'bold' },
        },
        {
          content: `Rs. ${money(statement.closingBalancePaise)}`,
          styles: { fontStyle: 'bold' },
        },
      ],
      [
        {
          content: `${statement.closingBalancePaise < 0 ? 'Credit balance' : 'Outstanding'} in words: ${statementAmountInWords(statement.closingBalancePaise)}`,
          colSpan: 2,
          styles: { fontStyle: 'bold' },
        },
      ],
      [
        {
          content: `${statement.filter === 'unpaid' ? 'Unpaid rows only; totals include all account activity in the period. ' : ''}Brought-forward rows are context; their original amounts are not billed again. Bill due is per bill, not a running account balance.`,
          colSpan: 2,
          styles: { fontSize: 8, textColor: 65 },
        },
      ],
    ],
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    const y = doc.internal.pageSize.getHeight() - 14;
    doc.setDrawColor(0);
    doc.setLineWidth(0.2);
    doc.line(L, y - 3, R, y - 3);
    text('Statement of account, not a tax invoice', L, y + 1, 8);
    text(`Page ${page} of ${pages}`, R, y + 1, 8, false, 'right');
  }
  return doc;
}

export async function buildStatementPdf(
  statement: Statement,
  party: StatementParty,
  biz: Business
): Promise<Blob> {
  return (await buildStatementDoc(statement, party, biz)).output('blob');
}
