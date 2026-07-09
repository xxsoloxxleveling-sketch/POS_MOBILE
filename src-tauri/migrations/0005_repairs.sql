-- Phase 5A repair jobs backend foundation.
-- Forward-only. Never edit released migrations.
-- Money fields are integer minor units; rates are basis points.

ALTER TABLE customer_credit_ledger RENAME TO customer_credit_ledger_old;

CREATE TABLE customer_credit_ledger (
    id                  INTEGER PRIMARY KEY,
    customer_id          INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    source_type          TEXT    NOT NULL CHECK (source_type IN (
                            'sale',
                            'sale_return',
                            'credit_payment',
                            'adjustment',
                            'repair'
                        )),
    source_id            INTEGER NOT NULL,
    direction            TEXT    NOT NULL CHECK (direction IN ('increase', 'decrease')),
    amount_minor         INTEGER NOT NULL CHECK (amount_minor > 0),
    balance_after_minor  INTEGER NOT NULL CHECK (balance_after_minor >= 0),
    note                 TEXT,
    created_at           TEXT    NOT NULL,
    UNIQUE (customer_id, source_type, source_id, direction)
);

INSERT INTO customer_credit_ledger (
    id, customer_id, source_type, source_id, direction, amount_minor,
    balance_after_minor, note, created_at
)
SELECT
    id, customer_id, source_type, source_id, direction, amount_minor,
    balance_after_minor, note, created_at
FROM customer_credit_ledger_old
ORDER BY id;

DROP TABLE customer_credit_ledger_old;

CREATE INDEX idx_customer_credit_customer_created
    ON customer_credit_ledger (customer_id, created_at DESC, id DESC);

