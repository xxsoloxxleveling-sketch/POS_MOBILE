# Work Status

Verified checkpoint for the Mobile Spare Parts POS. This records implemented
behavior and remaining roadmap work; `docs/IMPLEMENTATION_PLAN.md` remains the
phase plan.

## Checkpoint

- Date: 2026-07-16.
- Branch: `codex/phase-5g-dashboard-metrics`.
- Application version: `0.1.0-rc.1`.
- SQLite schema head: version 7.
- Practical roadmap progress: about 90%. Core shop operations, authoritative
  reporting, and live dashboard metrics are implemented; backup/restore,
  audit review, and final release hardening remain.
- Automated release gate: passing for the dashboard-metrics batch.
- Manual visual UI verification: browser-preview Dashboard checks passed at
  1280x720, 1024px, and 768px without page overflow or console errors. Native
  Tauri desktop acceptance remains pending.

## Phase Status

| Phase | Scope | Status | Remaining |
| --- | --- | --- | --- |
| 0 | Frontend shell, routing, shared UI, safe browser preview | Complete | Final cross-app accessibility review belongs to release hardening. |
| 1 | Tauri v2, Rust command boundary, SQLite, settings, health | Complete | None for the planned foundation. |
| 2 | Inventory, suppliers, purchasing, stock movements | Core complete | CSV import/export and broader operational exports remain. |
| 3 | POS, sales, payments, held sales, returns, receipts | Core complete | Additional payment rails and final shop acceptance testing remain. |
| 4 | Customers, repairs, credit, expenses, recurring expenses | Core complete | Broader customer-history UX and manual visual acceptance remain. |
| 5 | Dashboard, profit/loss, reports, aging, exports | In progress | Broader purchase/supplier/repair-performance reports remain. Authoritative dashboard metrics, P&L, payment reconciliation, current inventory valuation, customer-credit reports, and PDF/CSV exports are connected. |
| 6 | Backup, restore, audit review, packaging, hardening | Partially started | NSIS packaging works. Backup/restore commands and UI, audit-log UI, performance testing, accessibility review, and release acceptance remain. |

## Implemented Workflows

- Store setup and database initialization with foreign keys, WAL mode, schema
  health, and integrity reporting.
- Brand, category, part-type, device-model, supplier, and item management.
- Audited stock adjustments and stock-movement history.
- Purchase drafts, updates, cancellation, receiving, and weighted-average cost.
- POS item lookup, held sales, transactional checkout, split cash/card/customer
  credit, receipts, returns, refunds, and stock reconciliation.
- Repair intake, diagnosis, estimates, approval/rejection, labor, part
  consumption/restoration, advances/refunds, delivery, cancellation,
  unrepairable handling, and immutable documents/receipts.
- Customer-credit statements, summaries, idempotent partial repayment,
  receipts, outstanding balances, aging, and summary report queries.
- Expense categories, manual expense recording, recurring rules, automatic due
  generation, idempotent occurrence keys, and an Expenses workspace.
- Authoritative date-range P&L across finalized sales and repairs, exact return
  deductions, snapshot COGS and returned-cost reversal, expense totals, and
  checked integer overflow handling.
- Payment reconciliation with separate tender, repair, customer-credit
  collection, credit issuance, refund, change, and expense components.
- Current active-inventory valuation at weighted-average cost, with zero and
  negative stock surfaced explicitly, plus customer-credit summary,
  outstanding, and aging views in Reports.
- Native CSV and PDF export for profit/loss, payment reconciliation, current
  inventory valuation, customer-credit summary, customer-credit outstanding,
  and customer-credit aging. Exports re-run authoritative Rust report queries,
  use the native save dialog, enforce the selected extension, and treat dialog
  cancellation as a normal result.
- Least-privilege Tauri permissions for all 107 registered backend commands.
- Shared `Field` UI primitive used by inventory, purchasing, and expenses.
- Authoritative inventory movement reconciliation, slow-moving operational
  indicators, sell-through basis points, demand velocity, and days-of-supply
  reports. These use the append-only stock ledger and do not claim FIFO
  physical age or standard average-inventory turnover.

