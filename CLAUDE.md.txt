@AGENTS.md

# Claude Code Instructions

## Current project state

- Phase 0 is complete.
- Phase 1A is complete and committed.
- Tauri v2 has already been initialized.
- Do not recreate or replace the Tauri setup.
- Continue from the existing Rust and frontend structure.
- Inspect Git history before changing architecture.

## Token and context efficiency

- Read only files explicitly relevant to the current task.
- Do not read every document automatically.
- Do not narrate routine progress.
- Do not repeatedly rerun passing commands.
- Run targeted checks during development and the requested gate once at the end.
- Do not update documentation unless explicitly requested.
- Do not perform optional refactoring.
- Do not use web search unless a current API is genuinely uncertain.
- Do not launch a production Tauri bundle unless explicitly requested.
- Keep completion reports under 400 words.

## Task boundaries

- Implement only the requested task.
- Do not begin later phases.
- Do not redesign unrelated frontend pages.
- Do not change working Phase 1A behavior without a demonstrated need.
- Stop and report rather than attempting repeated speculative fixes.

## Database architecture

- Rust owns SQLite initialization, migrations, validation, and writes.
- React must not receive unrestricted arbitrary SQL access.
- Store money as integer minor units.
- Use forward-only migrations.
- Enable SQLite foreign keys.
- Use temporary isolated databases for tests.
- Never automatically delete or reset the production database.