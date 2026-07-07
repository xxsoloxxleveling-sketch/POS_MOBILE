# Implementation Plan

## Phase 0 - Frontend Stabilization (Complete)

Goals:

* Stabilize the existing frontend without adding backend, SQLite, or product workflows.
* Establish routing, shared shell, reusable UI components, accessibility, and responsive foundations.
* Remove random and fake operational data from production paths.

Main tasks:

* Review current React/Vite structure.
* Add or refine routing and code splitting.
* Create a shared app shell with sidebar, header, content region, and status surfaces.
* Extract shared buttons, cards, tables, forms, skeletons, dialogs, and state components.
* Replace active-looking placeholders with disabled, hidden, or clearly unfinished states.
* Establish loading, empty, error, offline, busy, disabled, and success patterns.
* Improve keyboard navigation, focus styles, and responsive behavior.

Tests:

* Frontend lint/typecheck.
* Component tests for shared UI behavior where available.
* Build verification.
* Playwright smoke checks when available.

Exit criteria:

* App shell and core navigation are stable.
* No production path relies on random operational values or fake financial/stock data.
* Shared UI primitives exist for later phases.
* 1280x720 and tablet layouts are usable.

Dependencies:

* None.

## Phase 1 - Tauri, Rust, SQLite, and Settings Foundation (Complete)

Goals:

* Introduce Tauri v2, Rust command boundary, SQLite initialization, migrations, database health checks, and basic settings storage.

Status:

* Complete as of release candidate `0.1.0-rc.1`. Schema head is version 2 (`0001_initial.sql`, `0002_foundation_inventory.sql`, both forward-only and released). The backend owns startup migration, foreign-key enforcement at connect time, a health command reporting schema version / foreign keys / integrity, and typed store-settings read/write with authoritative Rust-side validation. The frontend surface is the six typed commands listed in `docs/WORK_STATUS.md`.

Main tasks:

* Initialize Tauri v2 using the existing frontend.
* Add Rust modules for commands, database, migrations, DTOs, errors, and domain services.
* Configure SQLite database location and connection setup.
* Enforce foreign keys.
* Add initial migration system.
* Add database health command.
* Add settings foundation for shop profile and app preferences.

Tests:

* Migration tests against a temporary database.
* Database health tests.
* Rust unit tests for connection and error behavior.
* Frontend command integration smoke tests.

Exit criteria:

* App runs as a Tauri desktop application.
* SQLite initializes reliably.
* Migrations run forward-only.
* Settings can be read and written through typed commands.

Dependencies:

* Phase 0.

## Phase 2 - Inventory, Suppliers, Purchasing, and Stock Movements

Goals:

* Implement authoritative inventory, brands, models, categories, suppliers, purchasing, stock movements, weighted-average cost, and CSV import/export.

Main tasks:

* Create inventory schema and migrations.
* Add brands, models, categories, part types, products, SKUs, and barcodes.
* Add supplier records.
* Implement purchase receiving.
* Implement stock movement ledger.
* Implement weighted-average cost.
* Add inventory search and low-stock views.
* Add CSV import/export with validation.

Tests:

* Migration tests.
* Purchase receipt success and rollback tests.
* Weighted-average cost tests.
* Stock movement reconciliation tests.
* CSV validation tests.

Exit criteria:

* Stock can enter the system through purchases and audited adjustments.
* Weighted-average cost is correct and tested.
* Inventory tables are searchable and usable.
* Stock movements reconcile to product quantities.

Dependencies:

* Phase 1.

## Phase 3 - POS, Sales, Payments, Returns, and Receipts

Goals:

* Implement POS sales, payment handling, split payments, credit sales, held sales, receipts, returns, and refunds.

Main tasks:

* Build POS search/cart/checkout workflow.
* Implement sale completion command.
* Add payment records for cash, card, mobile wallet, bank transfer, credit, and split payment.
* Add held sales.
* Generate receipts.
* Implement customer returns and refunds.
* Re-read stock before committing sales.

Tests:

* Sale completion success and rollback tests.
* Split payment total validation tests.
* Credit sale ledger tests.
* Held sale tests.
* Return/refund tests.
* Receipt snapshot tests where practical.

Exit criteria:

* Sales and returns are transactional and auditable.
* Payments reconcile to sale totals.
* Credit sales create ledger entries.
* Stock movements reconcile to sold and returned quantities.

Dependencies:

* Phase 2.

## Phase 4 - Customers, Repairs, Credit, Expenses, and Recurring Expenses

Goals:

* Implement customer management, repair jobs, repair parts/labor, repair payments, customer credit, partial payments, expenses, and recurring expenses.

Main tasks:

* Add customer records and history.
* Add repair intake, status flow, part consumption, labor billing, and completion.
* Add repair payments and repair credit.
* Add customer-credit ledger and partial repayment workflows.
* Add expense categories and expense creation.
* Add recurring-expense rules and idempotent occurrence generation.

Tests:

* Repair part consumption and rollback tests.
* Repair billing and payment tests.
* Credit ledger reconciliation tests.
* Partial payment tests.
* Expense creation tests.
* Recurring-expense idempotency tests.

Exit criteria:

* Customer balances reconcile.
* Repair parts and labor are reportable.
* Expenses reduce net profit.
* Recurring expenses cannot duplicate the same occurrence.

Dependencies:

* Phase 3.

## Phase 5 - Dashboard, Profit and Loss, Reports, Aging, and Exports

Goals:

* Implement dashboard analytics, profit and loss, reports, inventory aging, payment reconciliation, PDF exports, and CSV exports.

Main tasks:

* Add report query services.
* Add dashboard metrics from real persisted data.
* Implement profit and loss report.
* Implement inventory valuation and aging reports.
* Implement payment reconciliation report.
* Add repair, customer credit, supplier, purchase, sale, and expense reports.
* Add PDF and CSV exports.

Tests:

* Report total tests.
* Profit and loss tests.
* Inventory aging tests.
* Payment reconciliation tests.
* Export smoke tests.

Exit criteria:

* Reports reconcile to underlying transactions.
* Dashboard does not depend on fake production data.
* PDF and CSV exports are usable and verified.

Dependencies:

* Phase 4.

## Phase 6 - Backup, Audit Review, Packaging, and Release Hardening

Goals:

* Implement backup and restore, audit-log view, performance review, accessibility review, packaging, installer, and release hardening.

Main tasks:

* Add backup creation and verification.
* Add restore validation and safe replacement flow.
* Add audit-log view.
* Review performance for large inventory and report datasets.
* Complete accessibility review.
* Configure packaging and installer.
* Run release-gate checks.

Tests:

* Backup integrity tests.
* Restore safety tests.
* Audit-log tests.
* Performance smoke tests.
* Accessibility and Playwright workflow checks.
* Packaging checks.

Exit criteria:

* Backup and restore are safe and tested.
* Audit history is inspectable.
* App passes release-gate checks.
* Installer/package is ready for real shop testing.

Dependencies:

* Phase 5.
