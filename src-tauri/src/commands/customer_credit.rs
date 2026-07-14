use crate::{
    db::{
        customer_credit::{
            CreditStatementResponse, CustomerCreditPaymentReceiptSnapshotV1, CustomerCreditSummary,
            RecordCustomerCreditPaymentRequest,
        },
        Database,
    },
    error::AppResult,
};
use tauri::State;

#[tauri::command]
pub async fn record_customer_credit_payment(
    request: RecordCustomerCreditPaymentRequest,
    db: State<'_, Database>,
) -> AppResult<CustomerCreditPaymentReceiptSnapshotV1> {
    db.record_customer_credit_payment(request).await
}

#[tauri::command]
pub async fn get_customer_credit_statement(
    customer_id: i64,
    page: i64,
    limit: i64,
    db: State<'_, Database>,
) -> AppResult<CreditStatementResponse> {
    db.get_customer_credit_statement(customer_id, page, limit)
        .await
}

#[tauri::command]
pub async fn get_customer_credit_summary(
    customer_id: i64,
    db: State<'_, Database>,
) -> AppResult<CustomerCreditSummary> {
    db.get_customer_credit_summary(customer_id).await
}

#[tauri::command]
pub async fn get_customer_credit_payment_receipt(
    payment_id: i64,
    db: State<'_, Database>,
) -> AppResult<CustomerCreditPaymentReceiptSnapshotV1> {
    db.get_customer_credit_payment_receipt(payment_id).await
}
