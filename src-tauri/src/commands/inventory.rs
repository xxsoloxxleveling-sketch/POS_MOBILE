//! Typed Tauri commands for inventory items: item master data, manual stock
//! adjustments, movement history, and inventory summary. Thin wrappers over the
//! backend-owned `Database` methods; all validation lives in the db layer.

use tauri::State;

use crate::db::items::{
    AdjustStockRequest, CreateItemRequest, InventorySummary, ItemDetail, ItemListParams, ItemPage,
    MovementHistoryParams, MovementPage, StockAdjustmentResult, UpdateItemRequest,
};
use crate::db::Database;
use crate::error::AppResult;

#[tauri::command]
pub async fn list_items(
    database: State<'_, Database>,
    params: ItemListParams,
) -> AppResult<ItemPage> {
    database.list_items(&params).await
}

#[tauri::command]
pub async fn get_item(database: State<'_, Database>, id: i64) -> AppResult<ItemDetail> {
    database.get_item(id).await
}

#[tauri::command]
pub async fn create_item(
    database: State<'_, Database>,
    request: CreateItemRequest,
) -> AppResult<ItemDetail> {
    database.create_item(&request).await
}

#[tauri::command]
pub async fn update_item(
    database: State<'_, Database>,
    id: i64,
    request: UpdateItemRequest,
) -> AppResult<ItemDetail> {
    database.update_item(id, &request).await
}

#[tauri::command]
pub async fn archive_item(database: State<'_, Database>, id: i64) -> AppResult<ItemDetail> {
    database.archive_item(id).await
}

#[tauri::command]
pub async fn reactivate_item(database: State<'_, Database>, id: i64) -> AppResult<ItemDetail> {
    database.reactivate_item(id).await
}

#[tauri::command]
pub async fn adjust_item_stock(
    database: State<'_, Database>,
    request: AdjustStockRequest,
) -> AppResult<StockAdjustmentResult> {
    database.adjust_item_stock(&request).await
}

#[tauri::command]
pub async fn list_item_stock_movements(
    database: State<'_, Database>,
    item_id: Option<i64>,
    params: MovementHistoryParams,
) -> AppResult<MovementPage> {
    database.list_item_stock_movements(item_id, &params).await
}

#[tauri::command]
pub async fn get_inventory_summary(database: State<'_, Database>) -> AppResult<InventorySummary> {
    database.get_inventory_summary().await
}
