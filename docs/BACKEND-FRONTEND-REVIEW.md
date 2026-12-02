# Backend, frontend and Ask Supra review

Work remains on `refine/mobile-ui-cleanup`. This is a review of high-impact paths, not certification that every possible workflow is bug-free.

## Confirmed problems addressed

- **RAG bill shortcut:** previously matched bill numbers inside other questions (including payment questions), chose the most recent matching financial year, and missed short bill numbers. It now accepts only complete simple details requests, clarifies repeated financial years, validates IDs, and reports capped item lists.
- **RAG product ambiguity:** previously selected the first fuzzy product match as fact. Exact names/unique aliases can use the stock shortcut; fuzzy variants require confirmation. Untracked stock is explicitly unavailable.
- **RAG evidence:** the first model request requires a tool; ungrounded replies without a successful lookup are rejected. Tool previews expose counts, omitted rows and the database cap. Purchase evidence links now open purchase bills.
- **RAG boundaries:** malformed JSON bodies, provider failures, cancelled requests, timeouts and length-limited answers have explicit handling. Schema metadata expires after five minutes. Application SQL checks now also reject operations already forbidden by the database guard.
- **Chat frontend:** duplicate submissions are blocked synchronously; truncated streams are shown as interrupted rather than complete. Requests abort on unmount/timeout. Simple bill/stock lookups remain available without a model key.
- **Purchase extraction:** pure normalisation/parsing is testable independently of PDF rendering. Impossible dates become missing values for review. Explicit currency discounts are converted using quantity/rate rather than misread as percentages. Malformed multipart uploads return a client error.
- **Purchase/catalog input:** invalid/missing rates, non-finite quantities, out-of-range GST and discounts are rejected before saving. Numeric previews no longer propagate Infinity.
- **Supplier roles:** editing a dual-role party preserves its customer role. Removing an unused supplier role preserves the customer record.
- **Payment dates:** defaults use Asia/Kolkata rather than a UTC date that can be yesterday in India.
- **Dashboard:** a map replaces a bill-array scan for every sales line, avoiding repeated quadratic lookup work.
- **Duplicate code:** legacy agency-ledger URLs redirect to the maintained supplier-ledger screens. Old prompt/context implementations and redundant error bookkeeping were removed; parsing and validation now live in focused shared modules.

## Context and cost changes

Run `npx tsx scripts/rag-context-benchmark.ts` for the offline comparison with commit `f829243`.

| Budget | Before | After |
| --- | ---: | ---: |
| System prompt characters | 4,205 | 2,230 (47% smaller) |
| History characters, maximum | 6,400 | 1,600 |
| Tool result characters, maximum | 12,000 | 6,000 |
| Preview rows | 40 | 30 |
| Response token limit per call | 900 | 700 |

Schema compaction retains approved view columns, types and semantic comments while removing JSON scaffolding and null metadata. A representative schema fixture shrinks from 347 to 175 characters. This is not a measurement of the complete production schema.

These are character budgets and token limits, not measured invoice savings or model accuracy rates. Actual usage depends on the provider tokenizer, tool rounds and questions. Simple English bill details and exact product stock requests use no model calls. General questions retain the current configured model; no model pricing assumptions or provider change were introduced.

## Database safeguards prepared

`supabase/migrations/20261202000033_payment_edit_guards.sql`:

- Lock the parent bill before correcting a payment, matching payment creation's lock order. Re-read the payment under lock.
- Reject corrections on cancelled bills, non-finite/zero-rounded amounts and payments exceeding the bill balance.
- Prevent bill edits from reducing the total below payments already recorded.

The migration is **not applied to the live database**. PostgreSQL/Docker are unavailable in this workspace, so the rollback-only test `supabase/tests/payment_edit_guards.sql` has not been executed. Run it on a disposable migrated database before deploying this migration. Existing payment data is not rewritten by the migration.

## Validation and remaining limits

- Automated tests cover the real chat POST handler with intercepted Supabase/provider requests, SQL rejection, duplicate financial years, fuzzy product ambiguity, evidence previews, extraction and monetary input.
- Browser checks with mocked responses cover interrupted chat streams, duplicate submits, model-free lookup availability and legacy redirects.
- The supplier save browser path used a dual-role fixture. Confirmation of the supplier-removal test was rejected by automatic approval review because it could not establish mocked side effects; that confirmation was cancelled and the removal path was not verified in the browser.
- TypeScript unused-local/parameter checks and production compilation are included.
- No paid model evaluation, production-data modification or live database concurrency test was performed.
- The existing nine analytics views do not expose payment status/receipts or dated stock movements. Ask Supra now states those limits instead of deriving paid status from invoice totals. Those capabilities need separately designed analytics views and sandbox grants.
- Large-data pagination in older dashboard/catalog/ledger screens remains a separate review item; the new Payments page already paginates its sources. Do not treat older fixed row limits as complete financial reporting on datasets beyond those limits.
