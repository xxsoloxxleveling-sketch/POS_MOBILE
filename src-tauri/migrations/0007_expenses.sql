-- Phase 4 Expenses and Recurring Expenses schema.
-- Forward-only. Never edit released migrations.
-- Money fields are stored as integer minor units.
-- Idempotency keys prevent double generation of recurring occurrences.

CREATE TABLE expense_categories (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
    is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

-- Seed standard categories
INSERT INTO expense_categories (name, is_active, created_at, updated_at) VALUES
('Rent', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
('Utilities', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
('Salaries', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
('Maintenance', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
('Marketing', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
('Supplies', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
('Miscellaneous', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));

CREATE TABLE recurring_expense_rules (
    id                  INTEGER PRIMARY KEY,
    category_id         INTEGER NOT NULL REFERENCES expense_categories (id) ON DELETE RESTRICT,
    amount_minor        INTEGER NOT NULL CHECK (amount_minor > 0),
    payment_method      TEXT NOT NULL CHECK (payment_method IN ('cash', 'card', 'bank_transfer', 'mobile_wallet')),
    vendor              TEXT,
    notes               TEXT,
    frequency           TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
    start_date          TEXT NOT NULL CHECK (start_date = date(start_date)),
    next_due_date       TEXT NOT NULL CHECK (next_due_date = date(next_due_date)),
    last_generated_date TEXT,
    is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE INDEX idx_recurring_rules_due ON recurring_expense_rules (is_active, next_due_date);

CREATE TABLE expenses (
    id                  INTEGER PRIMARY KEY,
    category_id         INTEGER NOT NULL REFERENCES expense_categories (id) ON DELETE RESTRICT,
    expense_date        TEXT NOT NULL CHECK (expense_date = date(expense_date)),
    amount_minor        INTEGER NOT NULL CHECK (amount_minor > 0),
    payment_method      TEXT NOT NULL CHECK (payment_method IN ('cash', 'card', 'bank_transfer', 'mobile_wallet')),
    vendor              TEXT,
    notes               TEXT,
    recurring_rule_id   INTEGER REFERENCES recurring_expense_rules (id) ON DELETE RESTRICT,
    idempotency_key     TEXT NOT NULL UNIQUE CHECK (
        length(trim(idempotency_key)) > 0 AND length(idempotency_key) <= 128
    ),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE INDEX idx_expenses_date ON expenses (expense_date DESC, id DESC);
CREATE INDEX idx_expenses_category ON expenses (category_id, expense_date DESC);
