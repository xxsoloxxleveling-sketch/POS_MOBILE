-- Phase 4 POS and sales schema.
-- Forward-only. Never edit released migrations.
-- Money fields are stored as integer minor units; rates are basis points.
-- Receipt, tax, customer, item, price, cost, discount, and cashier fields are
-- snapshotted so completed financial history does not depend on current master
-- data or store settings.

CREATE TABLE sales (
    id                            INTEGER PRIMARY KEY,
    receipt_number                TEXT,
    status                        TEXT    NOT NULL CHECK (status IN (
                                      'held',
                                      'completed',
                                      'partially_returned',
                                      'returned',
                                      'cancelled'
                                  )),
    customer_id                   INTEGER REFERENCES customers (id) ON DELETE RESTRICT,
    idempotency_key               TEXT,
    store_name_snapshot           TEXT    NOT NULL,
    currency_code_snapshot        TEXT    NOT NULL CHECK (
                                      length(currency_code_snapshot) = 3
                                      AND currency_code_snapshot = upper(currency_code_snapshot)
                                      AND currency_code_snapshot GLOB '[A-Z][A-Z][A-Z]'
                                  ),
    receipt_footer_snapshot       TEXT,
    cashier_label_snapshot        TEXT    NOT NULL CHECK (length(trim(cashier_label_snapshot)) > 0),
    sale_discount_minor           INTEGER NOT NULL DEFAULT 0 CHECK (sale_discount_minor >= 0),
    tax_enabled                   INTEGER NOT NULL DEFAULT 0 CHECK (tax_enabled IN (0, 1)),
    tax_rate_basis_points         INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_basis_points BETWEEN 0 AND 10000),
    subtotal_minor                INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
    line_discount_total_minor     INTEGER NOT NULL DEFAULT 0 CHECK (line_discount_total_minor >= 0),
    taxable_amount_minor          INTEGER NOT NULL DEFAULT 0 CHECK (taxable_amount_minor >= 0),
    tax_total_minor               INTEGER NOT NULL DEFAULT 0 CHECK (tax_total_minor >= 0),
    grand_total_minor             INTEGER NOT NULL DEFAULT 0 CHECK (grand_total_minor >= 0),
    amount_paid_minor             INTEGER NOT NULL DEFAULT 0 CHECK (amount_paid_minor >= 0),
    credit_due_minor              INTEGER NOT NULL DEFAULT 0 CHECK (credit_due_minor >= 0),
    change_due_minor              INTEGER NOT NULL DEFAULT 0 CHECK (change_due_minor >= 0),
    notes                         TEXT,
    created_at                    TEXT    NOT NULL,
    updated_at                    TEXT    NOT NULL,
    held_at                       TEXT,
    completed_at                  TEXT,
    cancelled_at                  TEXT,
    returned_at                   TEXT,
    CHECK (sale_discount_minor <= subtotal_minor),
    CHECK (line_discount_total_minor <= subtotal_minor),
    CHECK (taxable_amount_minor <= subtotal_minor),
    CHECK (credit_due_minor = 0 OR customer_id IS NOT NULL),
    CHECK (change_due_minor = 0 OR credit_due_minor = 0),
    CHECK (
        status IN ('held', 'cancelled')
        OR amount_paid_minor + credit_due_minor = grand_total_minor + change_due_minor
    ),
    CHECK (
        (status = 'held'
            AND held_at IS NOT NULL
            AND completed_at IS NULL
            AND cancelled_at IS NULL
            AND returned_at IS NULL
            AND receipt_number IS NULL)
        OR (status = 'cancelled'
            AND held_at IS NOT NULL
            AND cancelled_at IS NOT NULL
            AND completed_at IS NULL
            AND returned_at IS NULL
            AND receipt_number IS NULL)
        OR (status = 'completed'
            AND completed_at IS NOT NULL
            AND cancelled_at IS NULL
            AND returned_at IS NULL
            AND receipt_number IS NOT NULL)
        OR (status = 'partially_returned'
            AND completed_at IS NOT NULL
            AND cancelled_at IS NULL
            AND returned_at IS NULL
            AND receipt_number IS NOT NULL)
        OR (status = 'returned'
            AND completed_at IS NOT NULL
            AND returned_at IS NOT NULL
            AND cancelled_at IS NULL
            AND receipt_number IS NOT NULL)
    )
);

