use tauri::State;

use crate::exports::{ExportRequest, ExportResponse};
use crate::{
    db::{
        reports::{
            DashboardSummary, InventoryMovementReport, InventoryReportRequest,
            InventoryTurnoverReport, InventoryValuationReport, PaymentReconciliationReport,
            ProfitLossReport, ReportDateRange, SlowMovingInventoryReport,
        },
        Database,
    },
    error::AppResult,
};

#[tauri::command]
pub async fn get_profit_loss_report(
    range: ReportDateRange,
    db: State<'_, Database>,
) -> AppResult<ProfitLossReport> {
    db.get_profit_loss_report(range).await
}

#[tauri::command]
pub async fn get_dashboard_summary(
    range: ReportDateRange,
    db: State<'_, Database>,
) -> AppResult<DashboardSummary> {
    db.get_dashboard_summary(range).await
}

#[tauri::command]
pub async fn get_payment_reconciliation_report(
    range: ReportDateRange,
    db: State<'_, Database>,
) -> AppResult<PaymentReconciliationReport> {
    db.get_payment_reconciliation_report(range).await
}

#[tauri::command]
pub async fn get_inventory_valuation_report(
    db: State<'_, Database>,
) -> AppResult<InventoryValuationReport> {
    db.get_inventory_valuation_report().await
}

#[tauri::command]
pub async fn get_inventory_movement_reconciliation_report(
    request: InventoryReportRequest,
    db: State<'_, Database>,
) -> AppResult<InventoryMovementReport> {
    db.get_inventory_movement_reconciliation_report(request)
        .await
}

#[tauri::command]
pub async fn get_slow_moving_inventory_report(
    request: InventoryReportRequest,
    db: State<'_, Database>,
) -> AppResult<SlowMovingInventoryReport> {
    db.get_slow_moving_inventory_report(request).await
}

#[tauri::command]
pub async fn get_inventory_turnover_report(
    request: InventoryReportRequest,
    db: State<'_, Database>,
) -> AppResult<InventoryTurnoverReport> {
    db.get_inventory_turnover_report(request).await
}

#[tauri::command]
pub async fn export_report(
    request: ExportRequest,
    app: tauri::AppHandle,
    db: State<'_, Database>,
) -> AppResult<ExportResponse> {
    crate::exports::export_report(&app, &db, request).await
}
