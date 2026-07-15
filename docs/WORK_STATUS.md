# Work Status

Verified checkpoint for the Mobile Spare Parts POS. This records implemented
behavior and remaining roadmap work; `docs/IMPLEMENTATION_PLAN.md` remains the
phase plan.

## Checkpoint

- Date: 2026-07-16.
- Branch: `codex/phase-5d-reporting-foundation`.
- Application version: `0.1.0-rc.1`.
- SQLite schema head: version 7.
- Practical roadmap progress: about 80%. Core shop operations and the
  authoritative reporting foundation are implemented; dashboard analytics,
  exports, backup/restore, audit review,
  and final release hardening remain.
- Automated release gate: passing at this checkpoint.
- Manual visual UI verification: browser-preview Reports checks passed at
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
| 5 | Dashboard, profit/loss, reports, aging, exports | In progress | Dashboard metrics, inventory aging, broader operational reports, and PDF/CSV exports. Authoritative P&L, payment reconciliation, current inventory valuation, expense category totals, and customer-credit reports are connected. |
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
- Least-privilege Tauri permissions for all 106 registered backend commands.
- Shared `Field` UI primitive used by inventory, purchasing, and expenses.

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
- `npm.cmd test -- --run`: pass, 283 tests.
- `npm.cmd run build`: pass.
- `cargo fmt --check`: pass.
- `cargo clippy --all-targets --all-features -- -D warnings`: pass.
- `cargo test`: pass, 211 Rust tests.
- `npm.cmd run tauri:build`: pass.
- Installer: `src-tauri/target/release/bundle/nsis/Mobile Spare Parts POS_0.1.0-rc.1_x64-setup.exe`.
- Dependency changes: none.
- Secret scan: no credentials found.
- Generated command permissions and Tauri schemas are included; build output,
  local databases, local agent settings, and ad-hoc source archives are ignored.

## Remaining Priorities

1. Connect authoritative dashboard metrics and remove the intentionally empty
   dashboard state.
2. Add inventory aging and the remaining purchase, supplier, repair-performance,
   stock-movement, and expense-detail reports.
3. Add CSV/PDF exports with reconciliation tests.
4. Implement verified backup and restore plus audit-log review.
5. Run manual desktop/tablet UI, keyboard, focus, reduced-motion, console, and
   real-shop acceptance checks.
6. Complete performance review, installer smoke testing, versioning, and final
   release notes.

## Known Limitations

- The Dashboard does not yet calculate live totals; it directs users to the
  implemented operational workspaces without inventing values.
- Reports now contains the authoritative financial foundation plus the existing
  sales/return workflow, but inventory aging, purchase/supplier activity,
  repair-performance detail, and exports remain.
- Expense history currently loads the latest 100 rows and has no filter/export
  controls yet.
- Browser preview is read-only and intentionally returns empty persisted data.
- Backup and restore are not exposed through backend commands or UI.
