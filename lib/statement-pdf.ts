import type { CellInput, Table, UserOptions } from 'jspdf-autotable';
import type { jsPDF as PdfDocument } from 'jspdf';
import type { Business } from './types';
import type { Statement } from './statement';
import {
  buildStatementView,
  STATEMENT_TABLE_WIDTHS,
  type StatementView,
  type StatementParty,
} from './statement-view';
export { statementAmountInWords } from './statement-view';
export type { StatementParty } from './statement-view';

const NAVY = '#1F3A5F',
  GREY = '#68717C',
  LINE = '#E5E8EC';
const LEFT = 15,
  RIGHT = 195,
  WIDTH = 180;
const COLS = STATEMENT_TABLE_WIDTHS;

export async function buildStatementViewDoc(view: StatementView) {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable, __createTable: measureTable } =
    await import('jspdf-autotable');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setProperties({
    title: view.wording.title + ' - ' + view.partyName,
    author: view.businessName,
    subject: view.disclaimer,
  });
  const text = (
    value: string,
    x: number,
    y: number,
    size = 8.5,
    bold = false,
    color = GREY,
    align: 'left' | 'right' = 'left'
  ) => {
    if (!value) return;
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(color);
    doc.text(value, x, y, { align });
  };
  const wrap = (
    value: string,
    width: number,
    size: number,
    bold = false
  ): string[] => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    return value ? (doc.splitTextToSize(value, width) as string[]) : [];
  };
  const block = (
    values: string[],
    x: number,
    y: number,
    width: number,
    size = 8.5,
    bold = false,
    color = GREY
  ) => {
    for (const value of values)
      for (const line of wrap(value, width, size, bold)) {
        text(line, x, y, size, bold, color);
        y += size * 0.43;
      }
    return y;
  };
  const compactLine = (
    value: string,
    y: number,
    initialSize: number,
    bold = false
  ) => {
    let size = initialSize;
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    while (doc.getTextWidth(value) > WIDTH && size > 6) {
      size -= 0.25;
      doc.setFontSize(size);
    }
    if (doc.getTextWidth(value) > WIDTH)
      throw new Error('Statement continuation heading is too long.');
    text(value, LEFT, y, size, bold, bold ? NAVY : GREY);
  };
  const nameEnd = block([view.businessName], LEFT, 21, 105, 19, true, NAVY);
  const businessEnd = block(view.businessDetails, LEFT, nameEnd + 3, 105);
  const rightTitle = block([view.wording.title], 128, 20, 67, 10, true, NAVY);
  const rightEnd = block(
    [view.asOn, view.period, view.scope].filter(Boolean),
    128,
    rightTitle + 5,
    67,
    8.2
  );
  const ruleY = Math.max(businessEnd, rightEnd) + 4;
  doc.setDrawColor(NAVY);
  doc.setLineWidth(0.45);
  doc.line(LEFT, ruleY, RIGHT, ruleY);
  const partyY = ruleY + 10;
  text(view.wording.party, LEFT, partyY, 8);
  const partyNameEnd = block(
    [view.partyName],
    LEFT,
    partyY + 6,
    69,
    11,
    true,
    NAVY
  );
  const partyEnd = block(view.partyDetails, LEFT, partyNameEnd + 2, 69);
  const cardX = 91,
    cardWidth = (RIGHT - cardX) / 3;
  view.summary.forEach((card, index) => {
    const x = cardX + index * cardWidth;
    text(card.label, x, partyY, 8);
    let size = card.emphasis ? 16 : 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(size);
    while (doc.getTextWidth(card.amount) > cardWidth - 4 && size > 6) {
      size -= 0.5;
      doc.setFontSize(size);
    }
    text(
      card.amount,
      x,
      partyY + 9,
      size,
      true,
      card.emphasis ? NAVY : '#303A45'
    );
    block([card.note].filter(Boolean), x, partyY + 15, cardWidth - 4, 7);
  });
  const startY = Math.max(partyEnd, partyY + 22) + 9;
  if (startY > 215)
    throw new Error(
      'Business or party details are too long for the statement header.'
    );

  // Each bill is a real grid table section. Measure the whole section before
  // drawing it so its payment rows stay with it and page headers repeat.
  const columnStyles = Object.fromEntries(
    COLS.map((width, index) => [
      index,
      {
        cellWidth: width,
        halign:
          index >= 2 && index <= 4 ? ('right' as const) : ('left' as const),
      },
    ])
  );
  const headedPages = new Set<number>();
  let tableY = startY,
    showHeader = true;
  const groups: CellInput[][][] = view.rows.map((row) => {
    const statusColor =
      row.tone === 'paid'
        ? '#278057'
        : row.tone === 'partial'
          ? '#9A6A17'
          : '#B34848';
    const rows: CellInput[][] = [
      [
        {
          content: row.reference,
          styles: { fontStyle: 'bold', textColor: NAVY },
        },
        row.date,
        row.amount,
        row.received,
        row.balance,
        {
          content: row.status,
          styles: { fontSize: 7.5, textColor: statusColor },
        },
      ],
    ];
    if (row.context)
      rows.push([
        {
          content: row.context,
          colSpan: 6,
          styles: {
            fontSize: 7,
            textColor: GREY,
            fillColor: '#F8FAFC',
            cellPadding: { top: 1, bottom: 1, left: 3, right: 2.5 },
          },
        },
      ]);
    for (const payment of row.payments) {
      const receiptStyles = {
        fontSize: 7.6,
        textColor: GREY,
        fillColor: '#F8FAFC',
        cellPadding: { top: 1.2, bottom: 1.2, left: 2.5, right: 2.5 },
      } as const;
      rows.push([
        {
          content: payment.label,
          colSpan: 3,
          styles: {
            ...receiptStyles,
            cellPadding: { ...receiptStyles.cellPadding, left: 6 },
          },
        },
        {
          content: payment.amount,
          styles: { ...receiptStyles, halign: 'right' },
        },
        { content: '', colSpan: 2, styles: receiptStyles },
      ]);
    }
    return rows;
  });
  if (!groups.length) groups.push([[{ content: view.empty, colSpan: 6 }]]);
  const options = (body: CellInput[][], header: boolean): UserOptions => ({
    startY: tableY,
    margin: { left: LEFT, right: 15, top: 29, bottom: 24 },
    tableWidth: WIDTH,
    theme: 'grid',
    head: header ? [view.columns] : [],
    body,
    showHead: header ? 'firstPage' : 'never',
    pageBreak: 'avoid',
    rowPageBreak: 'avoid',
    columnStyles,
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      textColor: '#303A45',
      lineColor: '#CDD6E1',
      lineWidth: 0.15,
      cellPadding: { top: 1.8, bottom: 1.8, left: 2.5, right: 2.5 },
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: NAVY,
      textColor: '#FFFFFF',
      fontStyle: 'bold',
      fontSize: 8,
      minCellHeight: 8,
      lineColor: '#60738B',
    },
    willDrawPage: () => {
      const page = doc.getCurrentPageInfo().pageNumber;
      if (page > 1 && !headedPages.has(page)) {
        headedPages.add(page);
        compactLine(view.businessName, 14, 10, true);
        compactLine(view.partyName + ' | ' + view.period, 20, 7.5);
      }
    },
    didParseCell: (data) => {
      // AutoTable columnStyles are body-only: set the same text edge on headers.
      if (data.section === 'head')
        data.cell.styles.halign =
          data.column.index >= 2 && data.column.index <= 4 ? 'right' : 'left';
      if (
        data.cell.colSpan === 1 &&
        data.column.index >= 2 &&
        data.column.index <= 4
      ) {
        doc.setFont('helvetica', data.section === 'head' ? 'bold' : 'normal');
        doc.setFontSize(data.cell.styles.fontSize);
        if (
          doc.getTextWidth(data.cell.text.join('')) >
          COLS[data.column.index] - 5
        )
          data.cell.styles.fontSize = 7;
      }
    },
  });
  const heightOf = (table: Table) =>
    [...table.head, ...table.body].reduce((sum, row) => sum + row.height, 0);
  for (const group of groups) {
    const fullHeight = heightOf(measureTable(doc, options(group, true)));
    if (fullHeight > 244)
      throw new Error(
        'A bill and its payment lines exceed one page. Choose a shorter statement period.'
      );
    let config = options(group, showHeader);
    if (tableY + heightOf(measureTable(doc, config)) > 273) {
      doc.addPage();
      tableY = 29;
      showHeader = true;
      config = options(group, true);
    }
    autoTable(doc, config);
    tableY =
      (doc as PdfDocument & { lastAutoTable: Table }).lastAutoTable.finalY ??
      tableY;
    showHeader = false;
  }
  let y =
    ((doc as PdfDocument & { lastAutoTable: Table }).lastAutoTable.finalY ??
      startY) + 6;
  const summaryHeight =
    15 +
    (view.broughtForward ? 7 : 0) +
    (view.words ? wrap(view.words.text, WIDTH, 8).length * 3.5 + 9 : 0);
  if (y + summaryHeight > 267) {
    doc.addPage();
    y = 31;
    block([view.businessName], LEFT, 15, WIDTH, 10, true, NAVY);
  }
  if (view.broughtForward) {
    text(view.broughtForward.label, LEFT + 2, y, 8);
    text(
      view.broughtForward.amount,
      LEFT + COLS.slice(0, 5).reduce((a, b) => a + b, 0) - 2,
      y,
      8.5,
      false,
      GREY,
      'right'
    );
    y += 7;
  }
  doc.setDrawColor(NAVY);
  doc.setLineWidth(0.35);
  doc.line(LEFT, y - 3, RIGHT, y - 3);
  text(view.totals.label, LEFT + 2, y + 3, 9, true, NAVY);
  const ends = [
    COLS.slice(0, 3).reduce((a, b) => a + b, 0),
    COLS.slice(0, 4).reduce((a, b) => a + b, 0),
    COLS.slice(0, 5).reduce((a, b) => a + b, 0),
  ];
  [view.totals.amount, view.totals.received, view.totals.balance].forEach(
    (amount, index) =>
      text(amount, LEFT + ends[index] - 2, y + 3, 8.5, true, NAVY, 'right')
  );
  y += 15;
  if (view.words) {
    text(view.words.label, LEFT, y, 8, true, NAVY);
    block([view.words.text], LEFT, y + 5, WIDTH, 8);
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.2);
    doc.line(LEFT, 274, RIGHT, 274);
    block([view.bank].filter(Boolean), LEFT, 280, 89, 7);
    const footer = view.footer + ' \u00b7 ' + view.pageLabel(page, pages);
    wrap(footer, 85, 7).forEach((line, index) =>
      text(line, RIGHT, 280 + index * 3.2, 7, false, GREY, 'right')
    );
    text(view.disclaimer, LEFT, 289, 6.5);
  }
  return doc;
}

export async function buildStatementDoc(
  statement: Statement,
  party: StatementParty,
  business: Business
) {
  return buildStatementViewDoc(buildStatementView(statement, party, business));
}
export async function buildStatementPdf(
  statement: Statement,
  party: StatementParty,
  business: Business
): Promise<Blob> {
  return (await buildStatementDoc(statement, party, business)).output('blob');
}
