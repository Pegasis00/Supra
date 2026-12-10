import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist';
import { buildPurchasePreviewPdf } from '../lib/purchase-pdf';

test('manual purchase preview preserves stored amounts instead of recalculating the bill', async () => {
  const blob = await buildPurchasePreviewPdf(
    {
      supplier_name: 'Supplier A',
      supplier_gstin: null,
      supplier_address: 'Pune',
      supplier_invoice_number: 'SUP-12',
      purchase_date: '2026-12-10',
      subtotal: 10,
      tax_total: 2,
      grand_total: 17.25,
    },
    [
      {
        position: 1,
        description: 'Recorded item',
        hsn: '4820',
        quantity: 3,
        unit_rate: 99,
        discount: 0,
        line_total: 10,
        gst_rate: 12,
      },
    ]
  );
  assert.equal(blob.type, 'application/pdf');
  const pdf = await getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;
  try {
    const page = await pdf.getPage(1),
      content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ');
    for (const value of [
      'PURCHASE BILL',
      'Supplier A',
      'SUP-12',
      'Recorded item',
      '17.25',
      'Saved purchase bill details',
    ])
      assert.ok(text.includes(value), value);
    assert.ok(!text.includes('GSTIN:'));
    assert.ok(!text.includes('297.00'));
  } finally {
    await pdf.destroy();
  }
});
