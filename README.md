# Mobile Spare Parts POS

Offline-first desktop POS frontend for a mobile spare-parts and accessories shop.

Current status: Phase 1A Tauri desktop foundation. The app shell, route structure, shared UI primitives, Tauri v2 desktop wrapper, and a minimal typed application-info command are in place. SQLite, inventory, checkout, repairs, customer credit, expenses, reports, backup, and sync are intentionally not implemented yet.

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

## Phase 1A Limitations

The Tauri backend currently exposes only `get_application_info`. It does not initialize SQLite, run migrations, read or write inventory, process sales, manage repairs or credit, record expenses, produce reports, back up data, restore data, or sync with cloud services.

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
