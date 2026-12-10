'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import Shell from '@/components/Shell';
import PriorSchemaNotice from '@/components/PriorSchemaNotice';
import UnlinkedBillsWarning from '@/components/UnlinkedBillsWarning';
import { sb } from '@/lib/supabase';
import { businessDate } from '@/lib/dates';
import StatementPreview from '@/components/StatementPreview';
import { buildStatementView, STATEMENT_WORDING } from '@/lib/statement-view';
import { buildStatement, type Statement } from '@/lib/statement';
import { loadStatementData, type StatementData } from '@/lib/statement-data';
import { buildStatementViewDoc } from '@/lib/statement-pdf';
import {
  downloadStatementFile,
  openStatementFile,
  statementFilename,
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
  const [shareSupported, setShareSupported] = useState(false);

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
  const view = useMemo(
    () =>
      statement && current
        ? buildStatementView(statement, current.party, current.business)
        : null,
    [statement, current]
  );
  const file = artifact?.statement === statement ? artifact.file : null;
  const preparationError =
    pdfError?.statement === statement ? pdfError.message : '';
  useEffect(() => {
    let active = true;
    setNotice('');
    if (!statement || !current || !view) return;
    // Prepare ahead of the Share tap to preserve the browser's user activation.
    buildStatementViewDoc(view)
      .then((doc) => doc.output('blob'))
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
  }, [statement, current, view, pdfAttempt]);

  useEffect(() => {
    try {
      setShareSupported(
        !!file &&
          typeof navigator.share === 'function' &&
          (typeof navigator.canShare !== 'function' ||
            navigator.canShare({ files: [file] }))
      );
    } catch {
      setShareSupported(false);
    }
  }, [file]);
  function focusPreview() {
    const preview = document.getElementById('statement-preview');
    preview?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth',
      block: 'start',
    });
    preview?.focus({ preventScroll: true });
    setNotice('Your browser blocked the PDF tab. The preview is shown below.');
  }
  async function share() {
    if (!file || !view || busy || !shareSupported) return;
    setBusy(true);
    setNotice('');
    try {
      await navigator.share({ files: [file], title: view.wording.title });
      setNotice('Statement shared.');
    } catch (error) {
      setNotice(
        error instanceof Error && error.name === 'AbortError'
          ? 'Sharing cancelled.'
          : 'Could not share this file. Use View PDF or Download.'
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell title="Statement of account" back={back}>
      <div className="section-intro">
        <div>
          <p className="eyebrow">{STATEMENT_WORDING[kind].title}</p>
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
                if (file) openStatementFile(file, focusPreview);
              }}
            >
              View PDF
            </button>
            {shareSupported && (
              <button
                className="alt"
                disabled={!file || busy}
                onClick={() => void share()}
              >
                {busy ? 'Sharing...' : 'Share'}
              </button>
            )}
            <button
              className="alt"
              disabled={!file || busy}
              onClick={() => {
                if (file) {
                  downloadStatementFile(file);
                  setNotice('PDF downloaded.');
                }
              }}
            >
              Download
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
          {view && <StatementPreview view={view} />}
        </>
      )}
    </Shell>
  );
}
