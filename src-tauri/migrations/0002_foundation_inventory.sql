-- Phase 1B-2 foundation inventory schema.
-- Forward-only. Never edit this file after it has been released.
-- Money fields are stored as integer minor units; quantities as integers.
-- Timestamps are caller-supplied ISO-8601 UTC strings (no CURRENT_TIMESTAMP).

-- Device models belong to a brand. Deactivated via is_active so history stays
-- queryable; a referenced brand cannot be deleted (RESTRICT).
CREATE TABLE device_models (
    id              INTEGER PRIMARY KEY,
    brand_id        INTEGER NOT NULL REFERENCES brands (id) ON DELETE RESTRICT,
    name            TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    normalized_name TEXT    NOT NULL CHECK (length(trim(normalized_name)) > 0),
    model_code      TEXT,
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL,
    UNIQUE (brand_id, normalized_name)
);

CREATE INDEX idx_device_models_brand_id ON device_models (brand_id);

-- Part types classify items (e.g. screen, battery). Case-insensitive unique.
CREATE TABLE part_types (
    id              INTEGER PRIMARY KEY,
    name            TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    normalized_name TEXT    NOT NULL CHECK (length(trim(normalized_name)) > 0),
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL
);

CREATE UNIQUE INDEX idx_part_types_normalized_name ON part_types (normalized_name);
CREATE INDEX idx_part_types_is_active ON part_types (is_active);

-- Suppliers. Foundation contact fields only; accounting arrives in a later phase.
CREATE TABLE suppliers (
    id              INTEGER PRIMARY KEY,
    name            TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    normalized_name TEXT    NOT NULL CHECK (length(trim(normalized_name)) > 0),
    phone           TEXT,
    email           TEXT,
    address         TEXT,
    notes           TEXT,
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL
);

CREATE UNIQUE INDEX idx_suppliers_normalized_name ON suppliers (normalized_name);
CREATE INDEX idx_suppliers_is_active ON suppliers (is_active);

-- Customers. Foundation contact fields only; the credit ledger arrives later.
-- credit_limit_minor is an optional cap in integer minor units and cannot be
-- negative. normalized_phone is uniquely indexed only when present and non-empty.
CREATE TABLE customers (
    id                 INTEGER PRIMARY KEY,
    name               TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    phone              TEXT,
    normalized_phone   TEXT,
    alternate_phone    TEXT,
    email              TEXT,
    address            TEXT,
    notes              TEXT,
    credit_limit_minor INTEGER CHECK (credit_limit_minor IS NULL OR credit_limit_minor >= 0),
    is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at         TEXT    NOT NULL,
    updated_at         TEXT    NOT NULL
);

CREATE UNIQUE INDEX idx_customers_normalized_phone ON customers (normalized_phone)
    WHERE normalized_phone IS NOT NULL AND normalized_phone <> '';
CREATE INDEX idx_customers_is_active ON customers (is_active);

-- Items are the sellable/stockable master records. SKU is the stable unique
-- identifier; barcode is optionally unique when present. on_hand_quantity is
-- intentionally unconstrained in sign to allow a future negative-stock mode.
CREATE TABLE items (
    id                  INTEGER PRIMARY KEY,
    sku                 TEXT    NOT NULL UNIQUE,
    barcode             TEXT,
    name                TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    normalized_name     TEXT    NOT NULL CHECK (length(trim(normalized_name)) > 0),
    brand_id            INTEGER REFERENCES brands (id) ON DELETE RESTRICT,
    category_id         INTEGER NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
    part_type_id        INTEGER REFERENCES part_types (id) ON DELETE RESTRICT,
    primary_supplier_id INTEGER REFERENCES suppliers (id) ON DELETE SET NULL,
    description         TEXT,
    image_path          TEXT,
    sale_price_minor    INTEGER NOT NULL DEFAULT 0 CHECK (sale_price_minor >= 0),
    average_cost_minor  INTEGER NOT NULL DEFAULT 0 CHECK (average_cost_minor >= 0),
    on_hand_quantity    INTEGER NOT NULL DEFAULT 0,
    reorder_threshold   INTEGER NOT NULL DEFAULT 0 CHECK (reorder_threshold >= 0),
    track_stock         INTEGER NOT NULL DEFAULT 1 CHECK (track_stock IN (0, 1)),
    is_service          INTEGER NOT NULL DEFAULT 0 CHECK (is_service IN (0, 1)),
    is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at          TEXT    NOT NULL,
    updated_at          TEXT    NOT NULL,
    archived_at         TEXT
);

