//! Rust-owned SQLite access for the POS application.
//!
//! The backend is the sole owner of the SQLite database. Connections are
//! created here with foreign-key enforcement, a busy timeout, and WAL journal
//! mode. Migrations are forward-only and embedded at compile time.

pub mod customer_credit;
pub mod expenses;
pub mod health;
pub mod items;
pub mod purchasing;
pub mod reference_data;
pub mod repairs;
pub mod reports;
pub mod sales;
pub mod store_settings;
pub mod support;

use std::path::{Path, PathBuf};

use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;
use tauri::{AppHandle, Manager};

pub use health::EXPECTED_SCHEMA_VERSION;

/// Embedded, forward-only migrations from `src-tauri/migrations`.
static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

/// File name of the production database inside the app-data directory.
const DATABASE_FILE_NAME: &str = "pos.db";

/// Busy timeout applied to every connection.
const BUSY_TIMEOUT_SECONDS: u64 = 5;

/// Handle to the backend-owned SQLite connection pool.
#[derive(Clone)]
pub struct Database {
    pool: SqlitePool,
}

impl Database {
    /// Borrow the underlying pool for query execution.
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    /// Resolve the production database path and open the pool.
    ///
    /// The database lives under the OS app-data directory so it is never
    /// stored inside the repository and is never automatically reset.
    pub async fn connect(app: &AppHandle) -> Result<Self, DatabaseError> {
        let path = resolve_database_path(app)?;
        Self::connect_at(&path).await
    }

    /// Open the pool at an explicit path. Used by production startup and tests.
    pub async fn connect_at(path: &Path) -> Result<Self, DatabaseError> {
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .foreign_keys(true)
            .busy_timeout(std::time::Duration::from_secs(BUSY_TIMEOUT_SECONDS))
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal);

        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await
            .map_err(|error| {
                dev_log(format_args!("pool connect failed: {error}"));
                DatabaseError::Connection
            })?;

        Ok(Self { pool })
    }

    /// Apply all pending migrations. Idempotent: a no-op when already current.
    pub async fn migrate(&self) -> Result<(), DatabaseError> {
        MIGRATOR.run(&self.pool).await.map_err(|error| {
            dev_log(format_args!("migration failed: {error}"));
            DatabaseError::Migration
        })
    }
}

/// Development-only stderr diagnostics. Compiled out of release builds and never
/// returned to the frontend, so no path or SQL detail can leak to the UI.
#[cfg(debug_assertions)]
pub(crate) fn dev_log(args: std::fmt::Arguments<'_>) {
    eprintln!("[db] {args}");
}

