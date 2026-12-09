# Database design

Source of truth: `supabase/migrations/`. This page explains the model and why it looks the way it does.

## Shape

```
business (1 row)                 parties ──< party_aliases
  next_invoice_no                  │  kind: customer | supplier | both
                                   │
        ┌──────────────────────────┴───────────────┐
        │ customer_id (set null)                   │ supplier_id (set null)
   sales_invoices ──< sales_invoice_lines     purchase_bills ──< purchase_bill_lines
        │ import_batch_id                           │               │
   import_batches                                   │               │ product_id (set null)
                                                    │               ▼
   products ──< product_aliases   ◄─────────────────┴──────── (lines point to products)
        ▲
        │ product_id (RESTRICT: history can't be orphaned)
   stock_movements   (append-only ledger, stock = SUM(qty_delta))

   9 read-only views (v_*) feed Ask Supra. Nothing else is readable by the chat role.
```

| Table | Holds | Key rules |
| --- | --- | --- |
| `business` | The seller on every invoice, invoice counter | Exactly one row (`id = 1`) |
| `parties` | Customers and suppliers | Name unique ignoring case and spaces |
| `party_aliases` | Other spellings of a party | Alias unique; used by lookups and the old-bill import |
| `products` | Catalog with default `rate` and `gst` | Name unique; no stock column |
| `product_aliases` | Other names of a product | Unique per product |
| `sales_invoices` | One row per bill | Number unique **per financial year**; `total = subtotal + cgst + sgst + round_off` |
| `sales_invoice_lines` | Items on a bill | `total = amount + cgst + sgst`; position unique per bill |
| `purchase_bills` / `_lines` | Supplier bills | Supplier + their bill number unique |
| `stock_movements` | Every stock change | Never updated or deleted; `qty_delta <> 0` |
| `import_batches` | One row per old-bill import run | Lets an import be audited |

## What every bill stores

| Group | Columns | Why |
| --- | --- | --- |
| Identity | `invoice_no`, `invoice_date`, `financial_year` (generated, April to March) | Numbers repeat across years, so uniqueness is `(financial_year, invoice_no)` |
| References | `challan_no`, `po_no` | Printed on the invoice |
| Customer snapshot | `customer_name`, `customer_gstin`, `customer_address1/2`, plus `customer_id` link | The snapshot is what was printed and never changes. The link only powers reports by customer |
| Money | `subtotal`, `cgst`, `sgst`, `round_off`, `total` | Stored, not recomputed, and the database checks they add up |
| Status | `status` final or cancelled | Cancelled bills stay visible and are excluded from totals |
| Provenance | `source` (`app` or `excel_import`), `source_file`, `import_warning`, `import_batch_id` | Tells old imported bills from app bills and flags anything to double-check |
| Lines | `description`, `hsn`, `gst`, `qty`, `rate`, `amount`, `cgst`, `sgst`, `total`, optional `product_id` | Each line keeps its own rate and GST; the catalog rate is only a default |

## Rules worth knowing

- **Writes go through functions.** `create_invoice`, `update_invoice`, `cancel_invoice`, `delete_invoice`, `confirm_purchase_bill`, `delete_purchase_bill`, `adjust_stock`, `clear_product_stock`, `remove_product`. The app has no direct write access to bills or stock.
- **Gap-free numbering.** `create_invoice` locks the business row, takes the next number and skips any number already used in that financial year.
- **Stock** only applies to products with `track_stock = true`. Selling more than is in stock is refused. Cancel/delete/edit write opposite ledger rows instead of changing history.
- **Old (imported) bills never touch stock**, including when edited, cancelled or deleted, because they were never part of the ledger.
- **Rounding** is identical in the app (`lib/money.ts`), the database functions and the import parser: amount = round(qty x rate, 2); CGST = SGST = round(amount x GST% / 200, 2); total rounded to a whole rupee, difference stored as `round_off`.
- **Ask Supra safety** has four layers: the TypeScript guard, text checks inside `chat_run_sql`, execution as the `chat_reader` role (views only, no tables), 3 s timeout and 200 rows.

## Old bills

```
oldbills/*.xlsx  ──npm run import:extract──►  private-data/out/bills.json + import-report.csv + customers-found.csv
                                                      │  (read the report; fix or drop bad sheets)
                                                      ▼
                          npm run import:load ──► import_sales_invoices()  (service role only)
```

What the parser reads from each invoice sheet (found by labels, not fixed cells): invoice number, date, challan, PO, buyer name, two address lines, GSTIN, and each item row (description, HSN, GST %, quantity, rate). It then **recomputes** every amount with the app's formulas and compares with what was printed; any difference becomes a warning on that bill (`import_warning`, shown as a "Check" badge) and the recomputed figure is stored so the database checks hold.

