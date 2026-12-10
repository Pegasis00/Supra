import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist';
import { buildStatementViewDoc } from '../lib/statement-pdf';
import { buildStatementView } from '../lib/statement-view';
import { buildStatement } from '../lib/statement';
import {
  statementRenderCases,
  renderCaseView,
  statementBusiness,
} from './fixtures/statement-render';

for (const sample of statementRenderCases) {
  test(`modern statement render: ${sample.name} fits the page and keeps every bill with its payments`, async () => {
    const view = renderCaseView(sample);
    const doc = await buildStatementViewDoc(view);
    const pdf = await getDocument({
      data: new Uint8Array(doc.output('arraybuffer')),
      useSystemFonts: true,
      isEvalSupported: false,
    }).promise;
    try {
      const texts: string[] = [];
      for (let index = 1; index <= pdf.numPages; index++) {
        const page = await pdf.getPage(index),
          content = await page.getTextContent();
        const items = content.items.filter((item) => 'str' in item);
        texts.push(
          items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
        );
        for (const item of items) {
          if (!('str' in item) || !item.str.trim()) continue;
          assert.ok(
            item.transform[4] >= 41 &&
              item.transform[4] + item.width <= page.view[2] - 41,
            `Page ${index} text overflows width: ${item.str}`
          );
          assert.ok(
            item.transform[5] >= 16 &&
              item.transform[5] + item.height < page.view[3] - 25,
            `Page ${index} text overflows height: ${item.str}`
          );
        }
        assert.ok(
          texts[index - 1].includes(view.pageLabel(index, pdf.numPages))
        );
        assert.ok(texts[index - 1].includes(view.footer));
      }
      for (const row of view.rows) {
        const page = texts.findIndex((text) => text.includes(row.reference));
        assert.ok(page >= 0, `Missing bill ${row.reference}`);
        for (const payment of row.payments) {
          assert.ok(
            texts[page].includes(payment.label),
            `Bill ${row.reference} split from its payment line`
          );
          const marker = payment.label.match(/ST\d+P\d+/)?.[0];
          if (marker)
            assert.ok(
              texts[page].includes(marker),
              `Bill ${row.reference} split from payment ${marker}`
            );
        }
      }
      assert.doesNotMatch(
        texts.join(' '),
        /\u20b9|Rows:|Currency:|(?:^|\s)0\.00(?:\s|$)/
      );
      if (sample.name === 'twelve-bills') {
        assert.ok(pdf.numPages > 1);
        assert.ok(texts.slice(1).every((text) => !text.includes('As on')));
        assert.ok(
          texts
            .filter((text) => text.includes('Bill #'))
            .every(
              (text) => text.includes('Bill no') && text.includes('Status')
            )
        );
      }
      if (sample.name === 'nil-balance') {
        assert.ok(
          texts[0].includes('Nil') && texts[0].includes('Account settled')
        );
        assert.ok(!texts[0].includes('Outstanding in words'));
      }
      if (sample.name === 'supplier')
        assert.ok(
          texts[0].includes('ACCOUNT STATEMENT') &&
            texts[0].includes('Purchased') &&
            texts[0].includes('Payable')
        );
      if (sample.name === 'brought-forward')
        assert.ok(texts[0].includes('Brought forward'));
    } finally {
      await pdf.destroy();
    }
  });
}

test('shared statement view omits absent details and preserves the original financial totals', () => {
  const statement = buildStatement({
    kind: 'customer',
    openingBalance: '1.30',
    bills: [],
  });
  const snapshot = JSON.stringify(statement);
  const view = buildStatementView(
    statement,
    { name: 'Customer', address1: null, address2: null, gstin: null },
    { ...statementBusiness, phone: null, gstin: null, pan: null },
    '2026-06-27'
  );
  assert.deepEqual(view.partyDetails, []);
  assert.ok(
    !view.businessDetails.some((line) => /GSTIN|PAN|Mobile/.test(line))
  );
  assert.equal(view.summary[2].amount, '1.30');
  assert.equal(view.asOn, 'As on 27 Jun 2026');
  assert.equal(JSON.stringify(statement), snapshot);
});

test('an oversized single-bill block is rejected rather than splitting payments across pages', async () => {
  const source = statementRenderCases[0];
  const single = source.input.bills[0];
  const view = renderCaseView({
    ...source,
    input: {
      ...source.input,
      bills: [
        {
          ...single,
          payments: Array.from({ length: 100 }, (_, index) => ({
            id: String(index),
            amount: 1,
            method: 'UPI',
            date: '2026-07-01',
          })),
        },
      ],
    },
  });
  await assert.rejects(
    buildStatementViewDoc(view),
    /bill and its payment lines exceed one page/
  );
});
