//! Typed Tauri commands for reference data: brands, categories, part types,
//! device models, and suppliers. Each command is a thin wrapper over the
//! backend-owned `Database` methods; all validation lives in the db layer.

use tauri::State;

use crate::db::reference_data::{
    CreateDeviceModelRequest, DeviceModel, DeviceModelListParams, ReferenceNameRequest,
    ReferenceRecord, Supplier, SupplierRequest, UpdateDeviceModelRequest,
};
use crate::db::support::{ListParams, Page};
use crate::db::Database;
use crate::error::AppResult;

// ---- Brands ---------------------------------------------------------------

#[tauri::command]
pub async fn list_brands(
    database: State<'_, Database>,
    params: ListParams,
) -> AppResult<Page<ReferenceRecord>> {
    database.list_brands(&params).await
}

#[tauri::command]
pub async fn get_brand(database: State<'_, Database>, id: i64) -> AppResult<ReferenceRecord> {
    database.get_brand(id).await
}

#[tauri::command]
pub async fn create_brand(
    database: State<'_, Database>,
    request: ReferenceNameRequest,
) -> AppResult<ReferenceRecord> {
    database.create_brand(&request).await
}

#[tauri::command]
pub async fn update_brand(
    database: State<'_, Database>,
    id: i64,
    request: ReferenceNameRequest,
) -> AppResult<ReferenceRecord> {
    database.update_brand(id, &request).await
}

#[tauri::command]
pub async fn deactivate_brand(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<ReferenceRecord> {
    database.deactivate_brand(id).await
}

#[tauri::command]
pub async fn reactivate_brand(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<ReferenceRecord> {
    database.reactivate_brand(id).await
}

// ---- Categories -----------------------------------------------------------

#[tauri::command]
pub async fn list_categories(
    database: State<'_, Database>,
    params: ListParams,
) -> AppResult<Page<ReferenceRecord>> {
    database.list_categories(&params).await
}

#[tauri::command]
pub async fn get_category(database: State<'_, Database>, id: i64) -> AppResult<ReferenceRecord> {
    database.get_category(id).await
}

#[tauri::command]
pub async fn create_category(
    database: State<'_, Database>,
    request: ReferenceNameRequest,
) -> AppResult<ReferenceRecord> {
    database.create_category(&request).await
}

#[tauri::command]
pub async fn update_category(
    database: State<'_, Database>,
    id: i64,
    request: ReferenceNameRequest,
) -> AppResult<ReferenceRecord> {
    database.update_category(id, &request).await
}

#[tauri::command]
pub async fn deactivate_category(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<ReferenceRecord> {
    database.deactivate_category(id).await
}

#[tauri::command]
pub async fn reactivate_category(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<ReferenceRecord> {
    database.reactivate_category(id).await
}

// ---- Part types -----------------------------------------------------------

#[tauri::command]
pub async fn list_part_types(
    database: State<'_, Database>,
    params: ListParams,
) -> AppResult<Page<ReferenceRecord>> {
    database.list_part_types(&params).await
}

#[tauri::command]
pub async fn get_part_type(database: State<'_, Database>, id: i64) -> AppResult<ReferenceRecord> {
    database.get_part_type(id).await
}

#[tauri::command]
pub async fn create_part_type(
    database: State<'_, Database>,
    request: ReferenceNameRequest,
) -> AppResult<ReferenceRecord> {
    database.create_part_type(&request).await
}

#[tauri::command]
pub async fn update_part_type(
    database: State<'_, Database>,
    id: i64,
    request: ReferenceNameRequest,
) -> AppResult<ReferenceRecord> {
    database.update_part_type(id, &request).await
}

#[tauri::command]
pub async fn deactivate_part_type(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<ReferenceRecord> {
    database.deactivate_part_type(id).await
}

#[tauri::command]
pub async fn reactivate_part_type(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<ReferenceRecord> {
    database.reactivate_part_type(id).await
}

// ---- Device models --------------------------------------------------------

#[tauri::command]
pub async fn list_device_models(
    database: State<'_, Database>,
    params: DeviceModelListParams,
) -> AppResult<Page<DeviceModel>> {
    database.list_device_models(&params).await
}

#[tauri::command]
pub async fn get_device_model(database: State<'_, Database>, id: i64) -> AppResult<DeviceModel> {
    database.get_device_model(id).await
}

#[tauri::command]
pub async fn create_device_model(
    database: State<'_, Database>,
    request: CreateDeviceModelRequest,
) -> AppResult<DeviceModel> {
    database.create_device_model(&request).await
}

#[tauri::command]
pub async fn update_device_model(
    database: State<'_, Database>,
    id: i64,
    request: UpdateDeviceModelRequest,
) -> AppResult<DeviceModel> {
    database.update_device_model(id, &request).await
}

#[tauri::command]
pub async fn deactivate_device_model(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<DeviceModel> {
    database.deactivate_device_model(id).await
}

#[tauri::command]
pub async fn reactivate_device_model(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<DeviceModel> {
    database.reactivate_device_model(id).await
}

// ---- Suppliers ------------------------------------------------------------

#[tauri::command]
pub async fn list_suppliers(
    database: State<'_, Database>,
    params: ListParams,
) -> AppResult<Page<Supplier>> {
    database.list_suppliers(&params).await
}

#[tauri::command]
pub async fn get_supplier(database: State<'_, Database>, id: i64) -> AppResult<Supplier> {
    database.get_supplier(id).await
}

#[tauri::command]
pub async fn create_supplier(
    database: State<'_, Database>,
    request: SupplierRequest,
) -> AppResult<Supplier> {
    database.create_supplier(&request).await
}

#[tauri::command]
pub async fn update_supplier(
    database: State<'_, Database>,
    id: i64,
    request: SupplierRequest,
) -> AppResult<Supplier> {
    database.update_supplier(id, &request).await
}

#[tauri::command]
pub async fn deactivate_supplier(database: State<'_, Database>, id: i64) -> AppResult<Supplier> {
    database.deactivate_supplier(id).await
}

#[tauri::command]
pub async fn reactivate_supplier(database: State<'_, Database>, id: i64) -> AppResult<Supplier> {
    database.reactivate_supplier(id).await
}