CREATE UNIQUE INDEX uq_sales_receipt_number
    ON sales (receipt_number)
    WHERE receipt_number IS NOT NULL AND receipt_number <> '';

CREATE UNIQUE INDEX uq_sales_idempotency_key
    ON sales (idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE INDEX idx_sales_status_completed_at ON sales (status, completed_at DESC, id DESC);
CREATE INDEX idx_sales_customer_completed_at ON sales (customer_id, completed_at DESC, id DESC);
CREATE INDEX idx_sales_created_at ON sales (created_at DESC, id DESC);

CREATE TABLE sale_lines (
    id                            INTEGER PRIMARY KEY,
    sale_id                       INTEGER NOT NULL REFERENCES sales (id) ON DELETE RESTRICT,
    item_id                       INTEGER NOT NULL REFERENCES items (id) ON DELETE RESTRICT,
    line_number                   INTEGER NOT NULL CHECK (line_number > 0),
    item_name_snapshot            TEXT    NOT NULL CHECK (length(trim(item_name_snapshot)) > 0),
    item_sku_snapshot             TEXT    NOT NULL CHECK (length(trim(item_sku_snapshot)) > 0),
    barcode_snapshot              TEXT,
    quantity                      INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_minor              INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    unit_cost_minor               INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
    line_discount_minor           INTEGER NOT NULL DEFAULT 0 CHECK (line_discount_minor >= 0),
    sale_discount_allocated_minor INTEGER NOT NULL DEFAULT 0 CHECK (sale_discount_allocated_minor >= 0),
    tax_rate_basis_points         INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_basis_points BETWEEN 0 AND 10000),
    line_subtotal_minor           INTEGER NOT NULL CHECK (line_subtotal_minor >= 0),
    line_taxable_minor            INTEGER NOT NULL CHECK (line_taxable_minor >= 0),
    line_tax_minor                INTEGER NOT NULL CHECK (line_tax_minor >= 0),
    line_total_minor              INTEGER NOT NULL CHECK (line_total_minor >= 0),
    track_stock_snapshot          INTEGER NOT NULL CHECK (track_stock_snapshot IN (0, 1)),
    is_service_snapshot           INTEGER NOT NULL CHECK (is_service_snapshot IN (0, 1)),
    returned_quantity             INTEGER NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0),
    created_at                    TEXT    NOT NULL,
    CHECK (line_discount_minor + sale_discount_allocated_minor <= line_subtotal_minor),
    CHECK (line_taxable_minor <= line_subtotal_minor),
    CHECK (returned_quantity <= quantity),
    UNIQUE (sale_id, line_number),
    UNIQUE (sale_id, item_id)
);

CREATE INDEX idx_sale_lines_item_id ON sale_lines (item_id);
CREATE INDEX idx_sale_lines_sku_snapshot ON sale_lines (item_sku_snapshot);
CREATE INDEX idx_sale_lines_name_snapshot ON sale_lines (item_name_snapshot);

CREATE TABLE sale_payments (
    id                INTEGER PRIMARY KEY,
    sale_id           INTEGER NOT NULL REFERENCES sales (id) ON DELETE RESTRICT,
    method            TEXT    NOT NULL CHECK (method IN ('cash', 'card')),
    amount_minor      INTEGER NOT NULL CHECK (amount_minor > 0),
    reference         TEXT,
    created_at        TEXT    NOT NULL
);

CREATE INDEX idx_sale_payments_sale_id ON sale_payments (sale_id);
CREATE INDEX idx_sale_payments_method ON sale_payments (method);

