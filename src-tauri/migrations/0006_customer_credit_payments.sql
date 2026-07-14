-- Phase 5B-A customer credit payments schema.
-- Forward-only. Never edit released migrations.
-- Money fields are stored as integer minor units.

CREATE TABLE customer_credit_payments (
    id INTEGER PRIMARY KEY,
    payment_number TEXT NOT NULL UNIQUE CHECK (length(trim(payment_number)) > 0),
    customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) > 0 AND length(idempotency_key) <= 128),
    
    cash_received_minor INTEGER NOT NULL DEFAULT 0 CHECK (cash_received_minor >= 0),
    card_received_minor INTEGER NOT NULL DEFAULT 0 CHECK (card_received_minor >= 0),
    cash_applied_minor INTEGER NOT NULL DEFAULT 0 CHECK (cash_applied_minor >= 0),
    card_applied_minor INTEGER NOT NULL DEFAULT 0 CHECK (card_applied_minor >= 0),
    amount_applied_minor INTEGER NOT NULL CHECK (amount_applied_minor > 0),
    change_returned_minor INTEGER NOT NULL DEFAULT 0 CHECK (change_returned_minor >= 0),
    
    opening_balance_minor INTEGER NOT NULL CHECK (opening_balance_minor >= 0),
    closing_balance_minor INTEGER NOT NULL CHECK (closing_balance_minor >= 0),
    
    card_reference TEXT,
    cashier_label_snapshot TEXT NOT NULL CHECK (length(trim(cashier_label_snapshot)) > 0),
    note_snapshot TEXT,
    
    receipt_snapshot_version INTEGER NOT NULL CHECK (receipt_snapshot_version = 1),
    receipt_snapshot_json TEXT NOT NULL CHECK (length(trim(receipt_snapshot_json)) > 0),
    
    created_at TEXT NOT NULL,
    UNIQUE (idempotency_key),
    CHECK (cash_received_minor + card_received_minor > 0),
    CHECK (card_received_minor = 0 OR length(trim(COALESCE(card_reference, ''))) > 0),
    CHECK (cash_applied_minor <= cash_received_minor),
    CHECK (card_applied_minor <= card_received_minor),
    CHECK (amount_applied_minor = cash_applied_minor + card_applied_minor),
    CHECK (change_returned_minor = cash_received_minor - cash_applied_minor),
    CHECK (closing_balance_minor = opening_balance_minor - amount_applied_minor)
);

CREATE INDEX idx_customer_credit_payments_customer_created
    ON customer_credit_payments (customer_id, created_at DESC, id DESC);
