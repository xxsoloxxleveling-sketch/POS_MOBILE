# Mobile Spare Parts POS — Agent Instructions

## Project purpose

This is an offline-first desktop POS, inventory, repair, customer-credit, purchasing, expense, and reporting application for a mobile spare-parts shop.

The target architecture is React, TypeScript, Vite, Tauri v2, Rust, and SQLite.

Read docs/PRODUCT_SPEC.md and docs/ARCHITECTURE.md before changing core architecture or financial behavior.

## Working method
* Inspect relevant files before editing them.
* Keep each task limited to the requested implementation batch.
* Do not start a later phase unless explicitly requested.
* Preserve existing working behavior unless the task requires changing it.
* Do not leave active-looking controls that perform no action.
* Do not introduce mock financial or inventory data into production paths.
* Do not use random values for receipts, dashboards, transactions, or reports.
* Make small, reviewable changes.
* Do not silently ignore errors.
* State assumptions in the completion report.

## Required checks

After frontend changes, run:

```bash
npm run lint
npm test -- --run
npm run build
```

After Rust or Tauri changes, also run:

```bash
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test
npm run tauri:build
```

If a command is unavailable because its script has not been created yet, add the appropriate script when it is part of the current task. Otherwise report it honestly.

## Financial safety
* Store money as integer minor units, never floating-point values.
* Historical sale and repair lines must retain cost and price snapshots.
* Collection of customer credit is not new revenue.
* Completed financial transactions must be reversed, voided, or refunded rather than silently edited.
* Financial totals must be calculated consistently and tested.
* React components must not be authoritative calculators of financial records.

## Inventory safety
* React components must never directly change stock quantities.
* Every stock change must create an auditable stock movement.
* Purchases, sales, returns, repair consumption, reversals, and adjustments must be transactional.
* Re-read inventory at checkout before committing a sale.
* Do not allow partial completion of a stock or financial transaction.

## Database rules
* Use versioned, forward-only migrations.
* Never modify an already-released migration.
* Enable SQLite foreign-key enforcement.
* Use foreign keys, unique constraints, checks, and appropriate indexes.
* Test migrations against a new temporary database.
* Business-critical writes must be executed inside backend database transactions.
* Do not expose unrestricted arbitrary SQL to the frontend.

## Frontend rules
* Preserve the premium dark retail-terminal identity.
* Prioritize speed, keyboard operation, legibility, and touch targets.
* Support loading, empty, error, offline, busy, disabled, and success states.
* Use reusable design-system components rather than duplicated page-specific controls.
* Maintain visible focus styles and accessible names.
* Respect reduced-motion preferences.
* Avoid unnecessary glow, blur, and large animated page transitions.
* Target 1280×720 desktop use and common tablet widths.

## Testing expectations

Add or update tests for changed behavior.

Important workflows include:

* Purchase receipt and weighted cost
* Sale completion and rollback
* Split payment
* Credit sale and partial repayment
* Customer and supplier returns
* Repair-part consumption and reversal
* Expense creation
* Recurring-expense idempotency
* Backup and restore validation

## Completion report

End each implementation task with:

* Work completed
* Files changed
* Database migrations created
* Dependencies added or removed
* Commands executed
* Lint, test, and build results
* Remaining placeholders
* Known defects
* Recommended next task
