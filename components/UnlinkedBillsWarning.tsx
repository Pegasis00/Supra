'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { sb } from '@/lib/supabase';
import { loadUnlinkedBills, type UnlinkedBill } from '@/lib/statement-data';

export default function UnlinkedBillsWarning({
  kind,
  name,
}: {
  kind: 'customer' | 'supplier';
  name: string;
}) {
  const [result, setResult] = useState<{
    name: string;
    rows: UnlinkedBill[];
    error: string;
  } | null>(null);
  useEffect(() => {
    let active = true;
    loadUnlinkedBills(sb(), kind, name)
      .then((rows) => {
        if (active) setResult({ name, rows, error: '' });
      })
      .catch((error) => {
        if (active)
          setResult({
            name,
            rows: [],
            error:
              error instanceof Error
                ? error.message
                : 'Could not check unlinked bills.',
          });
      });
    return () => {
      active = false;
    };
  }, [kind, name]);
  if (result?.name !== name) return null;
  if (result.error)
    return (
      <p className="bad small" role="alert">
        Could not check for unlinked bills: {result.error} Only linked bills are
        included in totals.
      </p>
    );
  if (!result.rows.length) return null;
  return (
    <aside className="statement-warning" role="alert">
      <strong>
        {result.rows.length} same-name{' '}
        {result.rows.length === 1 ? 'bill is' : 'bills are'} unlinked
      </strong>
      <p>
        These bills have no {kind === 'customer' ? 'customer' : 'supplier'} link
        and are excluded from ledger and statement totals. Review and link them
        before sending a complete statement. Names alone do not prove they
        belong to this account.
      </p>
      <details>
        <summary>Review unlinked bills</summary>
        <ul>
          {result.rows.map((bill) => (
            <li key={bill.id}>
              <Link
                href={`/${kind === 'customer' ? 'bills' : 'purchase-bills'}/${bill.id}`}
              >
                Bill #{bill.number}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </aside>
  );
}