## Database

All migrations are forward-only and embedded in the Rust binary:

1. `0001_initial.sql`: store settings, brands, and categories.
2. `0002_foundation_inventory.sql`: inventory/reference/customer foundations,
   stock movements, audit log, and backup history.
3. `0003_purchasing.sql`: purchase headers and immutable purchase lines.
4. `0004_pos_sales.sql`: sales, payments, credit ledger, returns, refunds, and
   receipt snapshots.
5. `0005_repairs.sql`: repair workflow, parts/labor, operations, payments, and
   document snapshots.
6. `0006_customer_credit_payments.sql`: idempotent customer-credit collections
   and receipt snapshots.
7. `0007_expenses.sql`: expense categories, expenses, recurring rules,
   scheduling indexes, positive integer-minor-unit checks, date checks, and
   unique idempotency keys.

Migration 0007 is tested both on a fresh temporary database and as an upgrade
after applying migrations 0001-0006 with existing customer data. Foreign-key
enforcement and `PRAGMA integrity_check` are covered.

## Checkpoint Validation

- `npm.cmd run lint`: pass.
- `npm.cmd test -- --run`: pass, 285 tests.
- `npm.cmd run build`: pass.
- `cargo fmt --check`: pass.
- `cargo clippy --all-targets --all-features -- -D warnings`: pass.
- `cargo test`: pass, 216 Rust tests.
- `npm.cmd run tauri:build`: pass; installer rebuilt with native dialog support.
- Installer: `src-tauri/target/release/bundle/nsis/Mobile Spare Parts POS_0.1.0-rc.1_x64-setup.exe`.
- Dependency changes: added `tauri-plugin-dialog` 2.7.1 for the native save
  dialog; its transitive Windows dialog/filesystem support is recorded in
  `Cargo.lock`. No frontend dependency was added.
- Secret scan: no credentials found.
- Generated command permissions and Tauri schemas are included; build output,
  local databases, local agent settings, and ad-hoc source archives are ignored.

## Remaining Priorities

1. Add the remaining purchase, supplier, repair-performance, stock-movement,
   and expense-detail reports.
2. Implement verified backup and restore plus audit-log review.
3. Run manual desktop/tablet UI, keyboard, focus, reduced-motion, console, and
   real-shop acceptance checks.
4. Complete performance review, installer smoke testing, versioning, and final
   release notes.

## Known Limitations

- The Dashboard now loads live authoritative metrics through the typed
  `get_dashboard_summary` command. Financial/payment/slow-demand values use
  the selected inclusive UTC-prefix report range; inventory valuation, stock
  alerts, and outstanding credit are current-state values. Existing report
  services still read from the shared pool individually, so this command has
  one typed boundary but not a single SQLite read-transaction snapshot.
- Reports now contains the authoritative financial foundation, inventory
  reconciliation/aging indicators, sell-through/velocity, and the existing
  sales/return workflow. Purchase/supplier activity and repair-performance
  detail remain.
- Expense history currently loads the latest 100 rows and has no filter/export
  controls yet.
- Browser preview is read-only and intentionally returns empty persisted data.
- Browser preview disables report export actions; native export is desktop-only.
- CSV is UTF-8 with an Excel BOM, CRLF rows, RFC-4180-style quoting, integer
  minor-unit columns, and formula-injection protection for user-controlled
  fields. PDF generation uses a Rust-owned A4 writer with built-in Helvetica;
  non-ASCII PDF text is rejected safely until a licensed embedded Unicode font
  is added. CSV preserves Unicode safely.
- Inventory valuation export is summary-only because the authoritative DTO has
  no item-level rows. Customer-credit exports reflect the current append-only
  ledger and are not date-filtered, matching the report UI.
- Backup and restore are not exposed through backend commands or UI.
