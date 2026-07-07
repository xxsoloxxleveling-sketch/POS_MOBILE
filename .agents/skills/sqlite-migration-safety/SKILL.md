---
name: sqlite-migration-safety
description: Ensure SQLite migrations are handled safely for the Mobile Spare Parts POS app. Use when adding or changing SQLite schema, migrations, constraints, indexes, foreign keys, seed data, backup/restore schema behavior, or transaction-sensitive database logic.
---

# SQLite Migration Safety

Use this skill before changing database schema, migrations, database initialization, backup/restore compatibility, or transaction-sensitive database behavior.

## Required Process

1. Inspect existing migrations and schema code first.
2. Create forward-only migrations. Never rewrite released migrations.
3. Enable SQLite foreign-key enforcement for every connection.
4. Add foreign keys, unique constraints, check constraints, and defaults that protect business rules.
5. Add appropriate indexes for lookups, joins, reports, and reconciliation queries.
6. Test migrations against a new temporary database.
7. Test upgrades from the previous schema when a previous schema exists.
8. Test transaction behavior and rollback behavior for critical writes.
9. Run database-integrity checks when practical.
10. Document schema changes in the task completion report.

## Destructive Changes

Handle destructive changes explicitly. Preserve data where possible, document risk, require backup guidance, and use staged migrations when needed.

Do not hide data loss inside a migration. Do not state migration work is safe unless new-database, upgrade, transaction, rollback, and integrity checks have been considered and reported.
