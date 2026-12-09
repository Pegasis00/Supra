import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPages } from './load-pages';
import type { PriorPayment } from './ledger';

export const PRIOR_SCHEMA_NOTICE =
  'Prior balance payments are unavailable until the database migration 20261209000034_prior_balance_payments.sql is applied and the schema cache is refreshed. Existing ledger bills and bill payments remain available, but totals may be incomplete. Statement exports and prior payment changes are disabled.';

export function isMissingPriorTable(
  error: unknown,
  kind: 'customer' | 'supplier'
): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, message } = error as { code?: string; message?: string };
  return (
    (code === 'PGRST205' || code === '42P01') &&
    typeof message === 'string' &&
    message.includes(`${kind}_prior_payments`)
  );
}

// Only a confirmed missing relation can fall back. Permission, transport, and
// later-page failures still fail the read instead of masquerading as no payments.
export async function loadPriorPayments(
  db: SupabaseClient,
  kind: 'customer' | 'supplier',
  partyId?: string
): Promise<{ rows: PriorPayment[]; available: boolean }> {
  try {
    const rows = await loadPages<PriorPayment>((from, to) => {
      let query = db
        .from(`${kind}_prior_payments`)
        .select('id,party_id,amount,method,paid_on,note');
      if (partyId) query = query.eq('party_id', partyId);
      return query
        .order('paid_on', { ascending: false })
        .order('id')
        .range(from, to);
    });
    return { rows, available: true };
  } catch (error) {
    if (!isMissingPriorTable(error, kind)) throw error;
    return { rows: [], available: false };
  }
}
