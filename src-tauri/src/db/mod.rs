//! Rust-owned SQLite access for the POS application.
//!
//! The backend is the sole owner of the SQLite database. Connections are
//! created here with foreign-key enforcement, a busy timeout, and WAL journal
//! mode. Migrations are forward-only and embedded at compile time.

pub mod health;

use std::path::{Path, PathBuf};

use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;
use tauri::{AppHandle, Manager};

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
            .map_err(|_| DatabaseError::Connection)?;

        Ok(Self { pool })
    }

    /// Apply all pending migrations. Idempotent: a no-op when already current.
    pub async fn migrate(&self) -> Result<(), DatabaseError> {
        MIGRATOR
            .run(&self.pool)
            .await
            .map_err(|_| DatabaseError::Migration)
    }
}

/// Resolve `<app_data_dir>/pos.db`, creating the directory if needed.
fn resolve_database_path(app: &AppHandle) -> Result<PathBuf, DatabaseError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| DatabaseError::Connection)?;
    std::fs::create_dir_all(&dir).map_err(|_| DatabaseError::Connection)?;
    Ok(dir.join(DATABASE_FILE_NAME))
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
        assert_eq!(db.schema_version().await.expect("version"), 1);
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
        assert_eq!(db.schema_version().await.expect("version"), 1);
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
        assert_eq!(health.schema_version, 1);
        assert!(health.foreign_keys_enabled);
        assert!(health.integrity_ok);
    }
}
