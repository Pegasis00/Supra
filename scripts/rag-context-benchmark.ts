// Offline character-budget comparison; this does not call or bill an AI provider.
import { execFileSync } from 'node:child_process';
import { systemBase } from '../lib/rag/prompt';
import { compactSchema } from '../lib/rag/context';

const baseline = execFileSync('git', ['show', 'f829243:app/api/rag/chat/route.ts'], { encoding: 'utf8' });
const originalPrompt = baseline.match(/const systemBase = `([\s\S]*?)`;/)![1];
const originalStyle = baseline.match(/const responseStyle = '([^']+)';/)![1];
const oldLength = originalPrompt.length + originalStyle.length;
const schemaFixture = [{
  view: 'v_sales_bills',
  description: 'One row per sales bill; bill numbers repeat across financial years.',
  columns: [
    { name: 'id', type: 'uuid', comment: null },
    { name: 'bill_no', type: 'integer', comment: null },
    { name: 'total', type: 'numeric(14,2)', comment: 'Grand total in rupees.' },
    { name: 'is_cancelled', type: 'boolean', comment: null },
  ],
}];
console.log(JSON.stringify({
  measurement: 'characters, not billed tokens; schema is a representative fixture',
  systemPrompt: { before: oldLength, after: systemBase.length, reductionPercent: Math.round((1 - systemBase.length / oldLength) * 100) },
  schemaFixture: { before: JSON.stringify(schemaFixture).length, after: compactSchema(schemaFixture).length },
  historyCharacterCap: { before: 6400, after: 1600 },
  toolResultCharacterCap: { before: 12000, after: 6000 },
  toolPreviewRows: { before: 40, after: 30 },
  responseTokenCap: { before: 900, after: 700 },
}, null, 2));