CREATE TABLE repair_jobs (
    id                              INTEGER PRIMARY KEY,
    repair_number                   TEXT    NOT NULL UNIQUE CHECK (length(trim(repair_number)) > 0),
    customer_id                     INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    customer_name_snapshot          TEXT    NOT NULL CHECK (length(trim(customer_name_snapshot)) > 0),
    customer_phone_snapshot         TEXT,
    device_type                     TEXT    NOT NULL CHECK (length(trim(device_type)) > 0),
    device_brand                    TEXT    NOT NULL CHECK (length(trim(device_brand)) > 0),
    device_model                    TEXT    NOT NULL CHECK (length(trim(device_model)) > 0),
    device_color                    TEXT,
    imei_serial                     TEXT,
    reported_fault                  TEXT    NOT NULL CHECK (length(trim(reported_fault)) > 0),
    intake_condition                TEXT,
    accessories_received            TEXT,
    access_state                    TEXT    NOT NULL CHECK (access_state IN (
                                        'device_supplied_unlocked',
                                        'customer_will_unlock',
                                        'access_unavailable',
                                        'not_required'
                                    )),
    technician_label_snapshot       TEXT,
    cashier_label_snapshot          TEXT,
    diagnosis                       TEXT,
    internal_notes                  TEXT,
    customer_visible_notes          TEXT,
    estimated_completion_date       TEXT,
    current_estimate_revision       INTEGER,
    approved_estimate_revision      INTEGER,
    status                          TEXT    NOT NULL DEFAULT 'received' CHECK (status IN (
                                        'received',
                                        'diagnosing',
                                        'awaiting_approval',
                                        'approved',
                                        'in_progress',
                                        'awaiting_part',
                                        'ready',
                                        'delivered',
                                        'unrepairable',
                                        'cancelled',
                                        'estimate_rejected'
                                    )),
    final_labor_subtotal_minor      INTEGER CHECK (final_labor_subtotal_minor IS NULL OR final_labor_subtotal_minor >= 0),
    final_parts_subtotal_minor      INTEGER CHECK (final_parts_subtotal_minor IS NULL OR final_parts_subtotal_minor >= 0),
    final_discount_minor            INTEGER CHECK (final_discount_minor IS NULL OR final_discount_minor >= 0),
    final_taxable_amount_minor      INTEGER CHECK (final_taxable_amount_minor IS NULL OR final_taxable_amount_minor >= 0),
    final_tax_enabled               INTEGER CHECK (final_tax_enabled IS NULL OR final_tax_enabled IN (0, 1)),
    final_tax_rate_basis_points     INTEGER CHECK (final_tax_rate_basis_points IS NULL OR final_tax_rate_basis_points BETWEEN 0 AND 10000),
    final_tax_total_minor           INTEGER CHECK (final_tax_total_minor IS NULL OR final_tax_total_minor >= 0),
    final_grand_total_minor         INTEGER CHECK (final_grand_total_minor IS NULL OR final_grand_total_minor >= 0),
    final_cash_card_paid_minor      INTEGER CHECK (final_cash_card_paid_minor IS NULL OR final_cash_card_paid_minor >= 0),
    final_credit_due_minor          INTEGER CHECK (final_credit_due_minor IS NULL OR final_credit_due_minor >= 0),
    final_change_due_minor          INTEGER CHECK (final_change_due_minor IS NULL OR final_change_due_minor >= 0),
    store_name_snapshot             TEXT,
    currency_code_snapshot          TEXT CHECK (
                                        currency_code_snapshot IS NULL
                                        OR (
                                            length(currency_code_snapshot) = 3
                                            AND currency_code_snapshot = upper(currency_code_snapshot)
                                            AND currency_code_snapshot GLOB '[A-Z][A-Z][A-Z]'
                                        )
                                    ),
    receipt_footer_snapshot         TEXT,
    created_at                      TEXT    NOT NULL,
    updated_at                      TEXT    NOT NULL,
    approved_at                     TEXT,
    ready_at                        TEXT,
    delivered_at                    TEXT,
    cancelled_at                    TEXT,
    unrepairable_at                 TEXT,
    estimate_rejected_at            TEXT,
    CHECK (current_estimate_revision IS NULL OR current_estimate_revision > 0),
    CHECK (approved_estimate_revision IS NULL OR approved_estimate_revision > 0),
    CHECK (final_discount_minor IS NULL OR final_grand_total_minor IS NOT NULL),
    CHECK (final_credit_due_minor IS NULL OR final_credit_due_minor = 0 OR customer_id IS NOT NULL),
    CHECK (
        final_credit_due_minor IS NULL
        OR final_change_due_minor IS NULL
        OR final_credit_due_minor = 0
        OR final_change_due_minor = 0
    ),
    CHECK (
        status NOT IN ('delivered', 'unrepairable')
        OR (
            final_labor_subtotal_minor IS NOT NULL
            AND final_parts_subtotal_minor IS NOT NULL
            AND final_discount_minor IS NOT NULL
            AND final_taxable_amount_minor IS NOT NULL
            AND final_tax_enabled IS NOT NULL
            AND final_tax_rate_basis_points IS NOT NULL
            AND final_tax_total_minor IS NOT NULL
            AND final_grand_total_minor IS NOT NULL
            AND final_cash_card_paid_minor IS NOT NULL
            AND final_credit_due_minor IS NOT NULL
            AND final_change_due_minor IS NOT NULL
            AND final_cash_card_paid_minor + final_credit_due_minor = final_grand_total_minor + final_change_due_minor
        )
    ),
    CHECK (
        status NOT IN ('cancelled', 'estimate_rejected')
        OR (
            final_labor_subtotal_minor IS NULL
            AND final_parts_subtotal_minor IS NULL
            AND final_discount_minor IS NULL
            AND final_taxable_amount_minor IS NULL
            AND final_tax_enabled IS NULL
            AND final_tax_rate_basis_points IS NULL
            AND final_tax_total_minor IS NULL
            AND final_grand_total_minor IS NULL
            AND final_cash_card_paid_minor IS NULL
            AND final_credit_due_minor IS NULL
            AND final_change_due_minor IS NULL
        )
    ),
    CHECK (
        (status = 'ready' AND ready_at IS NOT NULL AND delivered_at IS NULL AND cancelled_at IS NULL AND unrepairable_at IS NULL AND estimate_rejected_at IS NULL)
        OR (status = 'delivered' AND delivered_at IS NOT NULL AND cancelled_at IS NULL AND unrepairable_at IS NULL AND estimate_rejected_at IS NULL)
        OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND delivered_at IS NULL AND unrepairable_at IS NULL AND estimate_rejected_at IS NULL)
        OR (status = 'unrepairable' AND unrepairable_at IS NOT NULL AND delivered_at IS NULL AND cancelled_at IS NULL AND estimate_rejected_at IS NULL)
        OR (status = 'estimate_rejected' AND estimate_rejected_at IS NOT NULL AND delivered_at IS NULL AND cancelled_at IS NULL AND unrepairable_at IS NULL)
        OR (status NOT IN ('ready', 'delivered', 'cancelled', 'unrepairable', 'estimate_rejected') AND delivered_at IS NULL AND cancelled_at IS NULL AND unrepairable_at IS NULL AND estimate_rejected_at IS NULL)
    )
);

