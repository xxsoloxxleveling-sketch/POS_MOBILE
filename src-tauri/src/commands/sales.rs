//! Typed Tauri commands for POS, sales, receipts, and returns.

use tauri::State;

use crate::db::sales::{
    CheckoutSaleRequest, CreateCustomerRequest, CustomerLookupParams, HeldSaleRequest,
    PosItemLookupParams, QuoteSaleRequest, RecordReturnRequest, ReturnResult, SaleCustomer,
    SaleDetail, SaleListParams, SalePage, SaleQuote, SaleReceipt, SaleSearchPage,
    UpdateHeldSaleRequest,
};
use crate::db::support::Page;
use crate::db::Database;
use crate::error::AppResult;

#[tauri::command]
pub async fn search_pos_items(
    database: State<'_, Database>,
    params: PosItemLookupParams,
) -> AppResult<SaleSearchPage> {
    database.search_pos_items(&params).await
}

#[tauri::command]
pub async fn lookup_barcode(
    database: State<'_, Database>,
    barcode: String,
) -> AppResult<Option<crate::db::sales::PosItem>> {
    database.lookup_barcode(&barcode).await
}

#[tauri::command]
pub async fn search_sale_customers(
    database: State<'_, Database>,
    params: CustomerLookupParams,
) -> AppResult<Page<crate::db::sales::SaleCustomer>> {
    database.search_sale_customers(&params).await
}

#[tauri::command]
pub async fn create_customer(
    database: State<'_, Database>,
    request: CreateCustomerRequest,
) -> AppResult<SaleCustomer> {
    database.create_customer(&request).await
}

#[tauri::command]
pub async fn list_held_sales(database: State<'_, Database>) -> AppResult<Vec<SaleDetail>> {
    database.list_held_sales().await
}

#[tauri::command]
pub async fn create_held_sale(
    database: State<'_, Database>,
    request: HeldSaleRequest,
) -> AppResult<SaleDetail> {
    database.create_held_sale(&request).await
}

#[tauri::command]
pub async fn update_held_sale(
    database: State<'_, Database>,
    id: i64,
    request: UpdateHeldSaleRequest,
) -> AppResult<SaleDetail> {
    database.update_held_sale(id, &request).await
}

#[tauri::command]
pub async fn cancel_held_sale(database: State<'_, Database>, id: i64) -> AppResult<SaleDetail> {
    database.cancel_held_sale(id).await
}

#[tauri::command]
pub async fn quote_sale(
    database: State<'_, Database>,
    request: QuoteSaleRequest,
) -> AppResult<SaleQuote> {
    database.quote_sale(&request).await
}

#[tauri::command]
pub async fn checkout_sale(
    database: State<'_, Database>,
    request: CheckoutSaleRequest,
) -> AppResult<SaleReceipt> {
    database.checkout_sale(&request).await
}

#[tauri::command]
pub async fn list_sales(
    database: State<'_, Database>,
    params: SaleListParams,
) -> AppResult<SalePage> {
    database.list_sales(&params).await
}

#[tauri::command]
pub async fn get_sale(database: State<'_, Database>, id: i64) -> AppResult<SaleDetail> {
    database.get_sale(id).await
}

#[tauri::command]
pub async fn get_sale_receipt(database: State<'_, Database>, id: i64) -> AppResult<SaleReceipt> {
    database.get_sale_receipt(id).await
}

#[tauri::command]
pub async fn record_sale_return(
    database: State<'_, Database>,
    request: RecordReturnRequest,
) -> AppResult<ReturnResult> {
    database.record_sale_return(&request).await
}
