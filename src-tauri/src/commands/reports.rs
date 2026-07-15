use tauri::State;

use crate::{
    db::{
        reports::{
            InventoryValuationReport, PaymentReconciliationReport, ProfitLossReport,
            ReportDateRange,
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
