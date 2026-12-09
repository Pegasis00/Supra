import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist';
import { buildStatement } from '../lib/statement';
import {
  buildStatementDoc,
  buildStatementPdf,
  statementAmountInWords,
  type StatementParty,
} from '../lib/statement-pdf';
import type { Business } from '../lib/types';

const biz: Business = {
  id: 1,
  name: 'Supra Marketing',
  address1: 'Market Road',
  address2: 'Pune 411001',
  phone: '1234567890',
  gstin: '27BUSINESS1234A1Z1',
  pan: 'ABCDE1234F',
  bank_name: 'Test Bank',
  bank_account: '123456789012',
  bank_ifsc: 'TEST0000001',
  declaration: null,
  next_invoice_no: 1,
};
const party: StatementParty = {
  name: 'Customer Book Centre',
  address1: 'Book Market',
  address2: 'Pune',
  gstin: '27CUSTOMER1234Z1',
};

async function pagesOf(doc: Awaited<ReturnType<typeof buildStatementDoc>>) {
  const pdf = await getDocument({
    data: new Uint8Array(doc.output('arraybuffer')),
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;
  try {
    const pages = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      const items = content.items.filter((item) => 'str' in item);
      pages.push({
        text: items.map((item) => ('str' in item ? item.str : '')).join(' '),
        items,
        width: page.view[2],
        height: page.view[3],
      });
    }
    return pages;
  } finally {
    await pdf.destroy();
  }
}

test('statement words preserve paise, zero, Indian units, and credit balances', () => {
  assert.equal(statementAmountInWords(0), 'Rupees Zero Only');
  assert.equal(statementAmountInWords(105), 'Rupees One and Paise Five Only');
  assert.equal(statementAmountInWords(10), 'Rupees Zero and Paise Ten Only');
  assert.equal(
    statementAmountInWords(12345678),
    'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Paise Seventy Eight Only'
  );
  assert.equal(
    statementAmountInWords(-101),
    'Credit of Rupees One and Paise One Only'
  );
  assert.doesNotMatch(
    statementAmountInWords(Number.MAX_SAFE_INTEGER),
    /undefined|NaN/
  );
  assert.throws(() => statementAmountInWords(1.1), /integer paise/);
});

test('PDF includes business, bank, party, period, nested receipts, totals, words, and disclaimer', async () => {
  const statement = buildStatement({
    kind: 'customer',
    openingBalance: 10,
    period: { mode: 'range', from: '2026-12-01', to: '2026-12-31' },
    bills: [
      {
        id: 'old',
        number: 42,
        date: '2026-11-01',
        status: 'final',
        total: '100.30',
        payments: [
          {
            id: 'p',
            date: '2026-12-05',
            method: 'Bank transfer',
            amount: '0.20',
            note: 'Receipt \u20b9 0.20',
          },
        ],
      },
    ],
  });
  const pages = await pagesOf(await buildStatementDoc(statement, party, biz));
  assert.equal(pages.length, 1);
  const text = pages[0].text;
  for (const value of [
    biz.name,
    biz.address1!,
    biz.gstin!,
    biz.pan!,
    biz.bank_name!,
    biz.bank_account!,
    biz.bank_ifsc!,
    party.name,
    party.gstin!,
    '01-12-2026 to 31-12-2026',
    'Bill #42',
    '05-12-2026',
    'Bank transfer',
    '110.10',
    'Statement of account, not a tax invoice',
    'Page 1 of 1',
  ])
    assert.ok(text.includes(value), value);
  assert.ok(
    text.includes(statementAmountInWords(statement.closingBalancePaise))
  );
  assert.doesNotMatch(text, /\u20b9/);
  const blob = await buildStatementPdf(statement, party, biz);
  assert.equal(blob.type, 'application/pdf');
  assert.equal(
    new TextDecoder().decode((await blob.arrayBuffer()).slice(0, 5)),
    '%PDF-'
  );
});

test('multipage supplier PDF repeats table headers and numbers every page without footer overlap', async () => {
  const statement = buildStatement({
    kind: 'supplier',
    bills: Array.from({ length: 65 }, (_, index) => ({
      id: String(index),
      number: `SUP-${index}`,
      date: '2026-12-01',
      status: 'confirmed',
      total: 100,
      payments: [
        { id: `p-${index}`, date: '2026-12-02', method: 'UPI', amount: 10 },
      ],
    })),
  });
  const pages = await pagesOf(await buildStatementDoc(statement, party, biz));
  assert.ok(pages.length > 2);
  let tablePages = 0;
  pages.forEach((page, index) => {
    assert.ok(page.text.includes(`Page ${index + 1} of ${pages.length}`));
    assert.ok(page.text.includes('Statement of account, not a tax invoice'));
    if (page.text.includes('Bill #')) {
      tablePages++;
      assert.ok(page.text.includes('Bill / payment'));
      assert.ok(page.text.includes('Paid (Rs.)'));
    }
    for (const item of page.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      assert.ok(
        item.transform[4] >= 25 &&
          item.transform[4] + item.width <= page.width - 24,
        `Horizontal overflow: ${item.str}`
      );
      assert.ok(
        item.transform[5] >= 25 && item.transform[5] <= page.height - 20,
        `Vertical overflow: ${item.str}`
      );
      if (
        !/Statement of account, not a tax invoice|Page \d+ of \d+/.test(
          item.str
        )
      )
        assert.ok(item.transform[5] > 53, `Footer overlap: ${item.str}`);
    }
  });
  assert.ok(tablePages > 2);
});

test('long details wrap and unpaid/empty PDFs explain their scope', async () => {
  const longParty = {
    ...party,
    name: 'Customer Book Centre With A Long Registered Trading Name And Branch',
    address1:
      'A long address with several buildings, floors, market lanes and delivery instructions '.repeat(
        3
      ),
  };
  const longBiz = {
    ...biz,
    name: 'Supra Marketing With A Long Business Name And Registered Office',
    bank_name: 'Test Bank With A Long Branch And Corporate Account Name',
  };
  const statement = buildStatement({
    kind: 'supplier',
    bills: [],
    filter: 'unpaid',
  });
  const pages = await pagesOf(
    await buildStatementDoc(statement, longParty, longBiz)
  );
  const text = pages
    .map((page) => page.text)
    .join(' ')
    .replace(/\s+/g, ' ');
  assert.ok(text.includes(longParty.name));
  assert.ok(text.includes(longBiz.name));
  assert.ok(text.includes('No unpaid rows for this period.'));
  assert.ok(
    text.includes('totals include all account activity in the period.')
  );
  assert.ok(text.includes('Rupees Zero Only'));
});
