# Architecture

## Overview

The target application is a React, TypeScript, Vite, Tauri v2, Rust, and SQLite desktop POS. SQLite is the local source of truth. React renders the interface and collects user intent; Rust/Tauri commands own authoritative reads and business-critical writes.

React components must not directly perform authoritative stock or financial mutations.

## Frontend and Backend Boundaries

Frontend responsibilities:

* Render screens, forms, tables, charts, dialogs, and navigation.
* Validate user input for fast feedback using shared schemas where possible.
* Call typed Tauri commands for data access and mutations.
* Manage view state such as selected rows, active tabs, local form state, and pending UI states.
* Display backend errors clearly.

Backend responsibilities:

* Own SQLite connections, migrations, and foreign-key enforcement.
* Execute business-critical writes inside transactions.
* Calculate authoritative financial totals, inventory changes, weighted-average cost, credit balances, and report totals.
* Create audit records, stock movements, cost snapshots, and price snapshots.
* Reject invalid transitions and partial writes.

## Tauri Command Boundary

Tauri commands should be narrow, typed operations such as `create_purchase_receipt`, `complete_sale`, `refund_sale`, `consume_repair_part`, `record_credit_payment`, and `create_expense`.

Do not expose unrestricted arbitrary SQL to React. Commands should accept DTOs, validate them, execute domain logic, and return typed DTOs or structured errors.

Phase 1A establishes the Tauri v2 desktop boundary only. The current backend command surface is limited to `get_application_info`, which returns safe application metadata for frontend runtime checks. It does not expose shell, filesystem, SQL, inventory, checkout, repair, customer-credit, expense, report, backup, restore, or sync behavior.

The frontend uses a typed Tauri bridge that detects the desktop runtime before invoking commands. Browser-only Vite mode remains supported and returns a safe local fallback instead of calling Tauri APIs.

## SQLite Source of Truth

SQLite stores inventory, sales, purchases, repairs, customers, suppliers, credit ledger, expenses, settings, audit logs, and migrations. All app state that affects money, stock, or reports must be persisted before it is considered complete.

Every SQLite connection must enable foreign keys.

## Typed DTOs

Use TypeScript DTOs at the frontend boundary and matching Rust structs at the command boundary. DTOs should use integer minor units for money, stable IDs for references, explicit enum values for statuses, and ISO-8601 strings or integer timestamps for time.

DTOs returned to React should be presentation-ready enough to avoid React reimplementing financial calculations.

## Recommended Source Directory Structure

Recommended frontend structure:

```text
src/
  app/
  components/
  features/
    inventory/
    purchasing/
    pos/
    repairs/
    customers/
    expenses/
    reports/
  lib/
  routes/
  styles/
  test/
  types/
```

Recommended Tauri/Rust structure when introduced:

```text
src-tauri/
  src/
    commands/
    error.rs
    lib.rs
    main.rs
    state.rs
```

Database, migration, domain, repository, and service modules are reserved for later phases and should be added only when their implementation batch starts.

## Desktop Development

Tauri development requires Node.js, npm, the Rust stable toolchain, and the Tauri v2 Windows desktop prerequisites, including Microsoft Edge WebView2 and Visual Studio Build Tools with the Desktop development workload.

Use `npm run dev` for the browser-only Vite workflow. Use `npm run tauri:dev` to launch the Tauri desktop shell against the existing Vite dev server at `http://localhost:3000`. Use `npm run build` for the frontend bundle and `npm run tauri:build` for the Windows desktop build.

The Tauri configuration points to the existing Vite output directory (`../dist`) and ignores `src-tauri` in Vite watch so Rust changes do not cause unnecessary frontend reload loops.

## Routing Architecture

Use React Router for top-level screens: Dashboard, POS, Inventory, Purchasing, Suppliers, Repairs, Customers, Udhaar, Expenses, Reports, and Settings.

Keep route modules lazy-loadable where possible. Persistent app shell concerns such as sidebar, header, offline status, command palette, and global toasts should live outside individual feature pages.

## State Management Responsibilities

Local component state should handle UI-only concerns such as open dialogs, selected filters, focused controls, and draft form fields.

A lightweight store such as Zustand may hold app-shell state, user preferences, density mode, offline indicators, and command-palette state. It must not become an authoritative financial or stock database.

## Query-Cache Responsibilities

A query/cache layer such as TanStack Query should cache backend command results, manage loading/error states, invalidate affected queries after successful mutations, and support optimistic UI only when rollback behavior is explicit and safe.

Cached values must never be treated as authoritative at transaction commit time. The backend must re-read critical rows before writes.

## Database Transaction Boundaries

The backend must use atomic transactions for:

* Purchase receiving and weighted-average cost updates.
* Sale completion, payments, stock movements, and cost snapshots.
* Split payments.
* Credit sales and credit ledger entries.
* Customer returns and refunds.
* Supplier returns.
* Repair part consumption, billing, and payment.
* Expense creation.
* Recurring-expense generation.
* Backup metadata updates and restore staging.

If any step fails, the whole transaction must roll back.

## Error Handling

Backend commands should return structured errors with stable codes, safe messages, and optional field-level details. React should show clear user-facing messages and avoid swallowing errors.

Unexpected errors should be logged locally without exposing secrets. Retry actions must be explicit for operations that could create duplicate payments, stock movements, or ledger entries.

## Offline Operation

Core operations run against local SQLite and must not require internet access. Future cloud sync, WhatsApp notifications, or cloud backup must be additive and must not block local sales, repairs, or credit collection.

Syncable records should use stable IDs, timestamps, audit metadata, and conflict-aware status fields when cloud sync is designed.

## Backup Architecture

Backup should create a consistent snapshot of the SQLite database and required local files. Prefer a backend-controlled backup command that checks database integrity before and after backup.

Restore should validate the backup, stage the replacement, preserve a last-known-good copy where possible, and fail without corrupting the current database.

## Security Boundaries

Do not store secrets in repository config. Keep database paths and backup locations under user-controlled local storage. Future roles should enforce command-level permissions, not only UI hiding.

Sensitive exported reports and backups should be intentionally created by the user and clearly named.

## Testing Layers

Use:

* Unit tests for formatting, validation, and pure domain calculations.
* Backend tests for migrations, transactions, rollback, weighted-average cost, credit ledger, and report totals.
* React Testing Library for component behavior and accessibility.
* Playwright for critical workflows and responsive UI checks.
* Release-gate checks before packaging.

## Development-Only Seeding

Development seed data may exist only behind explicit development paths or scripts. Production dashboards, receipts, reports, financial records, stock quantities, and transaction histories must never use mock or random operational data.

Seed data must be labeled and must not be bundled as live shop data.

## Future Cloud-Sync Considerations

Future sync should preserve SQLite as the local operational source of truth. Design records with stable IDs, version metadata, audit logs, conflict handling, and idempotent sync operations.

Cloud sync must not allow partial financial or stock transactions. Conflict resolution for money and stock must be explicit and auditable.
