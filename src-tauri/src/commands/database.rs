use tauri::State;

use crate::db::health::DatabaseHealth;
use crate::db::Database;
use crate::error::AppResult;

/// Ensure the schema is applied. Safe to call repeatedly; migrations are
/// forward-only and idempotent.
#[tauri::command]
pub async fn initialize_database(database: State<'_, Database>) -> AppResult<()> {
    database.migrate().await?;
    Ok(())
}

/// Report database health for diagnostics and startup checks.
#[tauri::command]
pub async fn get_database_health(database: State<'_, Database>) -> AppResult<DatabaseHealth> {
    Ok(database.health().await?)
}

/// Return the currently applied schema version.
#[tauri::command]
pub async fn get_schema_version(database: State<'_, Database>) -> AppResult<i64> {
    Ok(database.schema_version().await?)
}
