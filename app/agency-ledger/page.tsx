import { redirect } from 'next/navigation';

// Keep older bookmarks working without maintaining a second supplier ledger.
export default function AgencyLedger() {
  redirect('/supplier-ledger');
}
