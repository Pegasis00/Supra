'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import Shell from '@/components/Shell';
import PriorSchemaNotice from '@/components/PriorSchemaNotice';
import UnlinkedBillsWarning from '@/components/UnlinkedBillsWarning';
import { sb } from '@/lib/supabase';
import { businessDate } from '@/lib/dates';
import { dmy } from '@/lib/money';
import { buildStatement, type Statement } from '@/lib/statement';
import { loadStatementData, type StatementData } from '@/lib/statement-data';
import { buildStatementPdf, statementAmountInWords } from '@/lib/statement-pdf';
import {
  downloadStatementFile,
  formatStatementAmount as money,
  shareStatementFile,
  statementFilename,
  statementShortText,
} from '@/lib/statement-actions';

export default function StatementPage({
  kind,
}: {
  kind: 'customer' | 'supplier';
}) {
  const { id } = useParams<{ id: string }>();
  const back = `/${kind === 'customer' ? 'customer-bills' : 'supplier-ledger'}/${id}`;
  const [data, setData] = useState<StatementData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<'all-time' | 'range'>('all-time');
  const [from, setFrom] = useState(() => {
    const today = businessDate(),
      year = Number(today.slice(0, 4)) - (today.slice(5, 7) < '04' ? 1 : 0);
    return `${year}-04-01`;
  });
  const [to, setTo] = useState(businessDate);
  const [filter, setFilter] = useState<'all' | 'unpaid'>('all');
  const [artifact, setArtifact] = useState<{
    statement: Statement;
    file: File;
  } | null>(null);
  const [pdfError, setPdfError] = useState<{
    statement: Statement;
    message: string;
  } | null>(null);
  const [pdfAttempt, setPdfAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [summaryOpen, setSummaryOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setData(null);
    setLoadError('');
    loadStatementData(sb(), kind, id)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((error) => {
        if (active)
          setLoadError(
            error instanceof Error ? error.message : 'Could not load statement.'
          );
      });
    return () => {
      active = false;
    };
  }, [kind, id, attempt]);
  const current = data?.party.id === id && data.kind === kind ? data : null;
  const result = useMemo(() => {
    if (!current || !current.priorAvailable)
      return { statement: null, error: '' };
    try {
      return {
        statement: buildStatement({
          ...current.input,
          kind,
          filter,
          period: mode === 'all-time' ? { mode } : { mode, from, to },
        }),
        error: '',
      };
    } catch (error) {
      return {
        statement: null,
        error:
          error instanceof Error ? error.message : 'Invalid statement options.',
      };
    }
  }, [current, kind, mode, from, to, filter]);
  const statement = result.statement;
  const file = artifact?.statement === statement ? artifact.file : null;
  const preparationError =
    pdfError?.statement === statement ? pdfError.message : '';
  useEffect(() => {
    let active = true;
    setNotice('');
    if (!statement || !current) return;
    // Prepare ahead of the Share tap to preserve the browser's user activation.
    buildStatementPdf(statement, current.party, current.business)
      .then((blob) => {
        if (active) {
          setArtifact({
            statement,
            file: new File(
              [blob],
              statementFilename(current.party.name, statement),
              { type: 'application/pdf' }
            ),
          });
          setPdfError(null);
        }
      })
      .catch((error) => {
        if (active)
          setPdfError({
            statement,
            message:
              error instanceof Error ? error.message : 'Could not prepare PDF.',
          });
      });
    return () => {
      active = false;
    };
  }, [statement, current, pdfAttempt]);

  async function share() {
    if (!file || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const action = await shareStatementFile(
        file,
        navigator,
        downloadStatementFile
      );
      setNotice(
        action === 'shared'
          ? 'Statement shared.'
          : action === 'cancelled'
            ? 'Sharing cancelled.'
            : 'File sharing is unavailable. PDF downloaded instead.'
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : 'Could not share or download the PDF.'
      );
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    if (!statement || !current || busy) return;
    try {
      await navigator.clipboard.writeText(
        statementShortText(statement, current.party.name, current.business.name)
      );
      setNotice('Statement summary copied.');
    } catch {
      setSummaryOpen(true);
      setNotice(
        'Clipboard access is unavailable. Select and copy the summary below.'
      );
    }
  }
  const periodLabel =
    statement?.period.mode === 'range'
      ? `${dmy(statement.period.from)} to ${dmy(statement.period.to)} (inclusive)`
      : 'All time';
  return (
    <Shell title="Statement of account" back={back}>
      <div className="section-intro">
        <div>
          <p className="eyebrow">
            {kind === 'customer' ? 'CUSTOMER' : 'SUPPLIER'} STATEMENT
          </p>
          <h2>{current?.party.name ?? 'Statement of account'}</h2>
        </div>
        <Link href={back}>Back to ledger</Link>
      </div>
      {loadError && (
        <div className="card">
          <p className="bad" role="alert">
            Could not load statement: {loadError}
          </p>
          <button
            className="alt"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {!current && !loadError && (
        <p role="status" className="muted">
          Loading complete account history...
        </p>
      )}
      {current && (
        <>
          {!current.priorAvailable && <PriorSchemaNotice />}
          <UnlinkedBillsWarning kind={kind} name={current.party.name} />
          <section
            className="statement-controls"
            aria-label="Statement options"
          >
            <div>
              <label htmlFor="statement-period">Period</label>
              <select
                id="statement-period"
                disabled={busy}
                value={mode}
                onChange={(event) =>
                  setMode(event.target.value as 'all-time' | 'range')
                }
              >
                <option value="all-time">All time</option>
                <option value="range">Date range</option>
              </select>
            </div>
            {mode === 'range' && (
              <>
                <div>
                  <label htmlFor="statement-from">From</label>
                  <input
                    id="statement-from"
                    type="date"
                    value={from}
                    disabled={busy}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="statement-to">To</label>
                  <input
                    id="statement-to"
                    type="date"
                    value={to}
                    disabled={busy}
                    onChange={(event) => setTo(event.target.value)}
                  />
                </div>
              </>
            )}
            <div>
              <label htmlFor="statement-filter">Bills</label>
              <select
                id="statement-filter"
                disabled={busy}
                value={filter}
                onChange={(event) =>
                  setFilter(event.target.value as 'all' | 'unpaid')
                }
              >
                <option value="all">All bills</option>
                <option value="unpaid">Unpaid only</option>
              </select>
            </div>
          </section>
          {result.error && (
            <p className="bad" role="alert">
              {result.error}
            </p>
          )}
          <div className="statement-actions">
            <button
              disabled={!file || busy}
              onClick={() => {
                if (file) {
                  downloadStatementFile(file);
                  setNotice('PDF downloaded.');
                }
              }}
            >
              Download PDF
            </button>
            <button
              className="alt"
              disabled={!file || busy}
              onClick={() => void share()}
            >
              {busy ? 'Sharing...' : 'Share'}
            </button>
            <button
              className="alt"
              disabled={!statement || busy}
              onClick={() => void copy()}
            >
              Copy short text
            </button>
          </div>
          {statement && !file && !preparationError && (
            <p className="muted small" role="status">
              Preparing PDF...
            </p>
          )}
          {preparationError && (
            <p className="bad" role="alert">
              Could not prepare PDF: {preparationError}{' '}
              <button
                className="alt small"
                onClick={() => setPdfAttempt((value) => value + 1)}
              >
                Retry PDF
              </button>
            </p>
          )}
          {notice && (
            <p role="status" className="small">
              {notice}
            </p>
          )}
          {statement && (
            <>
              <article
                className="statement-preview"
                aria-label="Statement preview"
              >
                <header>
                  <p className="eyebrow">STATEMENT OF ACCOUNT</p>
                  <div className="statement-parties">
                    <div>
                      <h2>{current.business.name}</h2>
                      <p>
                        {current.business.address1}
                        <br />
                        {current.business.address2}
                      </p>
                      <p>
                        GSTIN: {current.business.gstin || '-'}
                        <br />
                        PAN: {current.business.pan || '-'}
                      </p>
                    </div>
                    <div>
                      <strong>Bank details</strong>
                      <p>
                        {current.business.bank_name || '-'}
                        <br />
                        A/C: {current.business.bank_account || '-'}
                        <br />
                        IFSC: {current.business.bank_ifsc || '-'}
                      </p>
                    </div>
                  </div>
                  <div className="statement-parties">
                    <div>
                      <strong>{current.party.name}</strong>
                      <p>
                        {current.party.address1}
                        <br />
                        {current.party.address2}
                        <br />
                        GSTIN: {current.party.gstin || '-'}
                      </p>
                      {current.party.phone && (
                        <p>Phone: {current.party.phone}</p>
                      )}
                    </div>
                    <div>
                      <strong>{periodLabel}</strong>
                      <p>
                        {filter === 'unpaid'
                          ? 'Unpaid rows only; account totals include settled bills.'
                          : 'All account activity in the period.'}
                      </p>
                    </div>
                  </div>
                </header>
                <dl className="statement-totals">
                  <div>
                    <dt>Brought forward</dt>
                    <dd>{money(statement.broughtForwardPaise)}</dd>
                  </div>
                  <div>
                    <dt>Bills in period</dt>
                    <dd>{money(statement.totals.billedPaise)}</dd>
                  </div>
                  <div>
                    <dt>
                      {kind === 'customer' ? 'Received' : 'Paid'} in period
                    </dt>
                    <dd>{money(statement.totals.paymentsPaise)}</dd>
                  </div>
                  <div>
                    <dt>
                      {statement.closingBalancePaise < 0
                        ? 'Closing credit'
                        : 'Outstanding'}
                    </dt>
                    <dd>{money(statement.closingBalancePaise)}</dd>
                  </div>
                </dl>
                <div
                  className="statement-table-scroll"
                  role="region"
                  aria-label="Bill-wise statement"
                  tabIndex={0}
                >
                  <table className="statement-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Bill / payment</th>
                        <th>Billed</th>
                        <th>{kind === 'customer' ? 'Received' : 'Paid'}</th>
                        <th>Bill due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {statement.rows.map((row) => {
                        const balance = row.totalPaise - row.paidBeforePaise;
                        let paymentBalance = balance;
                        const reference =
                          row.type === 'prior'
                            ? 'Prior balance'
                            : `Bill #${row.number}`;
                        return (
                          <Fragment key={`${row.type}:${row.id}`}>
                            <tr>
                              <td>{row.date ? dmy(row.date) : '-'}</td>
                              <th scope="row">
                                {row.type === 'bill' ? (
                                  <Link
                                    href={`/${kind === 'customer' ? 'bills' : 'purchase-bills'}/${row.id}`}
                                  >
                                    {reference}
                                  </Link>
                                ) : (
                                  reference
                                )}
                                {row.broughtForward && (
                                  <small>
                                    Brought forward. Original{' '}
                                    {money(row.totalPaise)}; paid before{' '}
                                    {money(row.paidBeforePaise)}
                                  </small>
                                )}
                              </th>
                              <td>{money(row.billedPaise)}</td>
                              <td>-</td>
                              <td>{money(balance)}</td>
                            </tr>
                            {row.payments.map((payment) => {
                              paymentBalance -= payment.amountPaise;
                              return (
                                <tr
                                  className="statement-payment"
                                  key={payment.id}
                                >
                                  <td>{dmy(payment.date)}</td>
                                  <td>
                                    <span>Payment - {reference}</span>
                                    <small>
                                      {payment.method}
                                      {payment.note ? ` · ${payment.note}` : ''}
                                    </small>
                                  </td>
                                  <td>-</td>
                                  <td>{money(payment.amountPaise)}</td>
                                  <td>{money(paymentBalance)}</td>
                                </tr>
                              );
                            })}
                          </Fragment>
                        );
                      })}
                      {!statement.rows.length && (
                        <tr>
                          <td colSpan={5}>
                            {filter === 'unpaid'
                              ? 'No unpaid rows for this period.'
                              : 'No transactions for this period.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="small">
                  <strong>
                    {statement.closingBalancePaise < 0
                      ? 'Credit balance'
                      : 'Outstanding'}{' '}
                    in words:
                  </strong>{' '}
                  {statementAmountInWords(statement.closingBalancePaise)}
                </p>
                <p className="muted small">
                  Brought-forward rows are context and are not billed again.
                  Bill due is per bill, not a running account balance. Only
                  linked bills and prior balance payments are included.
                </p>
                <footer>Statement of account, not a tax invoice</footer>
              </article>
              <details
                className="statement-short-text"
                open={summaryOpen}
                onToggle={(event) => setSummaryOpen(event.currentTarget.open)}
              >
                <summary>Short text summary</summary>
                <textarea
                  aria-label="Short text summary"
                  readOnly
                  rows={10}
                  value={statementShortText(
                    statement,
                    current.party.name,
                    current.business.name
                  )}
                />
              </details>
            </>
          )}
        </>
      )}
    </Shell>
  );
}
