# Mobile Spare Parts POS

Offline-first desktop POS frontend for a mobile spare-parts and accessories shop.

Current status: Phase 0 frontend stabilization. The app shell, route structure, shared UI primitives, and honest placeholder pages are in place. Backend persistence, Tauri, SQLite, inventory, checkout, repairs, and reports are intentionally not implemented yet.

## Run Locally

Prerequisite: Node.js.

```bash
npm install
npm run dev
```

## Checks

```bash
npm run lint
npm test -- --run
npm run build
```