CREATE TABLE customer_credit_ledger (
    id                  INTEGER PRIMARY KEY,
    customer_id          INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    source_type          TEXT    NOT NULL CHECK (source_type IN (
                            'sale',
                            'sale_return',
                            'credit_payment',
                            'adjustment'
                        )),
    source_id            INTEGER NOT NULL,
    direction            TEXT    NOT NULL CHECK (direction IN ('increase', 'decrease')),
    amount_minor         INTEGER NOT NULL CHECK (amount_minor > 0),
    balance_after_minor  INTEGER NOT NULL CHECK (balance_after_minor >= 0),
    note                 TEXT,
    created_at           TEXT    NOT NULL,
    UNIQUE (customer_id, source_type, source_id, direction)
);

CREATE INDEX idx_customer_credit_customer_created
    ON customer_credit_ledger (customer_id, created_at DESC, id DESC);

CREATE TABLE sale_returns (
    id                    INTEGER PRIMARY KEY,
    sale_id               INTEGER NOT NULL REFERENCES sales (id) ON DELETE RESTRICT,
    return_number         TEXT    NOT NULL UNIQUE,
    idempotency_key       TEXT,
    refund_total_minor    INTEGER NOT NULL CHECK (refund_total_minor >= 0),
    refund_paid_minor     INTEGER NOT NULL CHECK (refund_paid_minor >= 0),
    credit_adjusted_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_adjusted_minor >= 0),
    notes                 TEXT,
    created_at            TEXT    NOT NULL,
    CHECK (refund_paid_minor + credit_adjusted_minor = refund_total_minor)
);

CREATE UNIQUE INDEX uq_sale_returns_idempotency_key
    ON sale_returns (idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE INDEX idx_sale_returns_sale_id ON sale_returns (sale_id);
CREATE INDEX idx_sale_returns_created_at ON sale_returns (created_at DESC, id DESC);

CREATE TABLE sale_return_lines (
    id                         INTEGER PRIMARY KEY,
    return_id                  INTEGER NOT NULL REFERENCES sale_returns (id) ON DELETE RESTRICT,
    sale_line_id               INTEGER NOT NULL REFERENCES sale_lines (id) ON DELETE RESTRICT,
    item_id                    INTEGER NOT NULL REFERENCES items (id) ON DELETE RESTRICT,
    quantity                   INTEGER NOT NULL CHECK (quantity > 0),
    cumulative_quantity        INTEGER NOT NULL CHECK (cumulative_quantity > 0),
    unit_price_minor           INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    unit_cost_minor            INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
    discount_allocated_minor   INTEGER NOT NULL DEFAULT 0 CHECK (discount_allocated_minor >= 0),
    taxable_amount_minor       INTEGER NOT NULL CHECK (taxable_amount_minor >= 0),
    tax_refund_minor           INTEGER NOT NULL CHECK (tax_refund_minor >= 0),
    previous_refunded_minor    INTEGER NOT NULL DEFAULT 0 CHECK (previous_refunded_minor >= 0),
    line_refund_minor          INTEGER NOT NULL CHECK (line_refund_minor >= 0),
    cumulative_refund_minor    INTEGER NOT NULL CHECK (cumulative_refund_minor >= 0),
    restore_stock              INTEGER NOT NULL CHECK (restore_stock IN (0, 1)),
    created_at                 TEXT    NOT NULL,
    UNIQUE (return_id, sale_line_id),
    CHECK (cumulative_refund_minor >= previous_refunded_minor),
    CHECK (line_refund_minor = cumulative_refund_minor - previous_refunded_minor)
);

CREATE INDEX idx_sale_return_lines_sale_line_id ON sale_return_lines (sale_line_id);
CREATE INDEX idx_sale_return_lines_item_id ON sale_return_lines (item_id);

CREATE TABLE sale_refunds (
    id               INTEGER PRIMARY KEY,
    return_id        INTEGER NOT NULL REFERENCES sale_returns (id) ON DELETE RESTRICT,
    method           TEXT    NOT NULL CHECK (method IN ('cash', 'card', 'credit_adjustment')),
    amount_minor     INTEGER NOT NULL CHECK (amount_minor > 0),
    reference        TEXT,
    created_at       TEXT    NOT NULL
);

CREATE INDEX idx_sale_refunds_return_id ON sale_refunds (return_id);
CREATE INDEX idx_sale_refunds_method ON sale_refunds (method);
