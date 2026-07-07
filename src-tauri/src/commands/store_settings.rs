use tauri::State;

use crate::db::store_settings::{StoreSettings, UpdateStoreSettingsRequest};
use crate::db::Database;
use crate::error::AppResult;

/// Read the store settings singleton.
#[tauri::command]
pub async fn get_store_settings(database: State<'_, Database>) -> AppResult<StoreSettings> {
    database.get_store_settings().await
}

/// Validate and persist store settings, returning the confirmed row.
#[tauri::command]
pub async fn update_store_settings(
    database: State<'_, Database>,
    request: UpdateStoreSettingsRequest,
) -> AppResult<StoreSettings> {
    database.update_store_settings(&request).await
}
