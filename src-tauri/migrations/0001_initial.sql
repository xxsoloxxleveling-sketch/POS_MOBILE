-- Phase 1B-1 initial schema.
-- Forward-only. Never edit this file after it has been released.
-- Money and rate fields are stored as integer minor units / basis points.

-- Single-row shop profile and application preferences.
-- Enforced as a singleton via the CHECK on id so settings are read/written in place.
CREATE TABLE store_settings (
    id                            INTEGER PRIMARY KEY CHECK (id = 1),
    store_name                    TEXT    NOT NULL DEFAULT '',
    currency_code                 TEXT    NOT NULL DEFAULT 'PKR',
    locale                        TEXT    NOT NULL DEFAULT 'en-PK',
    timezone                      TEXT    NOT NULL DEFAULT 'Asia/Karachi',
    tax_enabled                   INTEGER NOT NULL DEFAULT 0 CHECK (tax_enabled IN (0, 1)),
    default_tax_rate_basis_points INTEGER NOT NULL DEFAULT 0 CHECK (default_tax_rate_basis_points >= 0),
    daily_sales_target_minor      INTEGER NOT NULL DEFAULT 0 CHECK (daily_sales_target_minor >= 0),
    receipt_footer                TEXT,
    created_at                    TEXT    NOT NULL,
    updated_at                    TEXT    NOT NULL
);

-- Seed the singleton row with the documented shop defaults.
INSERT INTO store_settings (
    id, store_name, currency_code, locale, timezone,
    tax_enabled, default_tax_rate_basis_points, daily_sales_target_minor,
    receipt_footer, created_at, updated_at
) VALUES (
    1, '', 'PKR', 'en-PK', 'Asia/Karachi',
    0, 0, 0,
    NULL, '1970-01-01T00:00:00Z', '1970-01-01T00:00:00Z'
);

-- Product brands. Deactivated via is_active so history stays queryable.
CREATE TABLE brands (
    id              INTEGER PRIMARY KEY,
    name            TEXT    NOT NULL,
    normalized_name TEXT    NOT NULL,
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL
);

CREATE UNIQUE INDEX idx_brands_normalized_name ON brands (normalized_name);
CREATE INDEX idx_brands_is_active ON brands (is_active);

-- Product categories. Same shape and deactivation rules as brands.
CREATE TABLE categories (
    id              INTEGER PRIMARY KEY,
    name            TEXT    NOT NULL,
    normalized_name TEXT    NOT NULL,
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL
);

CREATE UNIQUE INDEX idx_categories_normalized_name ON categories (normalized_name);
CREATE INDEX idx_categories_is_active ON categories (is_active);