CREATE INDEX idx_repair_jobs_status_created
    ON repair_jobs (status, created_at DESC, id DESC);
CREATE INDEX idx_repair_jobs_customer_created
    ON repair_jobs (customer_id, created_at DESC, id DESC);
CREATE INDEX idx_repair_jobs_promised
    ON repair_jobs (estimated_completion_date, id DESC);
CREATE INDEX idx_repair_jobs_imei_serial
    ON repair_jobs (imei_serial)
    WHERE imei_serial IS NOT NULL AND imei_serial <> '';

CREATE TABLE repair_estimate_revisions (
    id                          INTEGER PRIMARY KEY,
    repair_id                   INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    revision_number             INTEGER NOT NULL CHECK (revision_number > 0),
    status                      TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'superseded', 'rejected')),
    repair_discount_minor       INTEGER NOT NULL DEFAULT 0 CHECK (repair_discount_minor >= 0),
    labor_subtotal_minor        INTEGER NOT NULL DEFAULT 0 CHECK (labor_subtotal_minor >= 0),
    parts_subtotal_minor        INTEGER NOT NULL DEFAULT 0 CHECK (parts_subtotal_minor >= 0),
    taxable_amount_minor        INTEGER NOT NULL DEFAULT 0 CHECK (taxable_amount_minor >= 0),
    tax_enabled                 INTEGER NOT NULL DEFAULT 0 CHECK (tax_enabled IN (0, 1)),
    tax_rate_basis_points       INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_basis_points BETWEEN 0 AND 10000),
    tax_total_minor             INTEGER NOT NULL DEFAULT 0 CHECK (tax_total_minor >= 0),
    grand_total_minor           INTEGER NOT NULL DEFAULT 0 CHECK (grand_total_minor >= 0),
    created_at                  TEXT    NOT NULL,
    approved_at                 TEXT,
    CHECK (repair_discount_minor <= labor_subtotal_minor + parts_subtotal_minor),
    CHECK (
        (status = 'approved' AND approved_at IS NOT NULL)
        OR (status <> 'approved')
    ),
    UNIQUE (repair_id, revision_number)
);

CREATE UNIQUE INDEX uq_repair_estimate_current_draft
    ON repair_estimate_revisions (repair_id)
    WHERE status = 'draft';
CREATE INDEX idx_repair_estimate_revisions_repair
    ON repair_estimate_revisions (repair_id, revision_number DESC);

CREATE TABLE repair_operations (
    id                   INTEGER PRIMARY KEY,
    repair_id            INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    operation_type       TEXT    NOT NULL CHECK (operation_type IN (
                             'create_repair',
                             'approve_estimate',
                             'reject_estimate',
                             'advance_payment',
                             'advance_refund',
                             'consume_part',
                             'restore_part',
                             'deliver',
                             'cancel',
                             'mark_unrepairable'
                         )),
    idempotency_key      TEXT    NOT NULL CHECK (length(trim(idempotency_key)) > 0 AND length(idempotency_key) <= 128),
    intent_snapshot_json TEXT    NOT NULL CHECK (length(trim(intent_snapshot_json)) > 0),
    result_snapshot_json TEXT    NOT NULL CHECK (length(trim(result_snapshot_json)) > 0),
    created_at           TEXT    NOT NULL,
    UNIQUE (operation_type, idempotency_key)
);

CREATE INDEX idx_repair_operations_repair_created
    ON repair_operations (repair_id, created_at DESC, id DESC);

