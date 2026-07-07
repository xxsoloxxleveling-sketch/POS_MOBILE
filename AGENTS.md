# Mobile Spare Parts POS - Agent Instructions

## Project Purpose

This repository is for an offline-first desktop POS, inventory, repair, customer-credit, purchasing, expense, and reporting application for a mobile spare-parts and accessories shop.

Target architecture: React, TypeScript, Vite, Tauri v2, Rust backend commands, and SQLite as the local source of truth.

Before changing core architecture, database behavior, stock behavior, or financial behavior, read [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [docs/DATABASE_RULES.md](docs/DATABASE_RULES.md).

## Working Method

* Inspect relevant files before editing.
* Keep each task limited to the requested implementation batch.
* Do not start a later implementation phase unless explicitly requested.
* Preserve existing working behavior unless the task requires changing it.
* Make small, reviewable changes.
* Do not silently ignore errors.
* Do not leave active-looking controls that perform no action.
* Do not introduce fake financial, inventory, customer, supplier, repair, dashboard, receipt, transaction, or report data into production paths.
* Do not use random values for operational records, receipts, dashboards, transactions, reports, stock quantities, prices, or payment totals.
* State assumptions in the completion report.

## Required Checks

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

If a command is unavailable because its script has not been created yet, add the script only when it is part of the current task. Otherwise report the missing command honestly.

## Financial Safety

* Store money as integer minor units, never floating-point values.
* Historical sale, purchase, return, repair, and credit lines must retain cost and price snapshots.
* Collection of customer credit is not new revenue.
* Completed financial transactions must be reversed, voided, refunded, or adjusted through auditable records rather than silently edited.
* Financial totals must be calculated consistently in backend/domain logic and covered by tests.
* React components must not be authoritative calculators of financial records.

## Inventory Safety

* React components must never directly change stock quantities.
* Every stock change must create an auditable stock movement.
* Purchases, sales, returns, repair consumption, reversals, and adjustments must be transactional.
* Re-read inventory at checkout before committing a sale.
* Do not allow partial completion of a stock or financial transaction.

## Database Rules

* Use versioned, forward-only SQLite migrations.
* Never modify an already-released migration.
* Enable SQLite foreign-key enforcement for every connection.
* Use foreign keys, unique constraints, checks, and appropriate indexes.
* Test migrations against a new temporary database and upgrade paths when relevant.
* Business-critical writes must be executed inside backend database transactions.
* Do not expose unrestricted arbitrary SQL to the frontend.

## Frontend Rules

* Preserve the premium dark retail-terminal identity.
* Prioritize speed, keyboard operation, legibility, and touch targets.
* Support loading, empty, error, offline, busy, disabled, and success states.
* Use reusable design-system components rather than duplicated page-specific controls.
* Maintain visible focus styles and accessible names.
* Respect reduced-motion preferences.
* Avoid unnecessary glow, blur, and large animated page transitions.
* Target 1280x720 desktop counters and common tablet widths.

## Testing Expectations

Add or update tests for changed behavior. Important workflows include:

* Purchase receipt and weighted-average cost.
* Sale completion and rollback.
* Split payment.
* Credit sale and partial repayment.
* Customer and supplier returns.
* Repair-part consumption and reversal.
* Expense creation.
* Recurring-expense idempotency.
* Backup and restore validation.

## Completion Report

End each implementation task with:

* Work completed.
* Files changed.
* Database migrations created.
* Dependencies added or removed.
* Commands executed.
* Lint, test, and build results.
* Remaining placeholders.
* Known defects.
* Recommended next task.