CREATE UNIQUE INDEX idx_items_barcode ON items (barcode)
    WHERE barcode IS NOT NULL AND barcode <> '';
CREATE INDEX idx_items_normalized_name ON items (normalized_name);
CREATE INDEX idx_items_brand_id ON items (brand_id);
CREATE INDEX idx_items_category_id ON items (category_id);
CREATE INDEX idx_items_part_type_id ON items (part_type_id);
CREATE INDEX idx_items_primary_supplier_id ON items (primary_supplier_id);
CREATE INDEX idx_items_is_active ON items (is_active);
CREATE INDEX idx_items_archived_at ON items (archived_at);

-- Item-to-device compatibility. Composite key rejects duplicate pairs; both
-- sides cascade so compatibility rows disappear with their referenced records.
CREATE TABLE item_compatibility (
    item_id         INTEGER NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    device_model_id INTEGER NOT NULL REFERENCES device_models (id) ON DELETE CASCADE,
    created_at      TEXT    NOT NULL,
    PRIMARY KEY (item_id, device_model_id)
);

CREATE INDEX idx_item_compatibility_device_model_id
    ON item_compatibility (device_model_id);

-- Auditable stock movements. Append-only ledger of every quantity change.
-- quantity_delta is never zero; movement_type is constrained to the known set;
-- source_type and source_id are present together or absent together.
CREATE TABLE stock_movements (
    id              INTEGER PRIMARY KEY,
    item_id         INTEGER NOT NULL REFERENCES items (id) ON DELETE RESTRICT,
    quantity_delta  INTEGER NOT NULL CHECK (quantity_delta <> 0),
    movement_type   TEXT    NOT NULL CHECK (movement_type IN (
                        'opening_balance',
                        'purchase_receipt',
                        'sale',
                        'customer_return',
                        'supplier_return',
                        'repair_use',
                        'repair_reversal',
                        'manual_increase',
                        'manual_decrease',
                        'damage',
                        'internal_use',
                        'correction'
                    )),
    source_type     TEXT,
    source_id       INTEGER,
    unit_cost_minor INTEGER CHECK (unit_cost_minor IS NULL OR unit_cost_minor >= 0),
    note            TEXT,
    actor_id        INTEGER,
    created_at      TEXT    NOT NULL,
    CHECK (
        (source_type IS NULL AND source_id IS NULL)
        OR (source_type IS NOT NULL AND source_id IS NOT NULL)
    )
);

CREATE INDEX idx_stock_movements_item_id_created_at
    ON stock_movements (item_id, created_at);
CREATE INDEX idx_stock_movements_movement_type ON stock_movements (movement_type);

-- Append-only audit trail. No staff-user foreign key yet: staff_users does not
-- exist; actor_id is a loose reference to be tightened in a later phase.
CREATE TABLE audit_log (
    id            INTEGER PRIMARY KEY,
    action        TEXT    NOT NULL,
    entity_type   TEXT    NOT NULL,
    entity_id     INTEGER,
    actor_id      INTEGER,
    metadata_json TEXT,
    created_at    TEXT    NOT NULL
);

CREATE INDEX idx_audit_log_entity ON audit_log (entity_type, entity_id);

-- Backup run history. Status is constrained to the known lifecycle states.
-- Backup/restore behavior itself is implemented in a later phase.
CREATE TABLE backup_history (
    id            INTEGER PRIMARY KEY,
    status        TEXT    NOT NULL CHECK (status IN ('started', 'completed', 'failed')),
    file_name     TEXT,
    size_bytes    INTEGER CHECK (size_bytes IS NULL OR size_bytes >= 0),
    checksum      TEXT,
    error_message TEXT,
    started_at    TEXT    NOT NULL,
    completed_at  TEXT
);

CREATE INDEX idx_backup_history_started_at ON backup_history (started_at);
