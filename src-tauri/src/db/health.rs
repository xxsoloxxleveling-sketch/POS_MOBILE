//! Database validation and health probes.

use serde::Serialize;

use super::{Database, DatabaseError};

/// Latest schema version this build expects after all embedded migrations run.
pub const EXPECTED_SCHEMA_VERSION: i64 = 8;

/// Snapshot of database health, safe to return to the frontend.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseHealth {
    /// True only when the schema is applied, foreign keys are on, and the
    /// integrity check passes.
    pub healthy: bool,
    pub schema_version: i64,
    pub foreign_keys_enabled: bool,
    pub integrity_ok: bool,
}

impl Database {
    /// Current applied schema version (highest migration version, or 0).
    pub async fn schema_version(&self) -> Result<i64, DatabaseError> {
        let version: Option<i64> = sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
            .fetch_one(self.pool())
            .await
            .map_err(|_| DatabaseError::Query)?;
        Ok(version.unwrap_or(0))
    }

    /// Whether `PRAGMA foreign_keys` is enabled on a pooled connection.
    pub async fn foreign_keys_enabled(&self) -> Result<bool, DatabaseError> {
        let enabled: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(self.pool())
            .await
            .map_err(|_| DatabaseError::Query)?;
        Ok(enabled == 1)
    }

    /// Whether SQLite's quick integrity check reports "ok".
    pub async fn integrity_ok(&self) -> Result<bool, DatabaseError> {
        let result: String = sqlx::query_scalar("PRAGMA quick_check")
            .fetch_one(self.pool())
            .await
            .map_err(|_| DatabaseError::Query)?;
        Ok(result.eq_ignore_ascii_case("ok"))
    }

    /// Combined health snapshot.
    pub async fn health(&self) -> Result<DatabaseHealth, DatabaseError> {
        let schema_version = self.schema_version().await?;
        let foreign_keys_enabled = self.foreign_keys_enabled().await?;
        let integrity_ok = self.integrity_ok().await?;

        Ok(DatabaseHealth {
            healthy: schema_version == EXPECTED_SCHEMA_VERSION
                && foreign_keys_enabled
                && integrity_ok,
            schema_version,
            foreign_keys_enabled,
            integrity_ok,
        })
    }
}