CREATE TABLE repair_status_history (
    id              INTEGER PRIMARY KEY,
    repair_id       INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    previous_status TEXT,
    new_status      TEXT    NOT NULL CHECK (new_status IN (
                        'received',
                        'diagnosing',
                        'awaiting_approval',
                        'approved',
                        'in_progress',
                        'awaiting_part',
                        'ready',
                        'delivered',
                        'unrepairable',
                        'cancelled',
                        'estimate_rejected'
                    )),
    reason_note     TEXT,
    actor_label     TEXT,
    changed_at      TEXT    NOT NULL
);

CREATE INDEX idx_repair_status_history_repair_changed
    ON repair_status_history (repair_id, changed_at, id);

CREATE TABLE repair_labor_lines (
    id                         INTEGER PRIMARY KEY,
    repair_id                  INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    estimate_revision          INTEGER NOT NULL CHECK (estimate_revision > 0),
    line_number                INTEGER NOT NULL CHECK (line_number > 0),
    description                TEXT    NOT NULL CHECK (length(trim(description)) > 0),
    quantity_units             INTEGER NOT NULL DEFAULT 1 CHECK (quantity_units > 0),
    unit_price_minor           INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    line_discount_minor        INTEGER NOT NULL DEFAULT 0 CHECK (line_discount_minor >= 0),
    line_subtotal_minor        INTEGER NOT NULL CHECK (line_subtotal_minor >= 0),
    line_taxable_minor         INTEGER NOT NULL CHECK (line_taxable_minor >= 0),
    line_tax_minor             INTEGER NOT NULL CHECK (line_tax_minor >= 0),
    line_total_minor           INTEGER NOT NULL CHECK (line_total_minor >= 0),
    locked                     INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
    created_at                 TEXT    NOT NULL,
    updated_at                 TEXT    NOT NULL,
    CHECK (line_discount_minor <= line_subtotal_minor),
    CHECK (line_taxable_minor <= line_subtotal_minor),
    UNIQUE (repair_id, estimate_revision, line_number),
    FOREIGN KEY (repair_id, estimate_revision)
        REFERENCES repair_estimate_revisions (repair_id, revision_number) ON DELETE RESTRICT
);

CREATE INDEX idx_repair_labor_lines_repair_revision
    ON repair_labor_lines (repair_id, estimate_revision, line_number);

CREATE TABLE repair_parts (
    id                         INTEGER PRIMARY KEY,
    repair_id                  INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    estimate_revision          INTEGER NOT NULL CHECK (estimate_revision > 0),
    item_id                    INTEGER REFERENCES items (id) ON DELETE RESTRICT,
    line_number                INTEGER NOT NULL CHECK (line_number > 0),
    item_name_snapshot         TEXT    NOT NULL CHECK (length(trim(item_name_snapshot)) > 0),
    item_sku_snapshot          TEXT,
    barcode_snapshot           TEXT,
    track_stock_snapshot       INTEGER NOT NULL CHECK (track_stock_snapshot IN (0, 1)),
    is_service_snapshot        INTEGER NOT NULL CHECK (is_service_snapshot IN (0, 1)),
    requested_quantity         INTEGER NOT NULL CHECK (requested_quantity > 0),
    consumed_quantity          INTEGER NOT NULL DEFAULT 0 CHECK (consumed_quantity >= 0),
    restored_quantity          INTEGER NOT NULL DEFAULT 0 CHECK (restored_quantity >= 0),
    unit_selling_price_minor   INTEGER NOT NULL CHECK (unit_selling_price_minor >= 0),
    line_discount_minor        INTEGER NOT NULL DEFAULT 0 CHECK (line_discount_minor >= 0),
    line_subtotal_minor        INTEGER NOT NULL CHECK (line_subtotal_minor >= 0),
    line_taxable_minor         INTEGER NOT NULL CHECK (line_taxable_minor >= 0),
    line_tax_minor             INTEGER NOT NULL CHECK (line_tax_minor >= 0),
    line_total_minor           INTEGER NOT NULL CHECK (line_total_minor >= 0),
    locked                     INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
    created_at                 TEXT    NOT NULL,
    updated_at                 TEXT    NOT NULL,
    CHECK (line_discount_minor <= line_subtotal_minor),
    CHECK (line_taxable_minor <= line_subtotal_minor),
    CHECK (consumed_quantity <= requested_quantity),
    CHECK (restored_quantity <= consumed_quantity),
    UNIQUE (repair_id, estimate_revision, line_number),
    FOREIGN KEY (repair_id, estimate_revision)
        REFERENCES repair_estimate_revisions (repair_id, revision_number) ON DELETE RESTRICT
);

