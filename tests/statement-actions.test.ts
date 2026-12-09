import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStatement } from '../lib/statement';
import {
  formatStatementAmount,
  shareStatementFile,
  statementFilename,
  statementShortText,
} from '../lib/statement-actions';

test('shares the prepared PDF immediately, without generating a replacement after the tap', async () => {
  const file = new File(['%PDF-test'], 'statement.pdf', {
    type: 'application/pdf',
  });
  let called = false;
  const promise = shareStatementFile(
    file,
    {
      canShare: (data) => data?.files?.[0] === file,
      share: async (data) => {
        called = true;
        assert.equal(data?.files?.[0], file);
      },
    },
    () => assert.fail('Unexpected fallback')
  );
  assert.equal(called, true);
  assert.equal(await promise, 'shared');
});

test('downloads once when file sharing is absent, unsupported, or rejected', async () => {
  const file = new File(['pdf'], 'statement.pdf');
  for (const api of [
    {},
    {
      canShare: () => false,
      share: async () => assert.fail('Unsupported share'),
    },
    {
      share: async () => {
        throw new Error('Not allowed');
      },
    },
    {
      canShare: () => {
        throw new Error('Capability failed');
      },
      share: async () => {},
    },
  ]) {
    let downloads = 0;
    assert.equal(
      await shareStatementFile(file, api, (downloaded) => {
        assert.equal(downloaded, file);
        downloads++;
      }),
      'downloaded'
    );
    assert.equal(downloads, 1);
  }
});

test('cancelling native share does not trigger an unwanted download', async () => {
  assert.equal(
    await shareStatementFile(
      new File(['pdf'], 's.pdf'),
      {
        share: async () => {
          throw new DOMException('Cancelled', 'AbortError');
        },
      },
      () => assert.fail('Cancelled share must not download')
    ),
    'cancelled'
  );
});

test('short text includes accurate account totals, filter scope, and safe filenames', () => {
  const statement = buildStatement({
    kind: 'customer',
    bills: [],
    openingBalance: '1.30',
    priorPayments: [
      { id: 'p', date: '2026-12-01', amount: '0.20', method: 'UPI' },
    ],
    period: { mode: 'range', from: '2026-12-01', to: '2026-12-31' },
    filter: 'unpaid',
  });
  const text = statementShortText(statement, 'Book Centre', 'Supra');
  for (const value of [
    'Supra',
    'Book Centre',
    '01-12-2026 to 31-12-2026',
    'Brought forward: Rs. 1.30',
    'Received: Rs. 0.20',
    'Outstanding: Rs. 1.10',
    'totals cover all account activity',
    'Linked bills',
    'not a tax invoice',
  ])
    assert.ok(text.includes(value), value);
  assert.equal(
    statementFilename('../../Book Centre?', statement),
    'Book-Centre-statement-2026-12-01_2026-12-31-unpaid.pdf'
  );
  assert.equal(
    formatStatementAmount(Number.MAX_SAFE_INTEGER),
    'Rs. 9,00,71,99,25,47,409.91'
  );
  assert.equal(formatStatementAmount(-101), 'Rs. -1.01');
});
