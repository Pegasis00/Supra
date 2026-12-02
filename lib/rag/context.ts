export const ANALYTICS_VIEWS = new Set(['v_sales_lines', 'v_purchase_lines', 'v_sales_bills', 'v_purchase_bills', 'v_party_summary', 'v_product_summary', 'v_stock', 'v_monthly_sales', 'v_monthly_purchases']);
export type Turn = { role: 'user' | 'assistant'; content: string };

// Keep recent conversational references, never a second copy of the whole chat.
export function safeTurns(value: unknown): Turn[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Turn => Boolean(item) && typeof item === 'object' &&
    ['user', 'assistant'].includes(item.role) && typeof item.content === 'string' && Boolean(item.content.trim()))
    .slice(-4).map(item => ({ role: item.role, content: item.content.slice(0, 400) }));
}

export function compactSchema(value: unknown): string {
  if (!Array.isArray(value)) throw new Error('The analytics schema is unavailable.');
  const views = value.flatMap(item => {
    if (!item || typeof item !== 'object' || !ANALYTICS_VIEWS.has(item.view) || !Array.isArray(item.columns)) return [];
    const columns = item.columns.flatMap((column: { name?: unknown; type?: unknown; comment?: unknown }) =>
      typeof column?.name === 'string'
        ? [`${column.name}:${typeof column.type === 'string' ? column.type : '?'}${typeof column.comment === 'string' && column.comment ? ` (${column.comment})` : ''}`]
        : []);
    return [`${item.view}: ${typeof item.description === 'string' ? item.description : ''}\n${columns.join(', ')}`];
  });
  if (!views.length) throw new Error('No approved analytics views are configured.');
  return views.join('\n\n');
}

// Preserve whole rows and disclose every preview boundary to the answer model.
export function modelToolContent(result: unknown): string {
  if (!Array.isArray(result)) {
    const text = JSON.stringify(result ?? null);
    return text.length <= 6000 ? text : JSON.stringify({ error: 'Result exceeds context budget. Request fewer columns or aggregate in SQL.' });
  }
  const rows = result.slice(0, 30);
  const payload = () => JSON.stringify({ returned_rows: result.length, shown_rows: rows.length,
    truncated: rows.length < result.length, database_cap_reached: result.length >= 200, rows });
  while (rows.length && payload().length > 6000) rows.pop();
  return payload();
}

// Only a complete, simple English bill-details request may bypass the model.
export function exactBillNumber(question: string): string | undefined {
  return question.trim().match(/^(?:(?:show|view|get)\s+(?:me\s+)?(?:the\s+)?)?(?:bill|invoice)\s*(?:no\.?|number)?\s*[#:]?\s*(\d{1,8})(?:\s+(?:details|items|products))?\s*[?.!]?$/i)?.[1];
}

export type ProductMatch = { id: string; name: string; matched_alias?: string | null; score?: number; track_stock?: boolean };
export function exactProductMatch(query: string, matches: ProductMatch[]): ProductMatch | undefined {
  const normal = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const exact = matches.filter(match => normal(match.name) === normal(query) || (match.matched_alias && normal(match.matched_alias) === normal(query)));
  return exact.length === 1 ? exact[0] : undefined;
}
