//! Typed Tauri commands for repair jobs.

use tauri::State;

use crate::db::repairs::{
    ConsumeRepairPartRequest, CreateRepairRequest, DeliverRepairRequest, OperationRequest,
    ProgressStatusRequest, QuoteRepairEstimateRequest, RemoveRepairLineRequest, RepairDetail,
    RepairDocument, RepairListParams, RepairMoneyEventRequest, RepairPage, RepairQuote,
    RepairSettlementQuoteRequest, RepairSettlementQuoteResponse, RestoreRepairPartRequest,
    UpdateRepairDiagnosisRequest, UpdateRepairIntakeRequest, UpsertRepairLaborLineRequest,
    UpsertRepairPartRequest,
};
use crate::db::Database;
use crate::error::AppResult;

#[tauri::command]
pub async fn list_repairs(
    database: State<'_, Database>,
    params: RepairListParams,
) -> AppResult<RepairPage> {
    database.list_repairs(&params).await
}

#[tauri::command]
pub async fn get_repair(database: State<'_, Database>, id: i64) -> AppResult<RepairDetail> {
    database.get_repair(id).await
}

#[tauri::command]
pub async fn create_repair(
    database: State<'_, Database>,
    request: CreateRepairRequest,
) -> AppResult<RepairDetail> {
    database.create_repair(&request).await
}

#[tauri::command]
pub async fn update_repair_intake(
    database: State<'_, Database>,
    id: i64,
    request: UpdateRepairIntakeRequest,
) -> AppResult<RepairDetail> {
    database.update_repair_intake(id, &request).await
}

#[tauri::command]
pub async fn update_repair_diagnosis(
    database: State<'_, Database>,
    id: i64,
    request: UpdateRepairDiagnosisRequest,
) -> AppResult<RepairDetail> {
    database.update_repair_diagnosis(id, &request).await
}

#[tauri::command]
pub async fn quote_repair_estimate(
    database: State<'_, Database>,
    request: QuoteRepairEstimateRequest,
) -> AppResult<RepairQuote> {
    database.quote_repair_estimate(&request).await
}

#[tauri::command]
pub async fn approve_repair_estimate(
    database: State<'_, Database>,
    request: OperationRequest,
) -> AppResult<RepairDetail> {
    database.approve_repair_estimate(&request).await
}

#[tauri::command]
pub async fn reject_repair_estimate(
    database: State<'_, Database>,
    request: OperationRequest,
) -> AppResult<RepairDetail> {
    database.reject_repair_estimate(&request).await
}

#[tauri::command]
pub async fn change_repair_progress_status(
    database: State<'_, Database>,
    request: ProgressStatusRequest,
) -> AppResult<RepairDetail> {
    database.change_repair_progress_status(&request).await
}

#[tauri::command]
pub async fn upsert_repair_labor_line(
    database: State<'_, Database>,
    request: UpsertRepairLaborLineRequest,
) -> AppResult<RepairDetail> {
    database.upsert_repair_labor_line(&request).await
}

#[tauri::command]
pub async fn remove_repair_labor_line(
    database: State<'_, Database>,
    request: RemoveRepairLineRequest,
) -> AppResult<RepairDetail> {
    database.remove_repair_labor_line(&request).await
}

#[tauri::command]
pub async fn upsert_repair_part(
    database: State<'_, Database>,
    request: UpsertRepairPartRequest,
) -> AppResult<RepairDetail> {
    database.upsert_repair_part(&request).await
}

#[tauri::command]
pub async fn remove_unconsumed_repair_part(
    database: State<'_, Database>,
    request: RemoveRepairLineRequest,
) -> AppResult<RepairDetail> {
    database.remove_unconsumed_repair_part(&request).await
}

#[tauri::command]
pub async fn consume_repair_part(
    database: State<'_, Database>,
    request: ConsumeRepairPartRequest,
) -> AppResult<RepairDetail> {
    database.consume_repair_part(&request).await
}

#[tauri::command]
pub async fn restore_repair_part(
    database: State<'_, Database>,
    request: RestoreRepairPartRequest,
) -> AppResult<RepairDetail> {
    database.restore_repair_part(&request).await
}

#[tauri::command]
pub async fn record_repair_advance_payment(
    database: State<'_, Database>,
    request: RepairMoneyEventRequest,
) -> AppResult<RepairDetail> {
    database.record_repair_advance_payment(&request).await
}

#[tauri::command]
pub async fn refund_repair_advance(
    database: State<'_, Database>,
    request: RepairMoneyEventRequest,
) -> AppResult<RepairDetail> {
    database.refund_repair_advance(&request).await
}

#[tauri::command]
pub async fn deliver_repair(
    database: State<'_, Database>,
    request: DeliverRepairRequest,
) -> AppResult<RepairDetail> {
    database.deliver_repair(&request).await
}

#[tauri::command]
pub async fn quote_repair_settlement(
    database: State<'_, Database>,
    request: RepairSettlementQuoteRequest,
) -> AppResult<RepairSettlementQuoteResponse> {
    database.quote_repair_settlement(&request).await
}

#[tauri::command]
pub async fn cancel_repair(
    database: State<'_, Database>,
    request: OperationRequest,
) -> AppResult<RepairDetail> {
    database.cancel_repair(&request).await
}

#[tauri::command]
pub async fn mark_repair_unrepairable(
    database: State<'_, Database>,
    request: DeliverRepairRequest,
) -> AppResult<RepairDetail> {
    database.mark_repair_unrepairable(&request).await
}

#[tauri::command]
pub async fn get_repair_job_sheet(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<RepairDocument> {
    database.get_repair_job_sheet(id).await
}

#[tauri::command]
pub async fn get_repair_estimate(
    database: State<'_, Database>,
    id: i64,
    revision_number: Option<i64>,
) -> AppResult<RepairDocument> {
    database.get_repair_estimate(id, revision_number).await
}

#[tauri::command]
pub async fn get_repair_receipt(
    database: State<'_, Database>,
    id: i64,
) -> AppResult<RepairDocument> {
    database.get_repair_receipt(id).await
}
