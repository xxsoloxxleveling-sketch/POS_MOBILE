---
name: release-gate
description: Run and report release-gate checks for the Mobile Spare Parts POS app. Use before packaging, releases, pull requests, final verification, or when asked to validate frontend, Rust, Tauri, migrations, secrets, generated files, mock data, and build readiness.
---

# Release Gate

Use this skill before declaring a change ready for release, packaging, pull request review, or production-style handoff.

## Required Checks

Run every command that exists for the current project.

Frontend:

```bash
npm run lint
npm test -- --run
npm run build
```

If the repository uses an equivalent test command, run and report that command.

Rust/Tauri when present:

```bash
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test
npm run tauri:build
```

## Required Review

Review:

1. Git diff.
2. Accidental generated files.
3. Secrets and credentials.
4. Mock or random production data.
5. Migration changes and migration safety.
6. Dependency changes.
7. Application source changes outside the requested scope.

Report every failed, missing, skipped, or unavailable check honestly. Do not state that the release gate passed when any required check fails.
