-- Phase 3 purchasing schema.
-- Forward-only. Never edit released migrations.
-- Money fields are stored as integer minor units; quantities as integers.
-- Purchase totals are derived from purchase_lines.quantity * unit_cost_minor.

CREATE TABLE purchases (
    id                   INTEGER PRIMARY KEY,
    supplier_id          INTEGER NOT NULL REFERENCES suppliers (id) ON DELETE RESTRICT,
    status               TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'received', 'cancelled')),
    invoice_reference    TEXT,
    normalized_reference TEXT,
    purchase_date        TEXT    NOT NULL CHECK (
                             length(purchase_date) = 10
                             AND substr(purchase_date, 5, 1) = '-'
                             AND substr(purchase_date, 8, 1) = '-'
                         ),
    notes                TEXT,
    created_at           TEXT    NOT NULL,
    updated_at           TEXT    NOT NULL,
    received_at          TEXT,
    cancelled_at         TEXT,
    CHECK (
        (status = 'draft' AND received_at IS NULL AND cancelled_at IS NULL)
        OR (status = 'received' AND received_at IS NOT NULL AND cancelled_at IS NULL)
        OR (status = 'cancelled' AND received_at IS NULL AND cancelled_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX uq_purchases_supplier_reference
    ON purchases (supplier_id, normalized_reference)
    WHERE normalized_reference IS NOT NULL
      AND normalized_reference <> '';

CREATE INDEX idx_purchases_history_newest
    ON purchases (purchase_date DESC, id DESC);
CREATE INDEX idx_purchases_supplier_history
    ON purchases (supplier_id, purchase_date DESC, id DESC);
CREATE INDEX idx_purchases_status_history
    ON purchases (status, purchase_date DESC, id DESC);

CREATE TABLE purchase_lines (
    id               INTEGER PRIMARY KEY,
    purchase_id      INTEGER NOT NULL REFERENCES purchases (id) ON DELETE CASCADE,
    item_id          INTEGER NOT NULL REFERENCES items (id) ON DELETE RESTRICT,
    line_number      INTEGER NOT NULL CHECK (line_number > 0),
    quantity         INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost_minor  INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
    notes            TEXT,
    created_at       TEXT    NOT NULL,
    updated_at       TEXT    NOT NULL,
    UNIQUE (purchase_id, line_number),
    UNIQUE (purchase_id, item_id)
);

CREATE INDEX idx_purchase_lines_item_id ON purchase_lines (item_id);
