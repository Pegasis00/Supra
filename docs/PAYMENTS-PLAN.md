# Payments section

## Layout and interaction

Add Payments to desktop/mobile navigation and overview shortcuts. Lead with all-time totals for final sales, receipts, confirmed purchases and supplier payments. Show outstanding customer and supplier balances separately. Highlight net money received, calculated as recorded customer receipts minus recorded supplier payments. This is a movement total from bill payments; opening cash, operating expenses and opening ledger balances are outside its scope.

Below the summary, provide All / Received / Paid selection and search by party, bill number, date, method or note. Group history by calendar year, month and payment date, newest first. Expand the latest year/month initially; search expands matching groups. Each record shows direction, amount, party, bill link, method and optional note. Month/year headers show received, paid and net for the visible records.

## Data and safeguards

Use the existing sales_invoices, purchase_bills, invoice_payments and purchase_bill_payments tables under current authenticated read policies. Paginate every source; do not rely on nested payment arrays or fixed row caps for financial totals. Join payments to bill IDs in memory and include final sales and confirmed purchases, matching current active-bill summaries. Cancelled/draft bills and their payments are excluded. Group by paid_on, never invoice date. Aggregate amounts in paise.

All-time summaries remain independent of history filters and say so. Hide totals when loading fails rather than showing partial totals. Provide retry and empty/no-match states. Payment creation/editing remains in the customer and supplier ledgers.

## Validation

Test split payments, older bills paid in a newer month, cancelled/draft exclusions, decimal addition, duplicate display numbers across suppliers, negative net movement and empty datasets. Browser-check month expansion, search, navigation, hover contrast and mobile wrapping with mocked data. Run the existing tests, type checking and production build.

## Implemented verification

- All 33 tests pass. TypeScript (including unused-local/parameter checks) and production build pass.
- Browser fixtures verify summary amounts, payment-date search, Received/Paid filtering, bill-specific links, collapsible years, and unchanged all-time totals while filtering.
- No horizontal page overflow at 320, 390, 768 or 1440px with the test records; mobile layout visually inspected.
- Sales bill month headers and payment group headers retain dark text when hovered over their light backgrounds.
- A 1,001-record fixture verifies the second page is fetched for bills and payments and included in totals.
- A failed source hides the financial summary, shows the failure, and successfully retries into an empty state.

These are local checks with intercepted database responses. No production records were changed. Account-specific live data and payment authoring remain subject to acceptance testing.
