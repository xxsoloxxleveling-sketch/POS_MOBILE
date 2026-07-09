# Database Rules

## Implemented Foundation (Phase 1)

As of release candidate `0.1.0-rc.1`, the Rust backend is the sole owner of SQLite. The production database (`pos.db`) lives under the OS app-data directory — never in the repository — and is never automatically reset or deleted. Every pooled connection is opened with `foreign_keys(true)`, a busy timeout, and WAL journal mode; foreign-key enforcement is additionally verified at runtime through the health command's `PRAGMA foreign_keys` check.

Four forward-only migrations are released and must not be modified: `0001_initial.sql` (store-settings singleton, brands, categories), `0002_foundation_inventory.sql` (device models, part types, suppliers, customers, items, compatibility, stock movements, audit log, backup history), `0003_purchasing.sql` (purchase headers and lines), and `0004_pos_sales.sql` (sales, payments, customer-credit ledger, returns, refunds, and receipt snapshots). Schema head is version 4. Money columns use integer `_minor` units with non-negative CHECKs, rates use basis points, and timestamps are ISO-8601 UTC strings. The store-settings row is a schema-enforced singleton (`CHECK (id = 1)`); its `updated_at` is stamped by SQLite `strftime` inside a transaction, and all writes are re-validated in Rust before commit. The rules below describe the target design for later phases.

## Core Rules

SQLite is the primary local source of truth. Business-critical writes must run through backend database transactions and must not be implemented as direct React-side SQL.

Every connection must enable foreign-key enforcement with `PRAGMA foreign_keys = ON`.

## Money Storage

Store all money as integer minor units, such as cents or paisa. Never store authoritative money as floating-point values.

Store currency explicitly if multi-currency support is ever introduced. Until then, use one configured shop currency consistently.

## Migrations

Migrations must be versioned and forward-only. Never rewrite a migration that may have been released or used by another environment.

Each migration should define required foreign keys, unique constraints, check constraints, indexes, and default values. Test migrations against a new temporary database and, when changing existing schemas, test upgrade from the previous schema.

Destructive changes require an explicit migration plan, backup guidance, and data-preservation strategy.

## Constraints and Indexes

Use foreign keys for relationships, unique constraints for stable identifiers, checks for valid statuses and non-negative quantities where appropriate, and indexes for common lookup paths.

Index expected search and reporting fields such as SKU, barcode, product name, brand/model references, sale date, purchase date, customer ID, supplier ID, repair status, ledger date, and stock movement item ID.

## Soft Deletion and Archiving

Prefer archiving or soft deletion for records referenced by history, such as products, customers, suppliers, categories, and brands. Completed financial and stock history must remain queryable.

Hard deletion is acceptable only for unreferenced drafts or explicit cleanup operations that cannot break history.

## Immutable Completed History

Completed sales, purchases, returns, repairs, payments, expenses, stock movements, and credit ledger entries must not be silently edited. Use void, reversal, refund, adjustment, or correction records to preserve auditability.

## Cost and Price Snapshots

Sale lines, repair part lines, purchase return lines, customer return lines, and refund lines must retain the relevant historical unit cost and unit price snapshots in integer minor units.

Reports must use snapshots for historical profit instead of current product cost or current product price.

## Weighted-Average Inventory Cost

Use weighted-average cost for inventory valuation unless a later documented decision changes costing method.

Formula after receiving stock:

```text
new_average_cost = ((old_quantity * old_average_cost) + (received_quantity * received_unit_cost)) / (old_quantity + received_quantity)
```

All values are integer minor units. Define and test rounding behavior. Do not allow negative stock to corrupt weighted-average cost.

## Stock Movements

Every stock quantity change must create a stock movement with item ID, movement type, quantity delta, source type, source ID, cost snapshot when relevant, timestamp, actor when available, and notes when needed.

Movement types should cover purchase receipt, sale, customer return, supplier return, repair consumption, reversal, adjustment, import correction, and restore/correction workflows.

## Purchases

Purchase receiving must create purchase records, purchase lines, stock movements, supplier/payment records when applicable, and weighted-average cost updates in one transaction.

Rollback must undo all effects if any line, payment, or stock update fails.

## Sales

Sale completion must re-read stock and pricing inputs, validate availability, create sale records, sale lines, payment records, stock movements, cost snapshots, and credit ledger entries when applicable in one transaction.

Split payment totals must equal the payable amount. Duplicate submission must be prevented with idempotency keys or equivalent safeguards.

## Returns

Customer returns and refunds must reference original sale lines where possible, preserve original snapshots, update stock through movements, and record refund/payment effects in one transaction.

Supplier returns must reduce stock through movements and preserve relevant cost snapshots.

## Repairs

Repair part consumption must reduce inventory through stock movements and preserve cost snapshots. Repair billing must record labor, parts, payments, and credit entries transactionally.

Repair cancellation or reversal must create explicit reversal records and stock movements when consumed parts are returned to inventory.

## Credit Ledger

The customer-credit ledger must be append-only for completed entries. Credit sales and repair credit increase receivables. Credit payments decrease receivables and are not new revenue.

Ledger balances must reconcile to source sales, repairs, returns, refunds, payments, and corrections.

## Expenses

Expenses must store amount in integer minor units, category, date, payment method, payee/vendor, notes, and recurrence source when applicable.

Expenses reduce net profit but are not COGS unless explicitly modeled as landed inventory cost.

## Recurring-Expense Idempotency

Recurring expense generation must use a stable recurrence key such as rule ID plus occurrence date. Add a unique constraint so the same occurrence cannot be created twice.

## Audit Logging

Business-critical changes should create audit entries with actor when available, timestamp, entity type, entity ID, action, and summary. Audit logs must not contain secrets.

## Atomic Transactions and Rollback

Any workflow that changes money, stock, ledger entries, or reportable history must run inside one backend transaction. If any step fails, the transaction must roll back completely.

Tests must cover both success and rollback paths for critical workflows.

## Backup Integrity

Before backup, run database-integrity checks where practical. The backup must represent a consistent database state and include enough metadata to validate schema version and creation time.

## Restore Safety

Restore must validate the backup before replacing current data. Prefer staging restore data and keeping a last-known-good copy. A failed restore must leave the current database usable.

Restore must not bypass migration or integrity checks.

## Time and Timezones

Store timestamps in a consistent format, preferably UTC ISO-8601 strings or integer epoch milliseconds. Keep business reporting date logic explicit for the shop timezone.

Do not mix local-time strings and UTC timestamps without a documented conversion rule.
