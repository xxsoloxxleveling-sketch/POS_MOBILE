# Product Specification

## Business Context

Mobile Spare Parts POS is an offline-first desktop retail terminal for a mobile spare-parts and accessories shop. The shop carries hundreds or thousands of SKUs across brands such as Apple, Samsung, Infinix, Tecno, Oppo, Vivo, Xiaomi, and other brands.

Typical products include screens, batteries, charging ports, cameras, back panels, flex cables, speakers, microphones, accessories, and general retail products. The system must handle fast counter sales, repair intake, purchasing, inventory valuation, customer credit, supplier activity, expenses, reporting, local backup, and restore without requiring a permanent internet connection.

## User Goals

Primary users need to:

* Find parts quickly by brand, model, category, part type, SKU, barcode, or search text.
* Complete sales rapidly with cash, card, mobile-wallet, bank-transfer, credit, and split payments.
* Track stock accurately from purchasing through sales, repairs, returns, and adjustments.
* See customer udhaar balances and collect partial payments without treating collections as new sales.
* Manage repairs from intake to completion, including parts consumed and labor charged.
* Understand gross sales, net sales, cost of goods sold, gross profit, expenses, and net profit.
* Back up and restore local data safely.

## Inventory Module

Inventory must support brands, models, categories, part types, SKUs, barcode values, supplier references, compatible models, reorder levels, location/bin fields, active/archived status, current stock, and weighted-average cost.

Stock quantity is changed only by auditable stock movements. The inventory screen must support fast search, filters, low-stock views, aging views, stock history, CSV import/export, and clear empty/error states.

## Purchasing Module

Purchasing must support supplier selection, purchase receipts, multiple line items, quantity received, unit cost in integer minor units, discounts where applicable, freight or other landed-cost fields when implemented, payment status, and attachments or notes.

Receiving stock must update inventory and weighted-average cost inside one backend transaction. A failed purchase receipt must roll back all stock and financial effects.

## Supplier Module

Supplier records must include name, contact details, address, notes, active/archived status, purchase history, payment history, and supplier-return history. Supplier returns must reduce stock through stock movements and preserve cost snapshots.

## POS and Sales Module

The POS must be keyboard-first and touch-friendly. It must support scanning/searching items, multiple sale lines, quantity edits, line discounts, order discounts, held sales, customer selection, notes, and receipts.

Supported payment methods include cash, card, mobile wallet, bank transfer, credit, and split payment. The backend must re-read inventory before committing a sale and must complete sale lines, payments, credit ledger entries, stock movements, and cost snapshots atomically.

## Sales Returns and Refunds

Returns must reference the original sale when possible. Refunds may use cash, card, mobile-wallet, bank-transfer, store credit, or credit-ledger adjustment according to shop policy.

Returned inventory must create stock movements. Returned sale lines must preserve original price and cost snapshots. Completed sales must not be silently edited after the fact.

## Repair-Job Module

Repair jobs must support intake details, customer details, device brand/model, device identifiers, fault description, quoted amount, labor amount, parts consumed, status, due date, technician notes, payments, and completion/cancellation flow.

Parts consumed by repairs must reduce inventory through stock movements and retain cost snapshots. Repair billing must support full payment, partial payment, and customer credit.

## Customer Module

Customers must support name, phone, address, notes, device history, sale history, repair history, credit balance, and active/archived status. Duplicate customer detection should prefer phone number and other stable identifiers.

## Udhaar / Customer-Credit Module

The customer-credit ledger must record credit sales, repair credit, partial repayments, returns, refunds, corrections, and reversals as auditable entries. Credit collection reduces receivables and is not new revenue.

Balances must reconcile to source sales, repairs, refunds, and payments. Partial payments must be supported and must not overpay a customer balance unless an explicit advance-credit workflow exists.

## Expense Module

Expenses must support date, category, amount in integer minor units, payment method, vendor/payee, notes, attachments when available, and recurring-expense rules. Expenses reduce net profit but are not cost of goods sold unless explicitly modeled as landed inventory cost.

Recurring expenses must be idempotent so the same recurrence instance cannot be generated twice.

## Dashboard Module

The dashboard must summarize current operational health without fake production data. Expected metrics include gross sales, net sales, gross profit, expenses, net profit, low stock, stock value, outstanding customer credit, repair pipeline, recent transactions, and alerts.

Dashboard values must come from authoritative persisted data or explicitly labeled development-only fixtures.

## Reports Module

Reports must include sales, returns, purchases, inventory valuation, stock movements, profit and loss, expenses, customer credit, supplier activity, repair performance, payment reconciliation, and inventory aging.

Reports must support date ranges, filters, totals, PDF export where appropriate, and CSV export. Totals must match backend/domain calculations.

## Settings Module

Settings must include shop profile, receipt format, currency display, tax/discount configuration when implemented, backup location, import/export controls, user preferences, and future role permissions.

Settings that affect financial or inventory behavior must be validated and persisted through backend commands.

## Backup and Restore

Backups must capture the local SQLite database and any required local attachments or metadata. Restore must validate backup integrity, schema compatibility, and user confirmation before replacing current data.

Restore must not partially apply data. A failed restore must leave the existing database usable.

## Search and Barcode Workflows

Search must support SKU, barcode, product name, brand, model, category, part type, compatible model, and supplier code where available. Barcode scanning should focus the POS search field and add a matching item quickly.

Ambiguous matches must produce a clear selection state rather than choosing silently.

## Offline Behavior

The app must remain usable offline for core local operations. SQLite is the primary source of truth. Network-only features such as future WhatsApp notifications, cloud backup, or multi-device sync must degrade gracefully and must not block local sales or repairs.

## Phase-2 Features

Future features include roles and permissions, WhatsApp notifications, cloud backup, multi-device sync, richer barcode-label printing, supplier account statements, advanced pricing rules, and multi-branch reporting.

## Financial Definitions

* Gross sales: total selling price of completed sale and repair revenue lines before returns and refunds, excluding customer-credit collections.
* Net sales: gross sales minus sales returns, refunds, and sales discounts according to configured reporting rules.
* COGS: cost snapshots for inventory items sold or consumed in completed sales and repairs, adjusted for returns.
* Gross profit: net sales minus COGS.
* Expenses: operating expenses recorded outside inventory COGS, such as rent, salaries, utilities, delivery, and miscellaneous shop costs.
* Net profit: gross profit minus expenses and other configured non-COGS adjustments.

## Non-Functional Requirements

* Fast enough for counter use at 1280x720 and common tablet widths.
* Offline-first and resilient to app restarts.
* Accessible keyboard navigation, visible focus, readable contrast, and touch-friendly targets.
* No floating-point money storage.
* No partial financial or stock transactions.
* Clear loading, empty, error, offline, disabled, busy, and success states.
* Test coverage for critical stock, financial, repair, credit, expense, backup, and restore workflows.

## Acceptance Criteria

The finished application is acceptable when:

* Inventory, purchasing, sales, returns, repairs, credit, expenses, dashboard, reports, backup, and restore workflows are implemented and tested.
* All money is stored as integer minor units.
* Every stock change has an auditable stock movement.
* Completed financial history is immutable except through explicit reversal, void, refund, or adjustment records.
* Weighted-average cost, sale cost snapshots, repair cost snapshots, and price snapshots reconcile in reports.
* Credit repayment reduces receivables and is not counted as new revenue.
* SQLite migrations run from a new database and from the previous released schema.
* The app passes lint, tests, frontend build, Rust checks when present, and Tauri build when present.
* The UI preserves the premium dark retail-terminal identity and passes keyboard, responsive, accessibility, and visual checks.
