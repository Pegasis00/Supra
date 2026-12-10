import type { Statement } from './statement';
import { dmy } from './money';

export function formatStatementAmount(paise: number): string {
  const value = BigInt(paise),
    absolute = value < 0n ? -value : value;
  return `Rs. ${value < 0n ? '-' : ''}${(absolute / 100n).toLocaleString('en-IN')}.${String(absolute % 100n).padStart(2, '0')}`;
}

export function statementShortText(
  statement: Statement,
  partyName: string,
  businessName: string
): string {
  const period =
    statement.period.mode === 'all-time'
      ? 'All time'
      : `${dmy(statement.period.from)} to ${dmy(statement.period.to)}`;
  return [
    businessName,
    `Statement of account: ${partyName}`,
    period,
    `Brought forward: ${formatStatementAmount(statement.broughtForwardPaise)}`,
    `Bills: ${formatStatementAmount(statement.totals.billedPaise)}`,
    `${statement.kind === 'customer' ? 'Received' : 'Paid'}: ${formatStatementAmount(statement.totals.paymentsPaise)}`,
    `${statement.closingBalancePaise < 0 ? 'Closing credit' : 'Outstanding'}: ${formatStatementAmount(statement.closingBalancePaise)}`,
    ...(statement.filter === 'unpaid'
      ? ['Unpaid rows only; totals cover all account activity.']
      : []),
    'Linked bills and prior balance payments only. Statement of account, not a tax invoice.',
  ].join('\n');
}

export function statementFilename(name: string, _statement?: Statement): string {
  const slug =
    name
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'party';
  return `${slug}_Statement.pdf`;
}

export async function shareStatementFile(
  file: File,
  api: Partial<Pick<Navigator, 'share' | 'canShare'>>,
  download: (file: File) => void
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  try {
    if (
      typeof api.share === 'function' &&
      (typeof api.canShare !== 'function' || api.canShare({ files: [file] }))
    ) {
      await api.share({ files: [file], title: 'Statement of account' });
      return 'shared';
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError')
      return 'cancelled';
  }
  download(file);
  return 'downloaded';
}

export function downloadStatementFile(file: File): void {
  const url = URL.createObjectURL(file),
    link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Open synchronously from the tap using a prepared PDF; never download on failure.
export function openStatementFile(file: File, onBlocked: () => void): boolean {
  const popup = window.open('', '_blank');
  if (!popup) {
    onBlocked();
    return false;
  }
  popup.opener = null;
  const url = URL.createObjectURL(file);
  try {
    popup.location.replace(url);
  } catch {
    URL.revokeObjectURL(url);
    popup.close();
    onBlocked();
    return false;
  }
  // The built-in PDF viewer may load lazily; retain its source long enough to load.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
