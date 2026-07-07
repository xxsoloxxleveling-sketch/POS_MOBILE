# Mobile Spare Parts POS

Offline-first desktop POS frontend for a mobile spare-parts and accessories shop.

Current status: Phase 1 complete (release candidate `0.1.0-rc.1`). The app shell, route structure, and shared UI primitives are in place, and the Tauri v2 desktop wrapper now owns a Rust-managed SQLite database. On startup the backend resolves the database under the OS app-data directory, opens the pool with foreign keys and a busy timeout, and applies forward-only migrations to schema version 2. The frontend reaches the backend only through six narrow, typed commands. Inventory, checkout, repairs, customer credit, expenses, reports, backup, and sync are intentionally not implemented yet.

## Run Locally

Prerequisites:

* Node.js and npm.
* Rust stable toolchain.
* Tauri v2 desktop prerequisites for Windows, including Microsoft Edge WebView2 and Visual Studio Build Tools with the Desktop development workload.

Install frontend dependencies:

```bash
npm install
```

Run the browser-only Vite frontend:

```bash
npm run dev
```

Run the Tauri desktop app in development mode:

```bash
npm run tauri:dev
```

Build the browser frontend:

```bash
npm run build
```

Build the Windows desktop application:

```bash
npm run tauri:build
```

## Phase 1 Scope and Limitations

The Rust backend exposes exactly six narrow, typed commands and no arbitrary-SQL, shell, filesystem, HTTP, or dialog surface:

* `get_application_info` — safe application metadata.
* `initialize_database` — idempotent, forward-only migration to the current schema.
* `get_database_health` — schema version, foreign-key, and integrity snapshot.
* `get_schema_version` — highest applied migration version.
* `get_store_settings` — read the singleton store-settings row.
* `update_store_settings` — validate and persist store settings.

The desktop capability grants `core:default` plus one least-privilege `allow-*` permission per command; there are no wildcard or broad grants. Money and rate values are stored and validated as integer minor units and basis points. The backend does not yet read or write inventory, process sales, manage repairs or credit, record expenses, produce reports, back up data, restore data, or sync with cloud services.

### Security hardening

A restrictive Content-Security-Policy is set in `src-tauri/tauri.conf.json` (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, with `'unsafe-inline'` limited to styles). It relies on CSP level-3 same-origin handling for the Vite HMR websocket during `npm run tauri:dev`; confirm HMR in the desktop dev shell if that policy is tightened further.

## Checks

```bash
npm run lint
npm test -- --run
npm run build
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri:build
```
