import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist';
import { buildStatementViewDoc } from '../lib/statement-pdf';
import {
  statementRenderCases,
  renderCaseView,
} from './fixtures/statement-render';

test('statement column headers align with the values in the bordered bill row', async () => {
  const view = renderCaseView(statementRenderCases[0]);
  const doc = await buildStatementViewDoc(view);
  const pdf = await getDocument({
    data: new Uint8Array(doc.output('arraybuffer')),
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;
  try {
    const page = await pdf.getPage(1),
      content = await page.getTextContent();
    const items = content.items.filter((item) => 'str' in item);
    const reference = items.find(
      (item) => 'str' in item && item.str === view.rows[0].reference
    );
    assert.ok(reference && 'str' in reference);
    const values = [
      view.rows[0].amount,
      view.rows[0].received,
      view.rows[0].balance,
    ];
    for (let column = 2; column <= 4; column++) {
      const header = items.find(
        (item) => 'str' in item && item.str === view.columns[column]
      );
      const value: (typeof items)[number] | undefined = items.find(
        (item) =>
          'str' in item &&
          item.str === values[column - 2] &&
          Math.abs(item.transform[5] - reference.transform[5]) < 1
      );
      assert.ok(
        header && 'str' in header,
        `Missing header ${view.columns[column]}`
      );
      assert.ok(
        value && 'str' in value,
        `Missing aligned amount ${values[column - 2]}`
      );
      const headerRight = header.transform[4] + header.width;
      const valueRight = value.transform[4] + value.width;
      assert.ok(
        Math.abs(headerRight - valueRight) < 1,
        `${view.columns[column]} has a different alignment from its value`
      );
    }
  } finally {
    await pdf.destroy();
  }
});
