import { dmy, inr } from './money';

export type PurchasePreviewLine = {
  position: number;
  description: string;
  hsn: string | null;
  quantity: number;
  unit_rate: number | null;
  discount: number;
  line_total: number | null;
  gst_rate: number | null;
};
export type PurchasePreviewBill = {
  supplier_name: string;
  supplier_gstin: string | null;
  supplier_address: string | null;
  supplier_invoice_number: string;
  purchase_date: string;
  subtotal: number | null;
  tax_total: number | null;
  grand_total: number | null;
};

// Display recorded values only; this is a saved purchase record, not a new tax invoice.
export async function buildPurchasePreviewPdf(
  bill: PurchasePreviewBill,
  lines: PurchasePreviewLine[]
): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const clean = (text: string) => text.replace(/\u20b9/g, 'Rs.');
  const money = (amount: number | null) =>
    amount == null ? '-' : inr(Number(amount));
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor('#1F3A5F');
  doc.text('PURCHASE BILL', 15, 20);
  autoTable(doc, {
    startY: 27,
    margin: { left: 15, right: 15 },
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: 2,
      overflow: 'linebreak',
    },
    body: [
      [
        clean(
          [
            bill.supplier_name,
            bill.supplier_address,
            bill.supplier_gstin ? `GSTIN: ${bill.supplier_gstin}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        ),
        clean(
          `Bill #${bill.supplier_invoice_number}\nDate: ${dmy(bill.purchase_date)}`
        ),
      ],
    ],
    columnStyles: { 0: { cellWidth: 110 }, 1: { cellWidth: 70 } },
  });
  const lastY = () =>
    (doc as typeof doc & { lastAutoTable: { finalY: number } }).lastAutoTable
      .finalY;
  autoTable(doc, {
    startY: lastY() + 6,
    margin: { left: 15, right: 15, top: 15, bottom: 20 },
    theme: 'striped',
    rowPageBreak: 'avoid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 2,
      overflow: 'linebreak',
    },
    headStyles: { fillColor: '#1F3A5F' },
    head: [
      [
        'Sr no',
        'Description',
        'HSN',
        'GST %',
        'Qty',
        'Rate (Rs.)',
        'Discount %',
        'Amount (Rs.)',
      ],
    ],
    body: lines.map((line, index) => [
      index + 1,
      clean(line.description),
      line.hsn ?? '',
      line.gst_rate ?? '',
      line.quantity,
      money(line.unit_rate),
      line.discount ?? '',
      money(line.line_total),
    ]),
    columnStyles: {
      1: { cellWidth: 47 },
      5: { halign: 'right' },
      7: { halign: 'right' },
    },
  });
  autoTable(doc, {
    startY: lastY() + 5,
    margin: { left: 15, right: 15, bottom: 20 },
    theme: 'plain',
    pageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 2 },
    columnStyles: {
      0: { cellWidth: 135 },
      1: { cellWidth: 45, halign: 'right' },
    },
    body: [
      ['Subtotal (Rs.)', money(bill.subtotal)],
      ['GST (Rs.)', money(bill.tax_total)],
      [
        { content: 'Grand total (Rs.)', styles: { fontStyle: 'bold' } },
        { content: money(bill.grand_total), styles: { fontStyle: 'bold' } },
      ],
    ],
  });
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor('#68717C');
    doc.text('Saved purchase bill details', 15, 286);
    doc.text(`Page ${page} of ${pages}`, 195, 286, { align: 'right' });
  }
  return doc.output('blob');
}