Behaviour you can rely on:

- Safe to re-run: bills already imported are skipped (`--replace` overwrites earlier *imported* bills only). A bill created in the app is never overwritten.
- A bill the database rejects fails alone; the rest still load, and the failures are listed.
- Customers are matched by exact name or alias (case-insensitive). Unmatched names are listed, the bill keeps the printed name and shows normally, and after you add the customer or an alias, `npm run import:load -- --relink` links them.
- Items not in the product list are kept as typed. Duplicate invoice numbers inside the files are reported and the later copy is left out.

In the app: **Bills** shows Year > Month folders, with counts and totals, a search box (customer, number or `2025-06`), and an "Imported" tag on old bills.

## What changed compared with the lost database

| Change | Reason |
| --- | --- |
| Invoice number unique per financial year, plus generated `financial_year` | A new April-March year can reuse numbers; also needed for 200 old bills |
| `party_aliases` table, `find_party` searches aliases | Old bills spell names differently (K'Sagar x5, Stationary/Stationery) |
| `import_batches`, `sales_invoices.import_batch_id` | Audit and undo for imports |
| `chat_reader` can read only the 9 views (no table policies) | The old setup also granted table access, which contradicted the documented design |
| Dropped legacy `parties.address` | Only `address1`/`address2` are used; the old bill page read a column that did not exist |
| Functions are locked to `authenticated` explicitly; anon has nothing | Supabase's default grants everything to anon |
| `import_sales_invoices` is service-role only | Bulk import must not be callable from the browser |

Not changed: the table and column names the app uses, all RPC names and arguments, the nine view names, every view column the app, the chat route and the chat test fixtures reference (checked by running all of them against the new database), and the bill/purchase/stock flows.

## Ledger reads

The customer and supplier ledger lists and details use `lib/load-pages.ts` to read all pages, ordered with a unique ID as the final sort key. Payment collections are paginated independently instead of relying on embedded relation limits. Read failures are shown to the user rather than accepting a partial collection. Every collection, including prior-balance payments, uses the authenticated SELECT grants and RLS policies.

Customer received totals count payments only when the associated sales invoice is `final`, even if a cancelled invoice retains payment history. Amounts are summed in integer paise and converted to rupees for display. Prior receivables increase total receivable; dated prior receipts increase received and reduce outstanding. Supplier totals include confirmed purchase bills, prior payables, and their respective payments.

## Prior balance payments

Migration: `20261209000034_prior_balance_payments.sql` (apply through the normal migration process; never run smoke tests on a live database).

- `parties.opening_receivable` and new `parties.opening_payable numeric(14,2) not null default 0` store the original carried balances, not their diminishing remainder.
- `customer_prior_payments` and `supplier_prior_payments` store `id`, `party_id` (party FK, cascade delete), positive two-decimal `amount`, `method`, `paid_on`, optional `note`, and `created_at`. Each has a party/date index, RLS, and authenticated SELECT only. Direct API writes and anonymous access are denied.
- RPCs `record_customer_prior_payment`, `update_customer_prior_payment`, `delete_customer_prior_payment` and the three matching `supplier` RPCs mirror bill-payment CRUD. Record takes `p_party_id`; update/delete take `p_payment_id`. Record/update take `p_amount`, `p_method`, `p_paid_on`, and optional `p_note`. Each RPC explicitly grants EXECUTE only to authenticated staff and checks sign-in.
- Record/update reject non-finite or nonpositive amounts (after rounding), blank methods, missing dates, and amounts above the remaining prior balance. Updates exclude their own old amount from the sum. Every payment writer locks its party first to serialize payments and balance edits; deleting releases that amount for a future payment. A party trigger prevents reducing either balance below its recorded prior payments.
- Both ledger detail pages allow editing the carried balance and recording, correcting, or deleting dated payments. Lists and details include prior payments in received/paid and outstanding, summing in paise. All suppliers are listed so a prior payable can be entered even without purchase bills. Bill payments remain separate; prior payments do not alter sales, purchases, stock, or invoice PDFs.
- The Payments overview still reports bill payments only, as its on-page explanation states. Prior-balance payments are shown in the customer and supplier ledgers.
- `npm run db:backup` includes both prior-payment tables and the existing bill-payment tables. The SQL smoke suite covers both directions, settlement/overpayment, edits/deletes, validation, grants, RLS, sign-in, and the balance-edit guard.

## Statement model

`buildStatement` in `lib/statement.ts` takes one normalized input: `kind` (customer/supplier), `bills` (id, number, date, total, status, nested payments), optional `openingBalance`, `priorPayments`, `period` (all-time or inclusive from/to range), and `filter` (all/unpaid). Inputs are decimal rupee amounts; every monetary output has a `Paise` suffix and is a safe integer. Decimal amounts round individually, half up, without floating-point multiplication. Invalid dates/amounts and unsafe totals fail explicitly. The function has no I/O, clock dependency, or input mutation.

Customer statements use final sales bills; supplier statements use confirmed purchases. Callers supply a single party's complete, paginated history, normalized from the existing bill/payment columns. The opening balance is the original carried amount, and prior payments remain separate from bill payments.

For all-time, brought-forward is the original prior balance. For a date range, it also includes bills before the start date and subtracts payments before that date. Period bill/payment totals include only activity through the inclusive end date; later payments never settle an earlier statement. Older bills with an outstanding brought-forward amount or a payment in the period appear for context with zero billed movement, so late payments stay under their original bill without double charging. Older fully settled bills with no period activity are omitted. Prior balance rows use the same treatment. Rows and nested payments are sorted deterministically.

The unpaid filter hides rows whose closing balance is zero or a credit, evaluated at the selected end date. Account totals remain unfiltered: `closingBalancePaise = broughtForwardPaise + totals.billedPaise - totals.paymentsPaise`. Credit balances remain negative. PDFs must explain the unpaid filter so hidden settled rows are not mistaken for missing transactions. No schema migration is required for statement calculation.

## Statement PDF

`lib/statement-pdf.ts` exports `buildStatementDoc(statement, party, business)` (jsPDF document) and `buildStatementPdf(...)` (PDF Blob), following the invoice renderer's async dynamic imports. Pass the result of `buildStatement`, a party with name/GSTIN/address1/address2, and the existing `Business` type. This library does not fetch data or add new ledger UI actions.

The A4 layout uses Helvetica, black rules, wrapped business/bank/party blocks, period/filter context, bill rows with indented dated payment lines, brought-forward and period totals, closing outstanding or credit, and exact paise in Indian-number words. Earlier bills are labelled brought-forward and never charged a second time. Payments carry their bill reference so they remain identifiable across page breaks. The table header repeats, continuation pages identify the business/party/period, and every page has its final page number and the footer `Statement of account, not a tax invoice`. Currency is printed as `Rs.`; rupee symbols in supplied text are replaced too. The existing invoice template in `lib/pdf.ts` is unchanged.

`tests/statement-pdf.test.ts` parses actual generated PDFs to check content, paise words, empty/unpaid scope, long-detail wrapping, multipage table headers, page numbers, and text bounds including footer clearance.

## Statement pages and delivery

`/customer-bills/[id]/statement` and `/supplier-ledger/[id]/statement` are reached from the Statement button on each ledger detail. A shared page loads the party, business, every page of eligible linked bills, bill payments, and prior payments. It supports all-time/inclusive date range and all/unpaid filters, with an HTML preview using the same statement result as the PDF. Invalid options and incomplete reads disable exports. No new migration is required for these pages; migration `20261209000034_prior_balance_payments.sql` from Phase 1 must already be applied.

The PDF is prepared when options change, and an older result is never used for new options. Share passes the prepared PDF File to `navigator.share` directly from the click. Missing/unsupported/rejected file sharing downloads the file instead; user cancellation does not force a download. Native file sharing and clipboard support depend on the browser and secure context. Copy short text includes period, totals, filter scope, linked-only scope, and the non-invoice disclaimer; a selectable text summary is available when clipboard access fails.

Both ledger details and statement pages check all pages of unlinked final sales bills (`customer_id is null`) or confirmed purchase bills (`supplier_id is null`). Same-name matching ignores case and repeated/outer whitespace and treats wildcard characters literally. Matching bills are shown as a warning with review links and remain excluded from totals: no automatic relinking or write occurs. Different names and aliases are not inferred. This check can scan many unlinked records; offset pagination is complete for a stable dataset but is not a database snapshot during concurrent edits.

The customer form now reads/writes the existing `parties.phone` column. The supplier form retains its phone field with the same shared type and telephone input semantics. Phone is optional; existing records and international formatting are preserved. Sales, purchase, inventory writes and `lib/pdf.ts` are unchanged.

## Compatibility before the prior-balance migration

If PostgREST reports a missing `customer_prior_payments` or `supplier_prior_payments` relation (PGRST205/42P01), legacy ledger lists/details continue reading bills and bill payments with a visible database-update notice. Their totals are explicitly provisional. Prior-payment controls and complete statement generation/export are unavailable until the migration/schema cache is ready. Party reads tolerate the absent `opening_payable` column on the old schema, and suppliers are marked unavailable if it is missing. Other read, authentication, and permission errors still fail normally. Error codes survive pagination so these cases are not confused with an empty payment history. This compatibility path does not apply SQL or alter the migration files.
