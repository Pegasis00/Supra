import Link from 'next/link';
import {
  STATEMENT_TABLE_WIDTHS,
  type StatementView,
} from '@/lib/statement-view';

export default function StatementPreview({ view }: { view: StatementView }) {
  return (
    <article
      className="statement-preview"
      id="statement-preview"
      aria-label="Statement preview"
      tabIndex={-1}
    >
      <header className="statement-document-head">
        <div>
          <h2>{view.businessName}</h2>
          <div className="statement-detail-lines">
            {view.businessDetails.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </div>
        </div>
        <div className="statement-document-meta">
          <h3>{view.wording.title}</h3>
          <p>{view.asOn}</p>
          <p>{view.period}</p>
          {view.scope && <p className="statement-scope">{view.scope}</p>}
        </div>
      </header>
      <section className="statement-account-band">
        <div className="statement-billed-to">
          <p className="statement-label">{view.wording.party}</p>
          <h3>{view.partyName}</h3>
          <div className="statement-detail-lines">
            {view.partyDetails.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </div>
        </div>
        <dl className="statement-summary">
          {view.summary.map((card) => (
            <div
              className={card.emphasis ? 'statement-summary-focus' : ''}
              key={card.label}
            >
              <dt>{card.label}</dt>
              <dd>{card.amount}</dd>
              {card.note && <small>{card.note}</small>}
            </div>
          ))}
        </dl>
      </section>
      <table className="statement-bill-table" aria-label="Bill-wise statement">
        <colgroup>
          {STATEMENT_TABLE_WIDTHS.map((width, index) => (
            <col key={index} style={{ width: (width / 180) * 100 + '%' }} />
          ))}
        </colgroup>
        <thead>
          <tr className="statement-table-head">
            {view.columns.map((label) => (
              <th scope="col" key={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        {view.rows.map((row) => (
          <tbody className="statement-bill" key={row.key}>
            <tr className="statement-bill-line">
              <th scope="row" data-label={view.columns[0]}>
                {row.href ? (
                  <Link href={row.href}>{row.reference}</Link>
                ) : (
                  <strong>{row.reference}</strong>
                )}
              </th>
              <td data-label={view.columns[1]}>{row.date}</td>
              <td className="statement-money" data-label={view.columns[2]}>
                {row.amount}
              </td>
              <td className="statement-money" data-label={view.columns[3]}>
                {row.received}
              </td>
              <td className="statement-money" data-label={view.columns[4]}>
                {row.balance}
              </td>
              <td data-label={view.columns[5]}>
                <span
                  className={`statement-status statement-status-${row.tone}`}
                >
                  {row.status}
                </span>
              </td>
            </tr>
            {row.context && (
              <tr className="statement-context-line">
                <td colSpan={6}>{row.context}</td>
              </tr>
            )}
            {row.payments.map((payment) => (
              <tr className="statement-payment-line" key={payment.id}>
                <td colSpan={3}>{payment.label}</td>
                <td className="statement-money">{payment.amount}</td>
                <td colSpan={2} aria-hidden="true" />
              </tr>
            ))}
          </tbody>
        ))}
        {!view.rows.length && (
          <tbody>
            <tr>
              <td colSpan={6} className="statement-empty">
                {view.empty}
              </td>
            </tr>
          </tbody>
        )}
        <tfoot>
          {view.broughtForward && (
            <tr className="statement-forward">
              <th colSpan={4}>{view.broughtForward.label}</th>
              <td className="statement-money">{view.broughtForward.amount}</td>
              <td />
            </tr>
          )}
          <tr className="statement-totals-row">
            <th colSpan={2}>{view.totals.label}</th>
            <td className="statement-money" data-label={view.columns[2]}>
              {view.totals.amount}
            </td>
            <td className="statement-money" data-label={view.columns[3]}>
              {view.totals.received}
            </td>
            <td className="statement-money" data-label={view.columns[4]}>
              {view.totals.balance}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
      {view.words && (
        <div className="statement-words">
          <strong>{view.words.label}</strong>
          <p>{view.words.text}</p>
        </div>
      )}
      <footer className="statement-document-footer">
        <span>{view.bank}</span>
        <span>{view.footer}</span>
        <small>{view.disclaimer}</small>
      </footer>
    </article>
  );
}