#[cfg(not(debug_assertions))]
pub(crate) fn dev_log(_args: std::fmt::Arguments<'_>) {}

/// Resolve `<app_data_dir>/pos.db`, creating the directory if needed.
fn resolve_database_path(app: &AppHandle) -> Result<PathBuf, DatabaseError> {
    let dir = app.path().app_data_dir().map_err(|error| {
        dev_log(format_args!("app_data_dir resolution failed: {error}"));
        DatabaseError::Connection
    })?;
    std::fs::create_dir_all(&dir).map_err(|error| {
        dev_log(format_args!("create app-data dir failed: {error}"));
        DatabaseError::Connection
    })?;
    let path = dir.join(DATABASE_FILE_NAME);
    dev_log(format_args!("database path: {}", path.display()));
    Ok(path)
}

/// Internal database failure categories.
///
/// Variants carry no dynamic detail so that nothing sensitive (paths, SQL,
/// row data) can leak to the frontend when these are mapped to `AppError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DatabaseError {
    Connection,
    Migration,
    Query,
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// Open a fresh, migrated database in an isolated temp directory.
    async fn fresh_db() -> (TempDir, Database) {
        let dir = TempDir::new().expect("temp dir");
        let path = dir.path().join("test.db");
        let db = Database::connect_at(&path).await.expect("connect");
        db.migrate().await.expect("migrate");
        (dir, db)
    }

    #[tokio::test]
    async fn migrates_to_latest_schema_version() {
        let (_dir, db) = fresh_db().await;
        assert_eq!(
            db.schema_version().await.expect("version"),
            EXPECTED_SCHEMA_VERSION
        );
    }

    #[tokio::test]
    async fn seed_tables_exist() {
        let (_dir, db) = fresh_db().await;
        for table in ["store_settings", "brands", "categories"] {
            let found: Option<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
            )
            .bind(table)
            .fetch_optional(db.pool())
            .await
            .expect("query");
            assert_eq!(found.as_deref(), Some(table), "missing table {table}");
        }
    }

    #[tokio::test]
    async fn store_settings_has_single_seed_row() {
        let (_dir, db) = fresh_db().await;
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM store_settings")
            .fetch_one(db.pool())
            .await
            .expect("count");
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn default_store_settings_match_shop_defaults() {
        let (_dir, db) = fresh_db().await;
        let (currency, locale, timezone, tax_enabled, tax_bps, target): (
            String,
            String,
            String,
            i64,
            i64,
            i64,
        ) = sqlx::query_as(
            "SELECT currency_code, locale, timezone, tax_enabled, \
             default_tax_rate_basis_points, daily_sales_target_minor \
             FROM store_settings WHERE id = 1",
        )
        .fetch_one(db.pool())
        .await
        .expect("settings row");
        assert_eq!(currency, "PKR");
        assert_eq!(locale, "en-PK");
        assert_eq!(timezone, "Asia/Karachi");
        assert_eq!(tax_enabled, 0);
        assert_eq!(tax_bps, 0);
        assert_eq!(target, 0);
    }

    #[tokio::test]
    async fn migrate_is_idempotent() {
        let (_dir, db) = fresh_db().await;
        db.migrate().await.expect("second migrate is a no-op");
        assert_eq!(
            db.schema_version().await.expect("version"),
            EXPECTED_SCHEMA_VERSION
        );
    }

    #[tokio::test]
    async fn foreign_keys_are_enabled() {
        let (_dir, db) = fresh_db().await;
        assert!(db.foreign_keys_enabled().await.expect("pragma"));
    }

    #[tokio::test]
    async fn duplicate_brand_normalized_name_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let insert = "INSERT INTO brands (name, normalized_name, created_at, updated_at) \
                      VALUES (?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')";
        sqlx::query(insert)
            .bind("Samsung")
            .bind("samsung")
            .execute(db.pool())
            .await
            .expect("first insert");
        let duplicate = sqlx::query(insert)
            .bind("SAMSUNG")
            .bind("samsung")
            .execute(db.pool())
            .await;
        assert!(
            duplicate.is_err(),
            "unique normalized_name must be enforced"
        );
    }

    #[tokio::test]
    async fn duplicate_category_normalized_name_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let insert = "INSERT INTO categories (name, normalized_name, created_at, updated_at) \
                      VALUES (?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')";
        sqlx::query(insert)
            .bind("Chargers")
            .bind("chargers")
            .execute(db.pool())
            .await
            .expect("first insert");
        let duplicate = sqlx::query(insert)
            .bind("CHARGERS")
            .bind("chargers")
            .execute(db.pool())
            .await;
        assert!(
            duplicate.is_err(),
            "unique normalized_name must be enforced"
        );
    }

    #[tokio::test]
    async fn brand_is_active_check_is_enforced() {
        let (_dir, db) = fresh_db().await;
        let result = sqlx::query(
            "INSERT INTO brands (name, normalized_name, is_active, created_at, updated_at) \
             VALUES ('X', 'x', 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(result.is_err(), "is_active CHECK must reject 2");
    }

    #[tokio::test]
    async fn separate_databases_are_isolated() {
        let (_dir_a, db_a) = fresh_db().await;
        let (_dir_b, db_b) = fresh_db().await;
        sqlx::query(
            "INSERT INTO brands (name, normalized_name, created_at, updated_at) \
             VALUES ('Nokia', 'nokia', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .execute(db_a.pool())
        .await
        .expect("insert into a");

        let count_a: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM brands")
            .fetch_one(db_a.pool())
            .await
            .expect("count a");
        let count_b: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM brands")
            .fetch_one(db_b.pool())
            .await
            .expect("count b");
        assert_eq!(count_a, 1);
        assert_eq!(count_b, 0, "second temp database must be independent");
    }

    #[tokio::test]
    async fn health_reports_healthy_after_migration() {
        let (_dir, db) = fresh_db().await;
        let health = db.health().await.expect("health");
        assert!(health.healthy);
        assert_eq!(health.schema_version, EXPECTED_SCHEMA_VERSION);
        assert!(health.foreign_keys_enabled);
        assert!(health.integrity_ok);
    }

    // ---- Phase 1B-2 foundation inventory schema ----

    /// Insert a brand and return its id.
    async fn insert_brand(db: &Database, name: &str, normalized: &str) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO brands (name, normalized_name, created_at, updated_at) \
             VALUES (?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(name)
        .bind(normalized)
        .fetch_one(db.pool())
        .await
        .expect("insert brand")
    }

    /// Insert a category and return its id.
    async fn insert_category(db: &Database, name: &str, normalized: &str) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO categories (name, normalized_name, created_at, updated_at) \
             VALUES (?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(name)
        .bind(normalized)
        .fetch_one(db.pool())
        .await
        .expect("insert category")
    }

    /// Insert a minimal valid item and return its id.
    async fn insert_item(db: &Database, sku: &str, category_id: i64) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO items (sku, name, normalized_name, category_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(sku)
        .bind("Item")
        .bind("item")
        .bind(category_id)
        .fetch_one(db.pool())
        .await
        .expect("insert item")
    }

    #[tokio::test]
    async fn schema_version_reports_latest() {
        let (_dir, db) = fresh_db().await;
        assert_eq!(
            db.schema_version().await.expect("version"),
            EXPECTED_SCHEMA_VERSION
        );
    }

    #[tokio::test]
    async fn foundation_tables_exist() {
        let (_dir, db) = fresh_db().await;
        for table in [
            "device_models",
            "part_types",
            "suppliers",
            "customers",
            "items",
            "item_compatibility",
            "stock_movements",
            "audit_log",
            "backup_history",
        ] {
            let found: Option<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
            )
            .bind(table)
            .fetch_optional(db.pool())
            .await
            .expect("query");
            assert_eq!(found.as_deref(), Some(table), "missing table {table}");
        }
    }

    #[tokio::test]
    async fn item_sku_is_unique() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        insert_item(&db, "SKU-1", category_id).await;
        let duplicate = sqlx::query(
            "INSERT INTO items (sku, name, normalized_name, category_id, created_at, updated_at) \
             VALUES ('SKU-1', 'Other', 'other', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .bind(category_id)
        .execute(db.pool())
        .await;
        assert!(duplicate.is_err(), "duplicate SKU must be rejected");
    }

    #[tokio::test]
    async fn nonempty_barcode_is_unique() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        let insert = "INSERT INTO items \
             (sku, barcode, name, normalized_name, category_id, created_at, updated_at) \
             VALUES (?, ?, 'Item', 'item', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')";
        sqlx::query(insert)
            .bind("SKU-1")
            .bind("BAR-1")
            .bind(category_id)
            .execute(db.pool())
            .await
            .expect("first barcode insert");
        let duplicate = sqlx::query(insert)
            .bind("SKU-2")
            .bind("BAR-1")
            .bind(category_id)
            .execute(db.pool())
            .await;
        assert!(
            duplicate.is_err(),
            "duplicate non-empty barcode must be rejected"
        );
    }

    #[tokio::test]
    async fn multiple_null_barcodes_are_allowed() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        insert_item(&db, "SKU-1", category_id).await;
        insert_item(&db, "SKU-2", category_id).await;
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM items WHERE barcode IS NULL")
            .fetch_one(db.pool())
            .await
            .expect("count");
        assert_eq!(count, 2, "multiple NULL barcodes must be allowed");
    }

    #[tokio::test]
    async fn device_model_requires_valid_brand() {
        let (_dir, db) = fresh_db().await;
        let brand_id = insert_brand(&db, "Samsung", "samsung").await;
        sqlx::query(
            "INSERT INTO device_models (brand_id, name, normalized_name, created_at, updated_at) \
             VALUES (?, 'Galaxy A10', 'galaxy a10', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .bind(brand_id)
        .execute(db.pool())
        .await
        .expect("valid device model");
        let orphan = sqlx::query(
            "INSERT INTO device_models (brand_id, name, normalized_name, created_at, updated_at) \
             VALUES (9999, 'Orphan', 'orphan', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(
            orphan.is_err(),
            "device model must reference an existing brand"
        );
    }

    #[tokio::test]
    async fn item_requires_valid_category() {
        let (_dir, db) = fresh_db().await;
        let orphan = sqlx::query(
            "INSERT INTO items (sku, name, normalized_name, category_id, created_at, updated_at) \
             VALUES ('SKU-1', 'Item', 'item', 9999, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(orphan.is_err(), "item must reference an existing category");
    }

    #[tokio::test]
    async fn referenced_brand_deletion_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let brand_id = insert_brand(&db, "Samsung", "samsung").await;
        sqlx::query(
            "INSERT INTO device_models (brand_id, name, normalized_name, created_at, updated_at) \
             VALUES (?, 'Galaxy', 'galaxy', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .bind(brand_id)
        .execute(db.pool())
        .await
        .expect("device model");
        let deletion = sqlx::query("DELETE FROM brands WHERE id = ?")
            .bind(brand_id)
            .execute(db.pool())
            .await;
        assert!(
            deletion.is_err(),
            "deleting a referenced brand must be restricted"
        );
    }

    #[tokio::test]
    async fn referenced_category_deletion_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        insert_item(&db, "SKU-1", category_id).await;
        let deletion = sqlx::query("DELETE FROM categories WHERE id = ?")
            .bind(category_id)
            .execute(db.pool())
            .await;
        assert!(
            deletion.is_err(),
            "deleting a referenced category must be restricted"
        );
    }

    #[tokio::test]
    async fn item_compatibility_pair_is_unique() {
        let (_dir, db) = fresh_db().await;
        let brand_id = insert_brand(&db, "Samsung", "samsung").await;
        let category_id = insert_category(&db, "Screens", "screens").await;
        let item_id = insert_item(&db, "SKU-1", category_id).await;
        let device_model_id: i64 = sqlx::query_scalar(
            "INSERT INTO device_models (brand_id, name, normalized_name, created_at, updated_at) \
             VALUES (?, 'Galaxy', 'galaxy', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') \
             RETURNING id",
        )
        .bind(brand_id)
        .fetch_one(db.pool())
        .await
        .expect("device model");
        let insert = "INSERT INTO item_compatibility (item_id, device_model_id, created_at) \
                      VALUES (?, ?, '2026-01-01T00:00:00Z')";
        sqlx::query(insert)
            .bind(item_id)
            .bind(device_model_id)
            .execute(db.pool())
            .await
            .expect("first compatibility row");
        let duplicate = sqlx::query(insert)
            .bind(item_id)
            .bind(device_model_id)
            .execute(db.pool())
            .await;
        assert!(
            duplicate.is_err(),
            "duplicate compatibility pair must be rejected"
        );
    }

    #[tokio::test]
    async fn negative_item_money_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        let result = sqlx::query(
            "INSERT INTO items \
             (sku, name, normalized_name, category_id, sale_price_minor, created_at, updated_at) \
             VALUES ('SKU-1', 'Item', 'item', ?, -1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .bind(category_id)
        .execute(db.pool())
        .await;
        assert!(
            result.is_err(),
            "negative sale_price_minor must be rejected"
        );
    }

    #[tokio::test]
    async fn negative_reorder_threshold_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        let result = sqlx::query(
            "INSERT INTO items \
             (sku, name, normalized_name, category_id, reorder_threshold, created_at, updated_at) \
             VALUES ('SKU-1', 'Item', 'item', ?, -1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .bind(category_id)
        .execute(db.pool())
        .await;
        assert!(
            result.is_err(),
            "negative reorder_threshold must be rejected"
        );
    }

    #[tokio::test]
    async fn stock_movement_zero_quantity_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        let item_id = insert_item(&db, "SKU-1", category_id).await;
        let result = sqlx::query(
            "INSERT INTO stock_movements (item_id, quantity_delta, movement_type, created_at) \
             VALUES (?, 0, 'correction', '2026-01-01T00:00:00Z')",
        )
        .bind(item_id)
        .execute(db.pool())
        .await;
        assert!(result.is_err(), "zero quantity_delta must be rejected");
    }

    #[tokio::test]
    async fn stock_movement_invalid_type_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        let item_id = insert_item(&db, "SKU-1", category_id).await;
        let result = sqlx::query(
            "INSERT INTO stock_movements (item_id, quantity_delta, movement_type, created_at) \
             VALUES (?, 1, 'not_a_type', '2026-01-01T00:00:00Z')",
        )
        .bind(item_id)
        .execute(db.pool())
        .await;
        assert!(result.is_err(), "invalid movement_type must be rejected");
    }

    #[tokio::test]
    async fn stock_movement_missing_source_pair_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Chargers", "chargers").await;
        let item_id = insert_item(&db, "SKU-1", category_id).await;
        let result = sqlx::query(
            "INSERT INTO stock_movements \
             (item_id, quantity_delta, movement_type, source_type, created_at) \
             VALUES (?, 1, 'purchase_receipt', 'purchase', '2026-01-01T00:00:00Z')",
        )
        .bind(item_id)
        .execute(db.pool())
        .await;
        assert!(
            result.is_err(),
            "source_type without source_id must be rejected"
        );
    }

    #[tokio::test]
    async fn customer_normalized_phone_is_partially_unique() {
        let (_dir, db) = fresh_db().await;
        let insert = "INSERT INTO customers (name, normalized_phone, created_at, updated_at) \
                      VALUES (?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')";
        sqlx::query(insert)
            .bind("Ali")
            .bind("03001234567")
            .execute(db.pool())
            .await
            .expect("first customer");
        let duplicate = sqlx::query(insert)
            .bind("Ali Two")
            .bind("03001234567")
            .execute(db.pool())
            .await;
        assert!(
            duplicate.is_err(),
            "duplicate normalized_phone must be rejected"
        );
    }

    #[tokio::test]
    async fn customer_multiple_null_phones_are_allowed() {
        let (_dir, db) = fresh_db().await;
        let insert = "INSERT INTO customers (name, created_at, updated_at) \
                      VALUES (?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')";
        sqlx::query(insert)
            .bind("Ali")
            .execute(db.pool())
            .await
            .expect("first customer");
        sqlx::query(insert)
            .bind("Bilal")
            .execute(db.pool())
            .await
            .expect("second customer without phone");
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM customers WHERE normalized_phone IS NULL")
                .fetch_one(db.pool())
                .await
                .expect("count");
        assert_eq!(
            count, 2,
            "multiple NULL normalized_phone values must be allowed"
        );
    }

    #[tokio::test]
    async fn negative_credit_limit_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let result = sqlx::query(
            "INSERT INTO customers (name, credit_limit_minor, created_at, updated_at) \
             VALUES ('Ali', -1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(
            result.is_err(),
            "negative credit_limit_minor must be rejected"
        );
    }

    #[tokio::test]
    async fn backup_history_status_is_constrained() {
        let (_dir, db) = fresh_db().await;
        let result = sqlx::query(
            "INSERT INTO backup_history (status, started_at) VALUES ('bogus', '2026-01-01T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(result.is_err(), "invalid backup status must be rejected");
    }

    // ---- Phase 3 purchasing schema ----------------------------------------

    async fn insert_supplier(db: &Database, name: &str, normalized: &str) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO suppliers (name, normalized_name, created_at, updated_at) \
             VALUES (?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(name)
        .bind(normalized)
        .fetch_one(db.pool())
        .await
        .expect("insert supplier")
    }

    #[tokio::test]
    async fn purchasing_tables_exist_and_schema_version_reports_latest() {
        let (_dir, db) = fresh_db().await;
        for table in ["purchases", "purchase_lines"] {
            let found: Option<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
            )
            .bind(table)
            .fetch_optional(db.pool())
            .await
            .expect("query");
            assert_eq!(found.as_deref(), Some(table), "missing table {table}");
        }
        assert_eq!(
            db.schema_version().await.expect("version"),
            EXPECTED_SCHEMA_VERSION
        );
    }

    #[tokio::test]
    async fn existing_inventory_and_suppliers_remain_intact_after_migration() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = insert_supplier(&db, "Parts Hub", "parts hub").await;
        let category_id = insert_category(&db, "Screens", "screens").await;
        let item_id = insert_item(&db, "LCD-1", category_id).await;

        let supplier_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM suppliers WHERE id = ?")
            .bind(supplier_id)
            .fetch_one(db.pool())
            .await
            .expect("supplier count");
        let item_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM items WHERE id = ?")
            .bind(item_id)
            .fetch_one(db.pool())
            .await
            .expect("item count");
        assert_eq!(supplier_count, 1);
        assert_eq!(item_count, 1);
        assert!(db.foreign_keys_enabled().await.expect("foreign keys"));
    }

    #[tokio::test]
    async fn purchase_constraints_reject_duplicates_and_invalid_state_timestamps() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = insert_supplier(&db, "Parts Hub", "parts hub").await;
        let category_id = insert_category(&db, "Screens", "screens").await;
        let item_id = insert_item(&db, "LCD-1", category_id).await;

        let purchase_id: i64 = sqlx::query_scalar(
            "INSERT INTO purchases \
             (supplier_id, status, invoice_reference, normalized_reference, purchase_date, created_at, updated_at) \
             VALUES (?, 'draft', 'INV 1', 'inv 1', '2026-07-08', \
             '2026-07-08T00:00:00Z', '2026-07-08T00:00:00Z') RETURNING id",
        )
        .bind(supplier_id)
        .fetch_one(db.pool())
        .await
        .expect("purchase");

        let duplicate_ref = sqlx::query(
            "INSERT INTO purchases \
             (supplier_id, status, invoice_reference, normalized_reference, purchase_date, created_at, updated_at) \
             VALUES (?, 'draft', 'INV 1', 'inv 1', '2026-07-09', \
             '2026-07-08T00:00:00Z', '2026-07-08T00:00:00Z')",
        )
        .bind(supplier_id)
        .execute(db.pool())
        .await;
        assert!(
            duplicate_ref.is_err(),
            "duplicate supplier reference rejected"
        );

        sqlx::query(
            "INSERT INTO purchase_lines \
             (purchase_id, item_id, line_number, quantity, unit_cost_minor, created_at, updated_at) \
             VALUES (?, ?, 1, 2, 1000, '2026-07-08T00:00:00Z', '2026-07-08T00:00:00Z')",
        )
        .bind(purchase_id)
        .bind(item_id)
        .execute(db.pool())
        .await
        .expect("line");

        let duplicate_item = sqlx::query(
            "INSERT INTO purchase_lines \
             (purchase_id, item_id, line_number, quantity, unit_cost_minor, created_at, updated_at) \
             VALUES (?, ?, 2, 1, 1000, '2026-07-08T00:00:00Z', '2026-07-08T00:00:00Z')",
        )
        .bind(purchase_id)
        .bind(item_id)
        .execute(db.pool())
        .await;
        assert!(duplicate_item.is_err(), "duplicate purchase item rejected");

        let invalid_received = sqlx::query(
            "INSERT INTO purchases \
             (supplier_id, status, purchase_date, created_at, updated_at) \
             VALUES (?, 'received', '2026-07-08', '2026-07-08T00:00:00Z', '2026-07-08T00:00:00Z')",
        )
        .bind(supplier_id)
        .execute(db.pool())
        .await;
        assert!(
            invalid_received.is_err(),
            "received purchases require received_at"
        );
    }

    // ---- Phase 4 POS and sales schema -------------------------------------

    async fn insert_customer(db: &Database, name: &str) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO customers (name, created_at, updated_at) \
             VALUES (?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(name)
        .fetch_one(db.pool())
        .await
        .expect("insert customer")
    }

    async fn insert_completed_sale(db: &Database, customer_id: Option<i64>) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO sales \
             (receipt_number, status, customer_id, idempotency_key, store_name_snapshot, \
              currency_code_snapshot, cashier_label_snapshot, subtotal_minor, taxable_amount_minor, \
              grand_total_minor, amount_paid_minor, created_at, updated_at, completed_at) \
             VALUES ('R-1', 'completed', ?, 'sale-key-1', 'Shop', 'PKR', 'Counter', \
              1000, 1000, 1000, 1000, '2026-07-09T00:00:00Z', \
              '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z') RETURNING id",
        )
        .bind(customer_id)
        .fetch_one(db.pool())
        .await
        .expect("insert completed sale")
    }

    async fn insert_sale_line(db: &Database, sale_id: i64, item_id: i64) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO sale_lines \
             (sale_id, item_id, line_number, item_name_snapshot, item_sku_snapshot, quantity, \
              unit_price_minor, unit_cost_minor, line_subtotal_minor, line_taxable_minor, \
              line_tax_minor, line_total_minor, track_stock_snapshot, is_service_snapshot, created_at) \
             VALUES (?, ?, 1, 'LCD', 'LCD-1', 2, 500, 300, 1000, 1000, 0, 1000, 1, 0, \
              '2026-07-09T00:00:00Z') RETURNING id",
        )
        .bind(sale_id)
        .bind(item_id)
        .fetch_one(db.pool())
        .await
        .expect("insert sale line")
    }

    async fn insert_return(db: &Database, sale_id: i64) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO sale_returns \
             (sale_id, return_number, idempotency_key, refund_total_minor, refund_paid_minor, \
              created_at) \
             VALUES (?, 'RET-1', 'return-key-1', 500, 500, '2026-07-09T00:00:00Z') \
             RETURNING id",
        )
        .bind(sale_id)
        .fetch_one(db.pool())
        .await
        .expect("insert return")
    }

    #[tokio::test]
    async fn pos_sales_tables_exist_and_schema_version_reports_latest() {
        let (_dir, db) = fresh_db().await;
        for table in [
            "sales",
            "sale_lines",
            "sale_payments",
            "customer_credit_ledger",
            "sale_returns",
            "sale_return_lines",
            "sale_refunds",
        ] {
            let found: Option<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
            )
            .bind(table)
            .fetch_optional(db.pool())
            .await
            .expect("query");
            assert_eq!(found.as_deref(), Some(table), "missing table {table}");
        }
        assert_eq!(
            db.schema_version().await.expect("version"),
            EXPECTED_SCHEMA_VERSION
        );
    }

    #[tokio::test]
    async fn phase_four_migration_preserves_existing_records() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = insert_supplier(&db, "Parts Hub", "parts hub").await;
        let customer_id = insert_customer(&db, "Ali").await;
        let category_id = insert_category(&db, "Screens", "screens").await;
        let item_id = insert_item(&db, "LCD-1", category_id).await;
        sqlx::query(
            "INSERT INTO purchases \
             (supplier_id, status, purchase_date, created_at, updated_at) \
             VALUES (?, 'draft', '2026-07-09', '2026-07-09T00:00:00Z', \
             '2026-07-09T00:00:00Z')",
        )
        .bind(supplier_id)
        .execute(db.pool())
        .await
        .expect("purchase");
        sqlx::query(
            "INSERT INTO stock_movements \
             (item_id, quantity_delta, movement_type, source_type, source_id, created_at) \
             VALUES (?, 1, 'purchase_receipt', 'purchase', 1, '2026-07-09T00:00:00Z')",
        )
        .bind(item_id)
        .execute(db.pool())
        .await
        .expect("movement");

        for (table, id) in [
            ("suppliers", supplier_id),
            ("customers", customer_id),
            ("items", item_id),
        ] {
            let count: i64 =
                sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table} WHERE id = ?"))
                    .bind(id)
                    .fetch_one(db.pool())
                    .await
                    .expect("count");
            assert_eq!(count, 1, "{table} row survived migration");
        }
        let movement_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM stock_movements")
            .fetch_one(db.pool())
            .await
            .expect("movement count");
        assert_eq!(movement_count, 1);
    }

    #[tokio::test]
    async fn sale_unique_keys_and_status_checks_are_enforced() {
        let (_dir, db) = fresh_db().await;
        insert_completed_sale(&db, None).await;

        let duplicate_receipt = sqlx::query(
            "INSERT INTO sales \
             (receipt_number, status, idempotency_key, store_name_snapshot, currency_code_snapshot, \
              cashier_label_snapshot, subtotal_minor, taxable_amount_minor, grand_total_minor, \
              amount_paid_minor, created_at, updated_at, completed_at) \
             VALUES ('R-1', 'completed', 'sale-key-2', 'Shop', 'PKR', 'Counter', \
              1000, 1000, 1000, 1000, '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z', \
              '2026-07-09T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(duplicate_receipt.is_err(), "receipt numbers are unique");

        let duplicate_key = sqlx::query(
            "INSERT INTO sales \
             (receipt_number, status, idempotency_key, store_name_snapshot, currency_code_snapshot, \
              cashier_label_snapshot, subtotal_minor, taxable_amount_minor, grand_total_minor, \
              amount_paid_minor, created_at, updated_at, completed_at) \
             VALUES ('R-2', 'completed', 'sale-key-1', 'Shop', 'PKR', 'Counter', \
              1000, 1000, 1000, 1000, '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z', \
              '2026-07-09T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(duplicate_key.is_err(), "idempotency keys are unique");

        let invalid_status = sqlx::query(
            "INSERT INTO sales \
             (status, store_name_snapshot, currency_code_snapshot, cashier_label_snapshot, \
              created_at, updated_at, held_at, completed_at) \
             VALUES ('held', 'Shop', 'PKR', 'Counter', '2026-07-09T00:00:00Z', \
              '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(
            invalid_status.is_err(),
            "held sale cannot have completed_at"
        );
    }

    #[tokio::test]
    async fn sales_financial_checks_reject_invalid_credit_payment_and_tax() {
        let (_dir, db) = fresh_db().await;
        let no_customer_credit = sqlx::query(
            "INSERT INTO sales \
             (receipt_number, status, store_name_snapshot, currency_code_snapshot, cashier_label_snapshot, \
              subtotal_minor, taxable_amount_minor, grand_total_minor, credit_due_minor, created_at, \
              updated_at, completed_at) \
             VALUES ('R-CREDIT', 'completed', 'Shop', 'PKR', 'Counter', 1000, 1000, 1000, 1000, \
              '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(no_customer_credit.is_err(), "credit due requires customer");

        let bad_reconciliation = sqlx::query(
            "INSERT INTO sales \
             (receipt_number, status, store_name_snapshot, currency_code_snapshot, cashier_label_snapshot, \
              subtotal_minor, taxable_amount_minor, grand_total_minor, amount_paid_minor, created_at, \
              updated_at, completed_at) \
             VALUES ('R-BAD', 'completed', 'Shop', 'PKR', 'Counter', 1000, 1000, 1000, 900, \
              '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(bad_reconciliation.is_err(), "payments reconcile to total");

        let tax_too_high = sqlx::query(
            "INSERT INTO sales \
             (receipt_number, status, store_name_snapshot, currency_code_snapshot, cashier_label_snapshot, \
              tax_rate_basis_points, created_at, updated_at, completed_at) \
             VALUES ('R-TAX', 'completed', 'Shop', 'PKR', 'Counter', 10001, \
              '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z')",
        )
        .execute(db.pool())
        .await;
        assert!(tax_too_high.is_err(), "tax rate is capped at 10000 bps");
    }

    #[tokio::test]
    async fn sale_line_return_and_refund_constraints_are_enforced() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Screens", "screens").await;
        let item_id = insert_item(&db, "LCD-1", category_id).await;
        let sale_id = insert_completed_sale(&db, None).await;
        let line_id = insert_sale_line(&db, sale_id, item_id).await;

        let duplicate_line_item = sqlx::query(
            "INSERT INTO sale_lines \
             (sale_id, item_id, line_number, item_name_snapshot, item_sku_snapshot, quantity, \
              unit_price_minor, unit_cost_minor, line_subtotal_minor, line_taxable_minor, \
              line_tax_minor, line_total_minor, track_stock_snapshot, is_service_snapshot, created_at) \
             VALUES (?, ?, 2, 'LCD', 'LCD-1', 1, 500, 300, 500, 500, 0, 500, 1, 0, \
              '2026-07-09T00:00:00Z')",
        )
        .bind(sale_id)
        .bind(item_id)
        .execute(db.pool())
        .await;
        assert!(
            duplicate_line_item.is_err(),
            "duplicate sale item line rejected"
        );

        let too_many_returned = sqlx::query(
            "UPDATE sale_lines SET returned_quantity = returned_quantity + 3 \
             WHERE id = ? AND returned_quantity + 3 <= quantity",
        )
        .bind(line_id)
        .execute(db.pool())
        .await
        .expect("conditional update");
        assert_eq!(too_many_returned.rows_affected(), 0);

        let invalid_return = sqlx::query(
            "INSERT INTO sale_returns \
             (sale_id, return_number, refund_total_minor, refund_paid_minor, credit_adjusted_minor, created_at) \
             VALUES (?, 'RET-BAD', 500, 400, 0, '2026-07-09T00:00:00Z')",
        )
        .bind(sale_id)
        .execute(db.pool())
        .await;
        assert!(invalid_return.is_err(), "return refunds must reconcile");
    }

    #[tokio::test]
    async fn sale_financial_parents_are_restricted_from_delete() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Screens", "screens").await;
        let item_id = insert_item(&db, "LCD-1", category_id).await;
        let sale_id = insert_completed_sale(&db, None).await;
        let line_id = insert_sale_line(&db, sale_id, item_id).await;
        sqlx::query(
            "INSERT INTO sale_payments (sale_id, method, amount_minor, created_at) \
             VALUES (?, 'cash', 1000, '2026-07-09T00:00:00Z')",
        )
        .bind(sale_id)
        .execute(db.pool())
        .await
        .expect("payment");
        let return_id = insert_return(&db, sale_id).await;
        sqlx::query(
            "INSERT INTO sale_return_lines \
             (return_id, sale_line_id, item_id, quantity, cumulative_quantity, unit_price_minor, \
              unit_cost_minor, taxable_amount_minor, tax_refund_minor, previous_refunded_minor, \
              line_refund_minor, cumulative_refund_minor, restore_stock, created_at) \
             VALUES (?, ?, ?, 1, 1, 500, 300, 500, 0, 0, 500, 500, 1, \
              '2026-07-09T00:00:00Z')",
        )
        .bind(return_id)
        .bind(line_id)
        .bind(item_id)
        .execute(db.pool())
        .await
        .expect("return line");
        sqlx::query(
            "INSERT INTO sale_refunds (return_id, method, amount_minor, created_at) \
             VALUES (?, 'cash', 500, '2026-07-09T00:00:00Z')",
        )
        .bind(return_id)
        .execute(db.pool())
        .await
        .expect("refund");

        assert!(
            sqlx::query("DELETE FROM sales WHERE id = ?")
                .bind(sale_id)
                .execute(db.pool())
                .await
                .is_err(),
            "sale parent delete is restricted"
        );
        assert!(
            sqlx::query("DELETE FROM sale_returns WHERE id = ?")
                .bind(return_id)
                .execute(db.pool())
                .await
                .is_err(),
            "return parent delete is restricted"
        );
    }

    #[tokio::test]
    async fn sale_and_sale_return_stock_movement_sources_are_supported() {
        let (_dir, db) = fresh_db().await;
        let category_id = insert_category(&db, "Screens", "screens").await;
        let item_id = insert_item(&db, "LCD-1", category_id).await;
        for (movement_type, source_type, quantity_delta) in
            [("sale", "sale", -1), ("customer_return", "sale_return", 1)]
        {
            sqlx::query(
                "INSERT INTO stock_movements \
                 (item_id, quantity_delta, movement_type, source_type, source_id, created_at) \
                 VALUES (?, ?, ?, ?, 1, '2026-07-09T00:00:00Z')",
            )
            .bind(item_id)
            .bind(quantity_delta)
            .bind(movement_type)
            .bind(source_type)
            .execute(db.pool())
            .await
            .expect("movement source works");
        }
    }

    #[test]
    fn released_migrations_remain_unchanged() {
        assert_eq!(
            include_str!("../../migrations/0001_initial.sql").len(),
            2534
        );
        assert_eq!(
            include_str!("../../migrations/0002_foundation_inventory.sql").len(),
            8604
        );
        assert_eq!(
            include_str!("../../migrations/0003_purchasing.sql").len(),
            2443
        );
    }
}
