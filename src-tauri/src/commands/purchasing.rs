//! Typed Tauri commands for purchasing and stock receiving.

use tauri::State;

use crate::db::purchasing::{
    CreatePurchaseRequest, PurchaseDetail, PurchaseListParams, PurchasePage, ReceivePurchaseResult,
    UpdatePurchaseRequest,
};
use crate::db::Database;
use crate::error::AppResult;

#[tauri::command]
pub async fn list_purchases(
    database: State<'_, Database>,
    params: PurchaseListParams,
) -> AppResult<PurchasePage> {
    database.list_purchases(&params).await
}

#[tauri::command]
pub async fn get_purchase(database: State<'_, Database>, id: i64) -> AppResult<PurchaseDetail> {
    database.get_purchase(id).await
}

#[tauri::command]
pub async fn create_purchase(
    database: State<'_, Database>,
    request: CreatePurchaseRequest,
) -> AppResult<PurchaseDetail> {
    database.create_purchase(&request).await
}

#[tauri::command]
pub async fn update_purchase(
    database: State<'_, Database>,
    id: i64,
    request: UpdatePurchaseRequest,
) -> AppResult<PurchaseDetail> {
    database.update_purchase(id, &request).await
}

#[tauri::command]
pub async fn cancel_purchase(database: State<'_, Database>, id: i64) -> AppResult<PurchaseDetail> {
    database.cancel_purchase(id).await
}

#[tauri::command]
pub async fn receive_purchase(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<ReceivePurchaseResult> {
    database.receive_purchase(id).await
}