CREATE INDEX idx_repair_parts_repair_revision
    ON repair_parts (repair_id, estimate_revision, line_number);
CREATE INDEX idx_repair_parts_item
    ON repair_parts (item_id);

CREATE TABLE repair_part_events (
    id                         INTEGER PRIMARY KEY,
    repair_id                  INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    repair_part_id             INTEGER NOT NULL REFERENCES repair_parts (id) ON DELETE RESTRICT,
    operation_id               INTEGER NOT NULL REFERENCES repair_operations (id) ON DELETE RESTRICT,
    event_type                 TEXT    NOT NULL CHECK (event_type IN ('consume', 'restore')),
    quantity                   INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost_minor            INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
    total_cost_minor           INTEGER NOT NULL CHECK (total_cost_minor >= 0),
    original_consume_event_id  INTEGER REFERENCES repair_part_events (id) ON DELETE RESTRICT,
    created_at                 TEXT    NOT NULL,
    CHECK (
        (event_type = 'consume' AND original_consume_event_id IS NULL)
        OR (event_type = 'restore' AND original_consume_event_id IS NOT NULL)
    )
);

CREATE INDEX idx_repair_part_events_part
    ON repair_part_events (repair_part_id, created_at, id);
CREATE INDEX idx_repair_part_events_repair
    ON repair_part_events (repair_id, created_at, id);
CREATE INDEX idx_repair_part_events_original_consume
    ON repair_part_events (original_consume_event_id);

CREATE UNIQUE INDEX uq_stock_movements_repair_part_event
    ON stock_movements (source_type, source_id)
    WHERE source_type = 'repair_part_event';

CREATE TABLE repair_payment_events (
    id                  INTEGER PRIMARY KEY,
    repair_id           INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    operation_id        INTEGER NOT NULL UNIQUE REFERENCES repair_operations (id) ON DELETE RESTRICT,
    event_type          TEXT    NOT NULL CHECK (event_type IN ('advance_payment', 'advance_refund', 'final_payment')),
    stage               TEXT    NOT NULL CHECK (stage IN ('advance', 'final')),
    cash_amount_minor   INTEGER NOT NULL DEFAULT 0 CHECK (cash_amount_minor >= 0),
    card_amount_minor   INTEGER NOT NULL DEFAULT 0 CHECK (card_amount_minor >= 0),
    card_reference      TEXT,
    reason              TEXT,
    created_at          TEXT    NOT NULL,
    CHECK (cash_amount_minor + card_amount_minor > 0),
    CHECK (card_amount_minor = 0 OR length(trim(COALESCE(card_reference, ''))) > 0),
    CHECK (
        (event_type = 'final_payment' AND stage = 'final')
        OR (event_type IN ('advance_payment', 'advance_refund') AND stage = 'advance')
    )
);

CREATE INDEX idx_repair_payment_events_repair
    ON repair_payment_events (repair_id, created_at, id);

CREATE TABLE repair_documents (
    id                INTEGER PRIMARY KEY,
    repair_id         INTEGER NOT NULL REFERENCES repair_jobs (id) ON DELETE RESTRICT,
    document_type     TEXT    NOT NULL CHECK (document_type IN (
                          'job_sheet',
                          'estimate',
                          'final_receipt',
                          'cancellation',
                          'unrepairable'
                      )),
    revision_number   INTEGER NOT NULL CHECK (revision_number > 0),
    operation_id      INTEGER REFERENCES repair_operations (id) ON DELETE RESTRICT,
    snapshot_json     TEXT    NOT NULL CHECK (length(trim(snapshot_json)) > 0),
    created_at        TEXT    NOT NULL,
    UNIQUE (repair_id, document_type, revision_number)
);

CREATE INDEX idx_repair_documents_repair_type
    ON repair_documents (repair_id, document_type, revision_number);
CREATE UNIQUE INDEX uq_repair_documents_job_sheet
    ON repair_documents (repair_id)
    WHERE document_type = 'job_sheet';
CREATE UNIQUE INDEX uq_repair_documents_final_receipt
    ON repair_documents (repair_id)
    WHERE document_type = 'final_receipt';
