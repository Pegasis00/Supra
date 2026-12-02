# Mobile and reliability refinement

Branch: `refine/mobile-ui-cleanup`.

## Changes

- Render customer/product pickers at the document root so page animations cannot constrain fixed overlays. Size them against the visual viewport so search results have a scrollable area above the mobile keyboard.
- Use keyboard-accessible option buttons, Escape dismissal, focus trapping, and focus restoration. Search names and secondary details, without silently hiding results after the first 60.
- Improve shared wrapping, narrow dashboard columns, form input sizing, text contrast, button hover behavior, and sidebar scrolling on short desktop displays.
- Apply bottom action spacing and chat positioning to both new and edited bills.
- Share validation between bill creation and editing. Reject malformed numbers, invalid GST, negative rates, and incomplete item quantities before saving. Zero rates and fractional positive quantities remain valid.
- Recover the save/sign-in controls after thrown requests and show bill/catalog/inventory load failures instead of presenting them as empty results.
- Remove the unused dashboard balance component and its dedicated styles.
- Add React DOM types, a general test command, and a type-check command.

## Verification

- `npm run test`: 29 passing tests, including bill input regression coverage.
- `npm run typecheck` and TypeScript unused-local/parameter checks.
- `npm run build`: production compilation and route generation.
- Browser checks with intercepted Supabase responses: picker at 320, 390, 768 and 1280px; all 75 customer options reachable; secondary-detail search; Escape dismissal; long-name wrapping; scrollable results.
- At 320px, no page-level horizontal overflow on overview, customers, products, suppliers, inventory, bills, customer ledger, supplier ledger, product bills, dashboard, purchases and settings with the supplied test fixtures.

Browser checks used synthetic data and did not save business records. Physical-device keyboard behavior and live Supabase invoice/PDF/payment workflows still need device/account acceptance testing. These checks do not establish that every possible record or workflow is defect-free.
