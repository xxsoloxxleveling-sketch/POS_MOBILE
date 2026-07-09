//! POS sales, receipt, customer-credit, and return workflows.
//!
//! React submits intent only. This module owns item validation, checked integer
//! totals, discount allocation, tax rounding, payment reconciliation, stock
//! movement writes, customer-credit ledger entries, and return/refund math.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sqlx::{FromRow, QueryBuilder, Sqlite};

use super::support::{
    like_pattern, map_read_error, map_write_error, normalize_name, trimmed_optional, Page,
    DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE,
};
use super::Database;
use crate::error::{AppError, AppResult};

const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PosItem {
    pub id: i64,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub brand_name: Option<String>,
    pub compatible_models: Option<String>,
    pub sale_price_minor: i64,
    pub on_hand_quantity: i64,
    pub track_stock: bool,
    pub is_service: bool,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SaleCustomer {
    pub id: i64,
    pub name: String,
    pub phone: Option<String>,
    pub credit_limit_minor: Option<i64>,
    pub credit_balance_minor: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCustomerRequest {
    pub name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub address: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SaleRow {
    pub id: i64,
    pub receipt_number: Option<String>,
    pub status: String,
    pub customer_id: Option<i64>,
    pub customer_name: Option<String>,
    pub store_name_snapshot: String,
    pub currency_code_snapshot: String,
    pub receipt_footer_snapshot: Option<String>,
    pub cashier_label_snapshot: String,
    pub sale_discount_minor: i64,
    pub tax_enabled: bool,
    pub tax_rate_basis_points: i64,
    pub subtotal_minor: i64,
    pub line_discount_total_minor: i64,
    pub taxable_amount_minor: i64,
    pub tax_total_minor: i64,
    pub grand_total_minor: i64,
    pub amount_paid_minor: i64,
    pub credit_due_minor: i64,
    pub change_due_minor: i64,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub held_at: Option<String>,
    pub completed_at: Option<String>,
    pub cancelled_at: Option<String>,
    pub returned_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SaleLine {
    pub id: i64,
    pub sale_id: i64,
    pub item_id: i64,
    pub line_number: i64,
    pub item_name_snapshot: String,
    pub item_sku_snapshot: String,
    pub barcode_snapshot: Option<String>,
    pub quantity: i64,
    pub unit_price_minor: i64,
    pub unit_cost_minor: i64,
    pub line_discount_minor: i64,
    pub sale_discount_allocated_minor: i64,
    pub tax_rate_basis_points: i64,
    pub line_subtotal_minor: i64,
    pub line_taxable_minor: i64,
    pub line_tax_minor: i64,
    pub line_total_minor: i64,
    pub track_stock_snapshot: bool,
    pub is_service_snapshot: bool,
    pub returned_quantity: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SalePayment {
    pub id: i64,
    pub sale_id: i64,
    pub method: String,
    pub amount_minor: i64,
    pub reference: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SaleReturnSummary {
    pub id: i64,
    pub sale_id: i64,
    pub return_number: String,
    pub refund_total_minor: i64,
    pub refund_paid_minor: i64,
    pub credit_adjusted_minor: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleDetail {
    #[serde(flatten)]
    pub row: SaleRow,
    pub lines: Vec<SaleLine>,
    pub payments: Vec<SalePayment>,
    pub returns: Vec<SaleReturnSummary>,
    pub payment_summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleReceipt {
    pub sale: SaleDetail,
}

pub type SaleSearchPage = Page<PosItem>;
pub type SalePage = Page<SaleDetail>;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PosItemLookupParams {
    pub search: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerLookupParams {
    pub search: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleCartLineRequest {
    pub item_id: i64,
    pub quantity: i64,
    pub line_discount_minor: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeldSaleRequest {
    pub customer_id: Option<i64>,
    pub sale_discount_minor: Option<i64>,
    pub notes: Option<String>,
    #[serde(default)]
    pub lines: Vec<SaleCartLineRequest>,
}

pub type UpdateHeldSaleRequest = HeldSaleRequest;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckoutPaymentMethod {
    Cash,
    Card,
}

impl CheckoutPaymentMethod {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Cash => "cash",
            Self::Card => "card",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutPaymentRequest {
    pub method: CheckoutPaymentMethod,
    pub amount_minor: i64,
    pub reference: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutSaleRequest {
    pub held_sale_id: Option<i64>,
    pub customer_id: Option<i64>,
    pub sale_discount_minor: Option<i64>,
    pub credit_minor: Option<i64>,
    pub idempotency_key: Option<String>,
    pub cashier_label: Option<String>,
    pub notes: Option<String>,
    #[serde(default)]
    pub lines: Vec<SaleCartLineRequest>,
    #[serde(default)]
    pub payments: Vec<CheckoutPaymentRequest>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteSaleRequest {
    pub sale_discount_minor: Option<i64>,
    #[serde(default)]
    pub lines: Vec<SaleCartLineRequest>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteSaleLine {
    pub item_id: i64,
    pub quantity: i64,
    pub unit_price_minor: i64,
    pub line_discount_minor: i64,
    pub sale_discount_allocated_minor: i64,
    pub line_subtotal_minor: i64,
    pub line_taxable_minor: i64,
    pub line_tax_minor: i64,
    pub line_total_minor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleQuote {
    pub lines: Vec<QuoteSaleLine>,
    pub subtotal_minor: i64,
    pub line_discount_total_minor: i64,
    pub sale_discount_minor: i64,
    pub taxable_amount_minor: i64,
    pub tax_enabled: bool,
    pub tax_rate_basis_points: i64,
    pub tax_total_minor: i64,
    pub grand_total_minor: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleListParams {
    pub search: Option<String>,
    pub customer_id: Option<i64>,
    pub payment_method: Option<String>,
    pub status: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnLineRequest {
    pub sale_line_id: i64,
    pub quantity: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RefundMethod {
    Cash,
    Card,
    CreditAdjustment,
}

impl RefundMethod {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Cash => "cash",
            Self::Card => "card",
            Self::CreditAdjustment => "credit_adjustment",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefundRequest {
    pub method: RefundMethod,
    pub amount_minor: i64,
    pub reference: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordReturnRequest {
    pub sale_id: i64,
    pub idempotency_key: Option<String>,
    pub notes: Option<String>,
    #[serde(default)]
    pub lines: Vec<ReturnLineRequest>,
    #[serde(default)]
    pub refunds: Vec<RefundRequest>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnResult {
    pub sale: SaleDetail,
    pub return_id: i64,
    pub refund_total_minor: i64,
}

#[derive(Debug, FromRow)]
struct StoreSnapshot {
    store_name: String,
    currency_code: String,
    tax_enabled: bool,
    default_tax_rate_basis_points: i64,
    receipt_footer: Option<String>,
}

#[derive(Debug, Clone, FromRow)]
struct ItemForSale {
    id: i64,
    sku: String,
    barcode: Option<String>,
    name: String,
    sale_price_minor: i64,
    average_cost_minor: i64,
    track_stock: bool,
    is_service: bool,
    is_active: bool,
}

#[derive(Debug, Clone)]
struct ComputedLine {
    item: ItemForSale,
    quantity: i64,
    line_discount_minor: i64,
    sale_discount_allocated_minor: i64,
    line_subtotal_minor: i64,
    line_taxable_minor: i64,
    line_tax_minor: i64,
    line_total_minor: i64,
}

#[derive(Debug, Clone)]
struct SaleTotals {
    subtotal_minor: i64,
    line_discount_total_minor: i64,
    taxable_amount_minor: i64,
    tax_total_minor: i64,
    grand_total_minor: i64,
    sale_discount_minor: i64,
}

#[derive(Debug, Clone)]
struct ComputedSale {
    lines: Vec<ComputedLine>,
    totals: SaleTotals,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CheckoutIntentSnapshot {
    held_sale_id: Option<i64>,
    customer_id: Option<i64>,
    sale_discount_minor: i64,
    credit_due_minor: i64,
    cash_minor: i64,
    card_minor: i64,
    card_references: Vec<Option<String>>,
    lines: Vec<CheckoutLineSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CheckoutLineSnapshot {
    item_id: i64,
    quantity: i64,
    line_discount_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ReturnIntentSnapshot {
    sale_id: i64,
    lines: Vec<ReturnLineSnapshot>,
    refunds: Vec<RefundSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ReturnLineSnapshot {
    sale_line_id: i64,
    quantity: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RefundSnapshot {
    method: String,
    amount_minor: i64,
    reference: Option<String>,
}

fn effective_limit(limit: Option<i64>) -> i64 {
    limit.unwrap_or(DEFAULT_PAGE_SIZE).clamp(1, MAX_PAGE_SIZE)
}

fn effective_offset(offset: Option<i64>) -> i64 {
    offset.unwrap_or(0).max(0)
}

fn checked_add(a: i64, b: i64) -> AppResult<i64> {
    a.checked_add(b).ok_or_else(AppError::validation)
}

fn checked_sub(a: i64, b: i64) -> AppResult<i64> {
    a.checked_sub(b).ok_or_else(AppError::validation)
}

fn checked_mul(a: i64, b: i64) -> AppResult<i64> {
    a.checked_mul(b).ok_or_else(AppError::validation)
}

fn half_up_ratio(amount: i64, numerator: i64, denominator: i64) -> AppResult<i64> {
    if amount < 0 || numerator < 0 || denominator <= 0 {
        return Err(AppError::validation());
    }
    let value = i128::from(amount)
        .checked_mul(i128::from(numerator))
        .ok_or_else(AppError::validation)?;
    let denom = i128::from(denominator);
    let rounded = value
        .checked_add(denom / 2)
        .ok_or_else(AppError::validation)?
        / denom;
    i64::try_from(rounded).map_err(|_| AppError::validation())
}

fn tax_half_up(amount_minor: i64, tax_bps: i64) -> AppResult<i64> {
    half_up_ratio(amount_minor, tax_bps, 10_000)
}

fn required_idempotency_key(value: Option<&str>) -> AppResult<String> {
    let key = value.map(str::trim).filter(|v| !v.is_empty());
    let key = key.ok_or_else(AppError::validation)?;
    if key.chars().count() > 128 {
        return Err(AppError::validation());
    }
    Ok(key.to_string())
}

fn normalize_phone(value: &str) -> Option<String> {
    let digits: String = value.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        Some(digits)
    }
}

fn validate_currency(code: &str) -> AppResult<()> {
    if code.len() == 3 && code.bytes().all(|b| b.is_ascii_uppercase()) {
        Ok(())
    } else {
        Err(AppError::validation())
    }
}

fn payment_summary(payments: &[SalePayment], credit_due: i64) -> String {
    let mut parts = Vec::new();
    let cash: i64 = payments
        .iter()
        .filter(|p| p.method == "cash")
        .map(|p| p.amount_minor)
        .sum();
    let card: i64 = payments
        .iter()
        .filter(|p| p.method == "card")
        .map(|p| p.amount_minor)
        .sum();
    if cash > 0 {
        parts.push("Cash");
    }
    if card > 0 {
        parts.push("Card");
    }
    if credit_due > 0 {
        parts.push("Credit");
    }
    if parts.is_empty() {
        "None".to_string()
    } else {
        parts.join(" + ")
    }
}

async fn require_active_customer<'e, E>(executor: E, customer_id: i64) -> AppResult<()>
where
    E: sqlx::Executor<'e, Database = Sqlite>,
{
    let active: Option<i64> = sqlx::query_scalar("SELECT is_active FROM customers WHERE id = ?")
        .bind(customer_id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("customers", e))?;
    match active {
        Some(1) => Ok(()),
        Some(_) => Err(AppError::validation()),
        None => Err(AppError::not_found()),
    }
}

impl Database {
    pub async fn search_pos_items(
        &self,
        params: &PosItemLookupParams,
    ) -> AppResult<SaleSearchPage> {
        let limit = effective_limit(params.limit);
        let offset = effective_offset(params.offset);
        let pattern = params
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| like_pattern(&normalize_name(s)));

        let mut where_sql = String::from("WHERE i.is_active = 1");
        if pattern.is_some() {
            where_sql.push_str(
                " AND (i.normalized_name LIKE ? ESCAPE '\\' OR lower(i.sku) LIKE ? ESCAPE '\\' \
                 OR lower(COALESCE(i.barcode, '')) LIKE ? ESCAPE '\\' OR lower(COALESCE(b.name, '')) LIKE ? ESCAPE '\\' \
                 OR EXISTS (SELECT 1 FROM item_compatibility ic JOIN device_models dm ON dm.id = ic.device_model_id \
                     WHERE ic.item_id = i.id AND dm.normalized_name LIKE ? ESCAPE '\\'))",
            );
        }
        let select_sql = format!(
            "SELECT i.id, i.sku, i.barcode, i.name, b.name AS brand_name, \
             (SELECT group_concat(dm.name, ', ') FROM item_compatibility ic \
              JOIN device_models dm ON dm.id = ic.device_model_id WHERE ic.item_id = i.id) AS compatible_models, \
             i.sale_price_minor, i.on_hand_quantity, i.track_stock, i.is_service \
             FROM items i LEFT JOIN brands b ON b.id = i.brand_id {where_sql} \
             ORDER BY i.name ASC, i.id ASC LIMIT ? OFFSET ?"
        );
        let count_sql = format!(
            "SELECT COUNT(*) FROM items i LEFT JOIN brands b ON b.id = i.brand_id {where_sql}"
        );

        let mut query = sqlx::query_as::<_, PosItem>(&select_sql);
        let mut count_query = sqlx::query_scalar::<_, i64>(&count_sql);
        if let Some(p) = &pattern {
            for _ in 0..5 {
                query = query.bind(p);
                count_query = count_query.bind(p);
            }
        }
        let items = query
            .bind(limit)
            .bind(offset)
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("items", e))?;
        let total = count_query
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("items", e))?;
        Ok(Page {
            items,
            total,
            limit,
            offset,
        })
    }

    pub async fn lookup_barcode(&self, barcode: &str) -> AppResult<Option<PosItem>> {
        let barcode = barcode.trim();
        if barcode.is_empty() {
            return Ok(None);
        }
        sqlx::query_as::<_, PosItem>(
            "SELECT i.id, i.sku, i.barcode, i.name, b.name AS brand_name, \
             (SELECT group_concat(dm.name, ', ') FROM item_compatibility ic \
              JOIN device_models dm ON dm.id = ic.device_model_id WHERE ic.item_id = i.id) AS compatible_models, \
             i.sale_price_minor, i.on_hand_quantity, i.track_stock, i.is_service \
             FROM items i LEFT JOIN brands b ON b.id = i.brand_id \
             WHERE i.is_active = 1 AND i.barcode = ?",
        )
        .bind(barcode)
        .fetch_optional(self.pool())
        .await
        .map_err(|e| map_read_error("items", e))
    }

    pub async fn search_sale_customers(
        &self,
        params: &CustomerLookupParams,
    ) -> AppResult<Page<SaleCustomer>> {
        let limit = effective_limit(params.limit);
        let offset = effective_offset(params.offset);
        let pattern = params
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| like_pattern(&normalize_name(s)));
        let mut where_sql = String::from("WHERE c.is_active = 1");
        if pattern.is_some() {
            where_sql.push_str(
                " AND (lower(c.name) LIKE ? ESCAPE '\\' OR lower(COALESCE(c.phone, '')) LIKE ? ESCAPE '\\')",
            );
        }
        let sql = format!(
            "SELECT c.id, c.name, c.phone, c.credit_limit_minor, \
             COALESCE((SELECT SUM(CASE WHEN direction = 'increase' THEN amount_minor ELSE -amount_minor END) \
              FROM customer_credit_ledger l WHERE l.customer_id = c.id), 0) AS credit_balance_minor \
             FROM customers c {where_sql} ORDER BY c.name ASC LIMIT ? OFFSET ?"
        );
        let count_sql = format!("SELECT COUNT(*) FROM customers c {where_sql}");
        let mut query = sqlx::query_as::<_, SaleCustomer>(&sql);
        let mut count = sqlx::query_scalar::<_, i64>(&count_sql);
        if let Some(p) = &pattern {
            for _ in 0..2 {
                query = query.bind(p);
                count = count.bind(p);
            }
        }
        let items = query
            .bind(limit)
            .bind(offset)
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("customers", e))?;
        let total = count
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("customers", e))?;
        Ok(Page {
            items,
            total,
            limit,
            offset,
        })
    }

    pub async fn create_customer(
        &self,
        request: &CreateCustomerRequest,
    ) -> AppResult<SaleCustomer> {
        let name = request
            .name
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if name.is_empty() {
            return Err(AppError::validation());
        }
        let phone = trimmed_optional(request.phone.as_deref());
        let normalized_phone = phone.as_deref().and_then(normalize_phone);
        let email = trimmed_optional(request.email.as_deref());
        let address = trimmed_optional(request.address.as_deref());
        let notes = trimmed_optional(request.notes.as_deref());

        let id: i64 = sqlx::query_scalar(&format!(
            "INSERT INTO customers \
             (name, phone, normalized_phone, email, address, notes, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, {NOW}, {NOW}) RETURNING id",
        ))
        .bind(&name)
        .bind(&phone)
        .bind(&normalized_phone)
        .bind(&email)
        .bind(&address)
        .bind(&notes)
        .fetch_one(self.pool())
        .await
        .map_err(|e| map_write_error("customers", e))?;

        self.sale_customer_by_id(id).await
    }

    async fn sale_customer_by_id(&self, id: i64) -> AppResult<SaleCustomer> {
        sqlx::query_as::<_, SaleCustomer>(
            "SELECT c.id, c.name, c.phone, c.credit_limit_minor, \
             COALESCE((SELECT SUM(CASE WHEN direction = 'increase' THEN amount_minor ELSE -amount_minor END) \
              FROM customer_credit_ledger l WHERE l.customer_id = c.id), 0) AS credit_balance_minor \
             FROM customers c WHERE c.id = ? AND c.is_active = 1",
        )
        .bind(id)
        .fetch_optional(self.pool())
        .await
        .map_err(|e| map_read_error("customers", e))?
        .ok_or_else(AppError::not_found)
    }

    async fn store_snapshot<'e, E>(&self, executor: E) -> AppResult<StoreSnapshot>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        let snapshot: StoreSnapshot = sqlx::query_as(
            "SELECT store_name, currency_code, tax_enabled, default_tax_rate_basis_points, receipt_footer \
             FROM store_settings WHERE id = 1",
        )
        .fetch_one(executor)
        .await
        .map_err(|e| map_read_error("store_settings", e))?;
        validate_currency(&snapshot.currency_code)?;
        if !(0..=10_000).contains(&snapshot.default_tax_rate_basis_points) {
            return Err(AppError::validation());
        }
        Ok(snapshot)
    }

    async fn item_for_sale<'e, E>(&self, executor: E, item_id: i64) -> AppResult<ItemForSale>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, ItemForSale>(
            "SELECT id, sku, barcode, name, sale_price_minor, average_cost_minor, \
             track_stock, is_service, is_active FROM items WHERE id = ?",
        )
        .bind(item_id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("items", e))?
        .ok_or_else(AppError::not_found)
    }

    async fn compute_sale(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        lines: &[SaleCartLineRequest],
        sale_discount_minor: i64,
        tax_enabled: bool,
        tax_bps: i64,
    ) -> AppResult<ComputedSale> {
        if lines.is_empty() || sale_discount_minor < 0 || !(0..=10_000).contains(&tax_bps) {
            return Err(AppError::validation());
        }
        let mut seen = HashSet::new();
        let mut computed = Vec::with_capacity(lines.len());
        let mut alloc_base_total = 0_i64;
        let mut subtotal = 0_i64;
        let mut line_discount_total = 0_i64;

        for line in lines {
            if line.item_id <= 0 || line.quantity <= 0 {
                return Err(AppError::validation());
            }
            if !seen.insert(line.item_id) {
                return Err(AppError::validation());
            }
            let item = self.item_for_sale(&mut **tx, line.item_id).await?;
            if !item.is_active {
                return Err(AppError::validation());
            }
            let discount = line.line_discount_minor.unwrap_or(0);
            if discount < 0 {
                return Err(AppError::validation());
            }
            let line_subtotal = checked_mul(line.quantity, item.sale_price_minor)?;
            if discount > line_subtotal {
                return Err(AppError::validation());
            }
            let alloc_base = checked_sub(line_subtotal, discount)?;
            alloc_base_total = checked_add(alloc_base_total, alloc_base)?;
            subtotal = checked_add(subtotal, line_subtotal)?;
            line_discount_total = checked_add(line_discount_total, discount)?;
            computed.push(ComputedLine {
                item,
                quantity: line.quantity,
                line_discount_minor: discount,
                sale_discount_allocated_minor: 0,
                line_subtotal_minor: line_subtotal,
                line_taxable_minor: 0,
                line_tax_minor: 0,
                line_total_minor: 0,
            });
        }
        if sale_discount_minor > alloc_base_total {
            return Err(AppError::validation());
        }

        // Remainder policy: allocate sale discount proportionally to each line's
        // post-line-discount base, rounding down per line, and put the exact
        // remaining minor units on the final eligible line.
        let mut remaining = sale_discount_minor;
        let last_index = computed.len().saturating_sub(1);
        for (index, line) in computed.iter_mut().enumerate() {
            let base = checked_sub(line.line_subtotal_minor, line.line_discount_minor)?;
            let alloc = if index == last_index {
                remaining
            } else if alloc_base_total == 0 {
                0
            } else {
                half_up_ratio(sale_discount_minor, base, alloc_base_total)?.min(remaining)
            };
            line.sale_discount_allocated_minor = alloc;
            remaining = checked_sub(remaining, alloc)?;
            line.line_taxable_minor = checked_sub(base, alloc)?;
            line.line_tax_minor = if tax_enabled {
                tax_half_up(line.line_taxable_minor, tax_bps)?
            } else {
                0
            };
            line.line_total_minor = checked_add(line.line_taxable_minor, line.line_tax_minor)?;
        }
        if remaining != 0 {
            return Err(AppError::validation());
        }

        let mut taxable = 0_i64;
        let mut tax_total = 0_i64;
        let mut grand = 0_i64;
        for line in &computed {
            taxable = checked_add(taxable, line.line_taxable_minor)?;
            tax_total = checked_add(tax_total, line.line_tax_minor)?;
            grand = checked_add(grand, line.line_total_minor)?;
        }
        Ok(ComputedSale {
            lines: computed,
            totals: SaleTotals {
                subtotal_minor: subtotal,
                line_discount_total_minor: line_discount_total,
                taxable_amount_minor: taxable,
                tax_total_minor: tax_total,
                grand_total_minor: grand,
                sale_discount_minor,
            },
        })
    }

    fn quote_from_computed(computed: ComputedSale, tax_enabled: bool, tax_bps: i64) -> SaleQuote {
        SaleQuote {
            lines: computed
                .lines
                .into_iter()
                .map(|line| QuoteSaleLine {
                    item_id: line.item.id,
                    quantity: line.quantity,
                    unit_price_minor: line.item.sale_price_minor,
                    line_discount_minor: line.line_discount_minor,
                    sale_discount_allocated_minor: line.sale_discount_allocated_minor,
                    line_subtotal_minor: line.line_subtotal_minor,
                    line_taxable_minor: line.line_taxable_minor,
                    line_tax_minor: line.line_tax_minor,
                    line_total_minor: line.line_total_minor,
                })
                .collect(),
            subtotal_minor: computed.totals.subtotal_minor,
            line_discount_total_minor: computed.totals.line_discount_total_minor,
            sale_discount_minor: computed.totals.sale_discount_minor,
            taxable_amount_minor: computed.totals.taxable_amount_minor,
            tax_enabled,
            tax_rate_basis_points: tax_bps,
            tax_total_minor: computed.totals.tax_total_minor,
            grand_total_minor: computed.totals.grand_total_minor,
        }
    }

    pub async fn quote_sale(&self, request: &QuoteSaleRequest) -> AppResult<SaleQuote> {
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let settings = self.store_snapshot(&mut *tx).await?;
        let computed = self
            .compute_sale(
                &mut tx,
                &request.lines,
                request.sale_discount_minor.unwrap_or(0),
                settings.tax_enabled,
                settings.default_tax_rate_basis_points,
            )
            .await?;
        tx.rollback().await.map_err(|_| AppError::internal())?;
        Ok(Self::quote_from_computed(
            computed,
            settings.tax_enabled,
            settings.default_tax_rate_basis_points,
        ))
    }

    fn checkout_request_snapshot(
        request: &CheckoutSaleRequest,
        cash_minor: i64,
        card_minor: i64,
        credit_due_minor: i64,
    ) -> AppResult<CheckoutIntentSnapshot> {
        if request.held_sale_id.is_some_and(|id| id <= 0)
            || request.customer_id.is_some_and(|id| id <= 0)
            || request.sale_discount_minor.unwrap_or(0) < 0
            || credit_due_minor < 0
        {
            return Err(AppError::validation());
        }
        let mut seen = HashSet::new();
        let mut lines = Vec::with_capacity(request.lines.len());
        for line in &request.lines {
            let line_discount_minor = line.line_discount_minor.unwrap_or(0);
            if line.item_id <= 0
                || line.quantity <= 0
                || line_discount_minor < 0
                || !seen.insert(line.item_id)
            {
                return Err(AppError::validation());
            }
            lines.push(CheckoutLineSnapshot {
                item_id: line.item_id,
                quantity: line.quantity,
                line_discount_minor,
            });
        }
        if lines.is_empty() {
            return Err(AppError::validation());
        }
        Ok(CheckoutIntentSnapshot {
            held_sale_id: request.held_sale_id,
            customer_id: request.customer_id,
            sale_discount_minor: request.sale_discount_minor.unwrap_or(0),
            credit_due_minor,
            cash_minor,
            card_minor,
            card_references: request
                .payments
                .iter()
                .filter(|payment| matches!(payment.method, CheckoutPaymentMethod::Card))
                .map(|payment| trimmed_optional(payment.reference.as_deref()))
                .collect(),
            lines,
        })
    }

    fn persisted_checkout_snapshot(sale: &SaleDetail) -> CheckoutIntentSnapshot {
        CheckoutIntentSnapshot {
            held_sale_id: None,
            customer_id: sale.row.customer_id,
            sale_discount_minor: sale.row.sale_discount_minor,
            credit_due_minor: sale.row.credit_due_minor,
            cash_minor: sale
                .payments
                .iter()
                .filter(|payment| payment.method == "cash")
                .map(|payment| payment.amount_minor)
                .sum(),
            card_minor: sale
                .payments
                .iter()
                .filter(|payment| payment.method == "card")
                .map(|payment| payment.amount_minor)
                .sum(),
            card_references: sale
                .payments
                .iter()
                .filter(|payment| payment.method == "card")
                .map(|payment| trimmed_optional(payment.reference.as_deref()))
                .collect(),
            lines: sale
                .lines
                .iter()
                .map(|line| CheckoutLineSnapshot {
                    item_id: line.item_id,
                    quantity: line.quantity,
                    line_discount_minor: line.line_discount_minor,
                })
                .collect(),
        }
    }

    fn return_intent_snapshot(request: &RecordReturnRequest) -> ReturnIntentSnapshot {
        ReturnIntentSnapshot {
            sale_id: request.sale_id,
            lines: request
                .lines
                .iter()
                .map(|line| ReturnLineSnapshot {
                    sale_line_id: line.sale_line_id,
                    quantity: line.quantity,
                })
                .collect(),
            refunds: request
                .refunds
                .iter()
                .map(|refund| RefundSnapshot {
                    method: refund.method.as_str().to_string(),
                    amount_minor: refund.amount_minor,
                    reference: trimmed_optional(refund.reference.as_deref()),
                })
                .collect(),
        }
    }

    async fn persisted_return_snapshot(
        &self,
        return_id: i64,
        sale_id: i64,
    ) -> AppResult<ReturnIntentSnapshot> {
        let lines = sqlx::query_as::<_, (i64, i64)>(
            "SELECT sale_line_id, quantity FROM sale_return_lines WHERE return_id = ? ORDER BY id ASC",
        )
        .bind(return_id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("sale_return_lines", e))?
        .into_iter()
        .map(|(sale_line_id, quantity)| ReturnLineSnapshot {
            sale_line_id,
            quantity,
        })
        .collect();
        let refunds = sqlx::query_as::<_, (String, i64, Option<String>)>(
            "SELECT method, amount_minor, reference FROM sale_refunds WHERE return_id = ? ORDER BY id ASC",
        )
        .bind(return_id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("sale_refunds", e))?
        .into_iter()
        .map(|(method, amount_minor, reference)| RefundSnapshot {
            method,
            amount_minor,
            reference: trimmed_optional(reference.as_deref()),
        })
        .collect();
        Ok(ReturnIntentSnapshot {
            sale_id,
            lines,
            refunds,
        })
    }

    async fn insert_sale_lines(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        sale_id: i64,
        computed: &ComputedSale,
        tax_bps: i64,
    ) -> AppResult<()> {
        for (index, line) in computed.lines.iter().enumerate() {
            sqlx::query(&format!(
                "INSERT INTO sale_lines \
                 (sale_id, item_id, line_number, item_name_snapshot, item_sku_snapshot, barcode_snapshot, \
                  quantity, unit_price_minor, unit_cost_minor, line_discount_minor, \
                  sale_discount_allocated_minor, tax_rate_basis_points, line_subtotal_minor, \
                  line_taxable_minor, line_tax_minor, line_total_minor, track_stock_snapshot, \
                  is_service_snapshot, created_at) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, {NOW})",
            ))
            .bind(sale_id)
            .bind(line.item.id)
            .bind(i64::try_from(index + 1).map_err(|_| AppError::validation())?)
            .bind(&line.item.name)
            .bind(&line.item.sku)
            .bind(&line.item.barcode)
            .bind(line.quantity)
            .bind(line.item.sale_price_minor)
            .bind(line.item.average_cost_minor)
            .bind(line.line_discount_minor)
            .bind(line.sale_discount_allocated_minor)
            .bind(tax_bps)
            .bind(line.line_subtotal_minor)
            .bind(line.line_taxable_minor)
            .bind(line.line_tax_minor)
            .bind(line.line_total_minor)
            .bind(i64::from(line.item.track_stock))
            .bind(i64::from(line.item.is_service))
            .execute(&mut **tx)
            .await
            .map_err(|e| map_write_error("sale_lines", e))?;
        }
        Ok(())
    }

    pub async fn create_held_sale(&self, request: &HeldSaleRequest) -> AppResult<SaleDetail> {
        let sale_id = self.save_held_sale(None, request).await?;
        self.get_sale(sale_id).await
    }

    pub async fn update_held_sale(
        &self,
        id: i64,
        request: &UpdateHeldSaleRequest,
    ) -> AppResult<SaleDetail> {
        let sale_id = self.save_held_sale(Some(id), request).await?;
        self.get_sale(sale_id).await
    }

    async fn save_held_sale(&self, id: Option<i64>, request: &HeldSaleRequest) -> AppResult<i64> {
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        if let Some(customer_id) = request.customer_id {
            require_active_customer(&mut *tx, customer_id).await?;
        }
        let settings = self.store_snapshot(&mut *tx).await?;
        let computed = self
            .compute_sale(
                &mut tx,
                &request.lines,
                request.sale_discount_minor.unwrap_or(0),
                settings.tax_enabled,
                settings.default_tax_rate_basis_points,
            )
            .await?;
        let sale_id = if let Some(id) = id {
            let affected = sqlx::query(&format!(
                "UPDATE sales SET customer_id = ?, store_name_snapshot = ?, currency_code_snapshot = ?, \
                 receipt_footer_snapshot = ?, cashier_label_snapshot = 'Counter', sale_discount_minor = ?, \
                 tax_enabled = ?, tax_rate_basis_points = ?, subtotal_minor = ?, line_discount_total_minor = ?, \
                 taxable_amount_minor = ?, tax_total_minor = ?, grand_total_minor = ?, amount_paid_minor = 0, \
                 credit_due_minor = 0, change_due_minor = 0, notes = ?, updated_at = {NOW} \
                 WHERE id = ? AND status = 'held'",
            ))
            .bind(request.customer_id)
            .bind(&settings.store_name)
            .bind(&settings.currency_code)
            .bind(&settings.receipt_footer)
            .bind(computed.totals.sale_discount_minor)
            .bind(i64::from(settings.tax_enabled))
            .bind(settings.default_tax_rate_basis_points)
            .bind(computed.totals.subtotal_minor)
            .bind(computed.totals.line_discount_total_minor)
            .bind(computed.totals.taxable_amount_minor)
            .bind(computed.totals.tax_total_minor)
            .bind(computed.totals.grand_total_minor)
            .bind(trimmed_optional(request.notes.as_deref()))
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("sales", e))?
            .rows_affected();
            if affected != 1 {
                return Err(AppError::invalid_state());
            }
            sqlx::query("DELETE FROM sale_lines WHERE sale_id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(|e| map_write_error("sale_lines", e))?;
            id
        } else {
            sqlx::query_scalar(&format!(
                "INSERT INTO sales \
                 (status, customer_id, store_name_snapshot, currency_code_snapshot, receipt_footer_snapshot, \
                  cashier_label_snapshot, sale_discount_minor, tax_enabled, tax_rate_basis_points, subtotal_minor, \
                  line_discount_total_minor, taxable_amount_minor, tax_total_minor, grand_total_minor, notes, \
                  created_at, updated_at, held_at) \
                 VALUES ('held', ?, ?, ?, ?, 'Counter', ?, ?, ?, ?, ?, ?, ?, ?, ?, {NOW}, {NOW}, {NOW}) \
                 RETURNING id",
            ))
            .bind(request.customer_id)
            .bind(&settings.store_name)
            .bind(&settings.currency_code)
            .bind(&settings.receipt_footer)
            .bind(computed.totals.sale_discount_minor)
            .bind(i64::from(settings.tax_enabled))
            .bind(settings.default_tax_rate_basis_points)
            .bind(computed.totals.subtotal_minor)
            .bind(computed.totals.line_discount_total_minor)
            .bind(computed.totals.taxable_amount_minor)
            .bind(computed.totals.tax_total_minor)
            .bind(computed.totals.grand_total_minor)
            .bind(trimmed_optional(request.notes.as_deref()))
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_write_error("sales", e))?
        };
        self.insert_sale_lines(
            &mut tx,
            sale_id,
            &computed,
            settings.default_tax_rate_basis_points,
        )
        .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        Ok(sale_id)
    }

    pub async fn cancel_held_sale(&self, id: i64) -> AppResult<SaleDetail> {
        let affected = sqlx::query(&format!(
            "UPDATE sales SET status = 'cancelled', cancelled_at = {NOW}, updated_at = {NOW} \
             WHERE id = ? AND status = 'held'",
        ))
        .bind(id)
        .execute(self.pool())
        .await
        .map_err(|e| map_write_error("sales", e))?
        .rows_affected();
        if affected != 1 {
            return Err(AppError::invalid_state());
        }
        self.get_sale(id).await
    }

    pub async fn list_held_sales(&self) -> AppResult<Vec<SaleDetail>> {
        let ids: Vec<i64> = sqlx::query_scalar(
            "SELECT id FROM sales WHERE status = 'held' ORDER BY updated_at DESC, id DESC",
        )
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("sales", e))?;
        let mut details = Vec::with_capacity(ids.len());
        for id in ids {
            details.push(self.get_sale(id).await?);
        }
        Ok(details)
    }

    pub async fn checkout_sale(&self, request: &CheckoutSaleRequest) -> AppResult<SaleReceipt> {
        let key = required_idempotency_key(request.idempotency_key.as_deref())?;

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let credit_due = request.credit_minor.unwrap_or(0);
        let mut cash_total = 0_i64;
        let mut card_total = 0_i64;
        for payment in &request.payments {
            if payment.amount_minor <= 0 {
                return Err(AppError::payment_mismatch());
            }
            match payment.method {
                CheckoutPaymentMethod::Cash => {
                    cash_total = checked_add(cash_total, payment.amount_minor)?
                }
                CheckoutPaymentMethod::Card => {
                    card_total = checked_add(card_total, payment.amount_minor)?
                }
            }
        }
        let incoming_snapshot =
            Self::checkout_request_snapshot(request, cash_total, card_total, credit_due)?;
        if let Some(id) =
            sqlx::query_scalar::<_, i64>("SELECT id FROM sales WHERE idempotency_key = ?")
                .bind(&key)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| map_read_error("sales", e))?
        {
            let sale = self.get_sale(id).await?;
            if !(sale.row.status == "completed"
                || sale.row.status == "partially_returned"
                || sale.row.status == "returned")
            {
                return Err(AppError::conflict());
            }
            let mut persisted_snapshot = Self::persisted_checkout_snapshot(&sale);
            persisted_snapshot.held_sale_id = request
                .held_sale_id
                .filter(|held_sale_id| *held_sale_id == sale.row.id);
            if incoming_snapshot == persisted_snapshot {
                return Ok(SaleReceipt { sale });
            }
            return Err(AppError::checkout_key_conflict());
        }
        let settings = self.store_snapshot(&mut *tx).await?;
        let sale_discount = request.sale_discount_minor.unwrap_or(0);
        let computed = self
            .compute_sale(
                &mut tx,
                &request.lines,
                sale_discount,
                settings.tax_enabled,
                settings.default_tax_rate_basis_points,
            )
            .await?;
        if card_total > computed.totals.grand_total_minor {
            return Err(AppError::payment_mismatch());
        }
        let amount_paid = checked_add(cash_total, card_total)?;
        let total_with_change_base = checked_add(computed.totals.grand_total_minor, 0)?;
        let change_due = if credit_due > 0 {
            if request.customer_id.is_none()
                || checked_add(amount_paid, credit_due)? != total_with_change_base
            {
                return Err(AppError::payment_mismatch());
            }
            0
        } else if amount_paid >= computed.totals.grand_total_minor {
            checked_sub(amount_paid, computed.totals.grand_total_minor)?
        } else {
            return Err(AppError::payment_mismatch());
        };
        if credit_due > 0 && change_due > 0 {
            return Err(AppError::payment_mismatch());
        }
        if let Some(customer_id) = request.customer_id {
            require_active_customer(&mut *tx, customer_id).await?;
        } else if credit_due > 0 {
            return Err(AppError::payment_mismatch());
        }

        let cashier = trimmed_optional(request.cashier_label.as_deref())
            .unwrap_or_else(|| "Counter".to_string());
        let sale_id = if let Some(id) = request.held_sale_id {
            let status: Option<String> =
                sqlx::query_scalar("SELECT status FROM sales WHERE id = ?")
                    .bind(id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|e| map_read_error("sales", e))?;
            match status.as_deref() {
                Some("held") => {}
                Some(_) => return Err(AppError::invalid_state()),
                None => return Err(AppError::not_found()),
            }
            sqlx::query("DELETE FROM sale_lines WHERE sale_id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(|e| map_write_error("sale_lines", e))?;
            id
        } else {
            sqlx::query_scalar(&format!(
                "INSERT INTO sales \
                 (status, customer_id, idempotency_key, store_name_snapshot, currency_code_snapshot, \
                  receipt_footer_snapshot, cashier_label_snapshot, created_at, updated_at, held_at) \
                 VALUES ('held', ?, ?, ?, ?, ?, ?, {NOW}, {NOW}, {NOW}) RETURNING id",
            ))
            .bind(request.customer_id)
            .bind(&key)
            .bind(&settings.store_name)
            .bind(&settings.currency_code)
            .bind(&settings.receipt_footer)
            .bind(&cashier)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_write_error("sales", e))?
        };
        if request.held_sale_id.is_some() {
            sqlx::query("UPDATE sales SET idempotency_key = ? WHERE id = ?")
                .bind(&key)
                .bind(sale_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| map_write_error("sales", e))?;
        }
        let receipt_number = format!("S{:08}", sale_id);
        sqlx::query(&format!(
            "UPDATE sales SET status = 'completed', receipt_number = ?, customer_id = ?, \
             store_name_snapshot = ?, currency_code_snapshot = ?, receipt_footer_snapshot = ?, \
             cashier_label_snapshot = ?, sale_discount_minor = ?, tax_enabled = ?, tax_rate_basis_points = ?, \
             subtotal_minor = ?, line_discount_total_minor = ?, taxable_amount_minor = ?, tax_total_minor = ?, \
             grand_total_minor = ?, amount_paid_minor = ?, credit_due_minor = ?, change_due_minor = ?, \
             notes = ?, completed_at = {NOW}, updated_at = {NOW} WHERE id = ? AND status = 'held'",
        ))
        .bind(&receipt_number)
        .bind(request.customer_id)
        .bind(&settings.store_name)
        .bind(&settings.currency_code)
        .bind(&settings.receipt_footer)
        .bind(&cashier)
        .bind(computed.totals.sale_discount_minor)
        .bind(i64::from(settings.tax_enabled))
        .bind(settings.default_tax_rate_basis_points)
        .bind(computed.totals.subtotal_minor)
        .bind(computed.totals.line_discount_total_minor)
        .bind(computed.totals.taxable_amount_minor)
        .bind(computed.totals.tax_total_minor)
        .bind(computed.totals.grand_total_minor)
        .bind(amount_paid)
        .bind(credit_due)
        .bind(change_due)
        .bind(trimmed_optional(request.notes.as_deref()))
        .bind(sale_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("sales", e))?;
        self.insert_sale_lines(
            &mut tx,
            sale_id,
            &computed,
            settings.default_tax_rate_basis_points,
        )
        .await?;
        for payment in &request.payments {
            sqlx::query(&format!(
                "INSERT INTO sale_payments (sale_id, method, amount_minor, reference, created_at) \
                 VALUES (?, ?, ?, ?, {NOW})",
            ))
            .bind(sale_id)
            .bind(payment.method.as_str())
            .bind(payment.amount_minor)
            .bind(trimmed_optional(payment.reference.as_deref()))
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("sale_payments", e))?;
        }
        for line in &computed.lines {
            if line.item.track_stock && !line.item.is_service {
                let affected = sqlx::query(
                    "UPDATE items SET on_hand_quantity = on_hand_quantity - ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
                     WHERE id = ? AND on_hand_quantity >= ?",
                )
                .bind(line.quantity)
                .bind(line.item.id)
                .bind(line.quantity)
                .execute(&mut *tx)
                .await
                .map_err(|e| map_write_error("items", e))?
                .rows_affected();
                if affected != 1 {
                    return Err(AppError::insufficient_stock());
                }
                sqlx::query(&format!(
                    "INSERT INTO stock_movements \
                     (item_id, quantity_delta, movement_type, source_type, source_id, unit_cost_minor, created_at) \
                     VALUES (?, ?, 'sale', 'sale', ?, ?, {NOW})",
                ))
                .bind(line.item.id)
                .bind(-line.quantity)
                .bind(sale_id)
                .bind(line.item.average_cost_minor)
                .execute(&mut *tx)
                .await
                .map_err(|e| map_write_error("stock_movements", e))?;
            }
        }
        if credit_due > 0 {
            let customer_id = request.customer_id.ok_or_else(AppError::payment_mismatch)?;
            let previous = self.credit_balance(&mut tx, customer_id).await?;
            let balance = checked_add(previous, credit_due)?;
            sqlx::query(&format!(
                "INSERT INTO customer_credit_ledger \
                 (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
                 VALUES (?, 'sale', ?, 'increase', ?, ?, {NOW})",
            ))
            .bind(customer_id)
            .bind(sale_id)
            .bind(credit_due)
            .bind(balance)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("customer_credit_ledger", e))?;
        }
        tx.commit().await.map_err(|_| AppError::internal())?;
        Ok(SaleReceipt {
            sale: self.get_sale(sale_id).await?,
        })
    }

    async fn credit_balance(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        customer_id: i64,
    ) -> AppResult<i64> {
        sqlx::query_scalar(
            "SELECT COALESCE(SUM(CASE WHEN direction = 'increase' THEN amount_minor ELSE -amount_minor END), 0) \
             FROM customer_credit_ledger WHERE customer_id = ?",
        )
        .bind(customer_id)
        .fetch_one(&mut **tx)
        .await
        .map_err(|e| map_read_error("customer_credit_ledger", e))
    }

    async fn fetch_sale_row<'e, E>(&self, executor: E, id: i64) -> AppResult<SaleRow>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, SaleRow>(
            "SELECT s.id, s.receipt_number, s.status, s.customer_id, c.name AS customer_name, \
             s.store_name_snapshot, s.currency_code_snapshot, s.receipt_footer_snapshot, \
             s.cashier_label_snapshot, s.sale_discount_minor, s.tax_enabled, s.tax_rate_basis_points, \
             s.subtotal_minor, s.line_discount_total_minor, s.taxable_amount_minor, s.tax_total_minor, \
             s.grand_total_minor, s.amount_paid_minor, s.credit_due_minor, s.change_due_minor, \
             s.notes, s.created_at, s.updated_at, s.held_at, s.completed_at, s.cancelled_at, s.returned_at \
             FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?",
        )
        .bind(id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("sales", e))?
        .ok_or_else(AppError::not_found)
    }

    pub async fn get_sale(&self, id: i64) -> AppResult<SaleDetail> {
        let row = self.fetch_sale_row(self.pool(), id).await?;
        let lines = sqlx::query_as::<_, SaleLine>(
            "SELECT id, sale_id, item_id, line_number, item_name_snapshot, item_sku_snapshot, \
             barcode_snapshot, quantity, unit_price_minor, unit_cost_minor, line_discount_minor, \
             sale_discount_allocated_minor, tax_rate_basis_points, line_subtotal_minor, \
             line_taxable_minor, line_tax_minor, line_total_minor, track_stock_snapshot, \
             is_service_snapshot, returned_quantity, created_at \
             FROM sale_lines WHERE sale_id = ? ORDER BY line_number ASC",
        )
        .bind(id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("sale_lines", e))?;
        let payments = sqlx::query_as::<_, SalePayment>(
            "SELECT id, sale_id, method, amount_minor, reference, created_at \
             FROM sale_payments WHERE sale_id = ? ORDER BY id ASC",
        )
        .bind(id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("sale_payments", e))?;
        let returns = sqlx::query_as::<_, SaleReturnSummary>(
            "SELECT id, sale_id, return_number, refund_total_minor, refund_paid_minor, credit_adjusted_minor, created_at \
             FROM sale_returns WHERE sale_id = ? ORDER BY id DESC",
        )
        .bind(id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("sale_returns", e))?;
        let payment_summary = payment_summary(&payments, row.credit_due_minor);
        Ok(SaleDetail {
            row,
            lines,
            payments,
            returns,
            payment_summary,
        })
    }

    pub async fn get_sale_receipt(&self, id: i64) -> AppResult<SaleReceipt> {
        Ok(SaleReceipt {
            sale: self.get_sale(id).await?,
        })
    }

    pub async fn list_sales(&self, params: &SaleListParams) -> AppResult<SalePage> {
        let limit = effective_limit(params.limit);
        let offset = effective_offset(params.offset);
        let mut qb = QueryBuilder::<Sqlite>::new(
            "SELECT DISTINCT s.id FROM sales s \
             LEFT JOIN customers c ON c.id = s.customer_id \
             LEFT JOIN sale_lines sl ON sl.sale_id = s.id \
             LEFT JOIN sale_payments sp ON sp.sale_id = s.id WHERE s.status <> 'held'",
        );
        self.push_sale_filters(&mut qb, params);
        qb.push(" ORDER BY COALESCE(s.completed_at, s.updated_at) DESC, s.id DESC LIMIT ");
        qb.push_bind(limit);
        qb.push(" OFFSET ");
        qb.push_bind(offset);
        let ids: Vec<i64> = qb
            .build_query_scalar()
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("sales", e))?;
        let mut count_qb = QueryBuilder::<Sqlite>::new(
            "SELECT COUNT(DISTINCT s.id) FROM sales s \
             LEFT JOIN customers c ON c.id = s.customer_id \
             LEFT JOIN sale_lines sl ON sl.sale_id = s.id \
             LEFT JOIN sale_payments sp ON sp.sale_id = s.id WHERE s.status <> 'held'",
        );
        self.push_sale_filters(&mut count_qb, params);
        let total = count_qb
            .build_query_scalar::<i64>()
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("sales", e))?;
        let mut items = Vec::with_capacity(ids.len());
        for id in ids {
            items.push(self.get_sale(id).await?);
        }
        Ok(Page {
            items,
            total,
            limit,
            offset,
        })
    }

    fn push_sale_filters<'a>(&self, qb: &mut QueryBuilder<'a, Sqlite>, params: &'a SaleListParams) {
        if let Some(search) = params
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let pattern = like_pattern(&normalize_name(search));
            qb.push(" AND (lower(COALESCE(s.receipt_number, '')) LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR lower(COALESCE(c.name, '')) LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR lower(sl.item_name_snapshot) LIKE ");
            qb.push_bind(pattern);
            qb.push(" ESCAPE '\\')");
        }
        if let Some(customer_id) = params.customer_id {
            qb.push(" AND s.customer_id = ");
            qb.push_bind(customer_id);
        }
        if let Some(status) = params.status.as_deref() {
            qb.push(" AND s.status = ");
            qb.push_bind(status);
        }
        if let Some(method) = params.payment_method.as_deref() {
            qb.push(" AND sp.method = ");
            qb.push_bind(method);
        }
        if let Some(date_from) = params.date_from.as_deref() {
            qb.push(" AND substr(COALESCE(s.completed_at, s.updated_at), 1, 10) >= ");
            qb.push_bind(date_from);
        }
        if let Some(date_to) = params.date_to.as_deref() {
            qb.push(" AND substr(COALESCE(s.completed_at, s.updated_at), 1, 10) <= ");
            qb.push_bind(date_to);
        }
    }

    pub async fn record_sale_return(
        &self,
        request: &RecordReturnRequest,
    ) -> AppResult<ReturnResult> {
        if request.sale_id <= 0 || request.lines.is_empty() {
            return Err(AppError::validation());
        }
        let key = required_idempotency_key(request.idempotency_key.as_deref())?;
        if let Some((return_id, sale_id, total)) = sqlx::query_as::<_, (i64, i64, i64)>(
            "SELECT id, sale_id, refund_total_minor FROM sale_returns WHERE idempotency_key = ?",
        )
        .bind(&key)
        .fetch_optional(self.pool())
        .await
        .map_err(|e| map_read_error("sale_returns", e))?
        {
            let incoming = Self::return_intent_snapshot(request);
            let persisted = self.persisted_return_snapshot(return_id, sale_id).await?;
            if incoming == persisted {
                return Ok(ReturnResult {
                    sale: self.get_sale(sale_id).await?,
                    return_id,
                    refund_total_minor: total,
                });
            }
            return Err(AppError::return_key_conflict());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let sale = self.fetch_sale_row(&mut *tx, request.sale_id).await?;
        if !matches!(sale.status.as_str(), "completed" | "partially_returned") {
            return Err(AppError::invalid_state());
        }
        let mut seen = HashSet::new();
        let mut refund_total = 0_i64;
        let mut line_snapshots = Vec::new();
        for req_line in &request.lines {
            if req_line.quantity <= 0 || !seen.insert(req_line.sale_line_id) {
                return Err(AppError::validation());
            }
            let line: SaleLine = sqlx::query_as(
                "SELECT id, sale_id, item_id, line_number, item_name_snapshot, item_sku_snapshot, barcode_snapshot, \
                 quantity, unit_price_minor, unit_cost_minor, line_discount_minor, sale_discount_allocated_minor, \
                 tax_rate_basis_points, line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, \
                 track_stock_snapshot, is_service_snapshot, returned_quantity, created_at \
                 FROM sale_lines WHERE id = ? AND sale_id = ?",
            )
            .bind(req_line.sale_line_id)
            .bind(request.sale_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| map_read_error("sale_lines", e))?
            .ok_or_else(AppError::not_found)?;
            let new_cum_qty = checked_add(line.returned_quantity, req_line.quantity)?;
            if new_cum_qty > line.quantity {
                return Err(AppError::invalid_state());
            }
            let previous_refunded: i64 = sqlx::query_scalar(
                "SELECT COALESCE(SUM(line_refund_minor), 0) FROM sale_return_lines WHERE sale_line_id = ?",
            )
            .bind(line.id)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_read_error("sale_return_lines", e))?;
            let cumulative_refund =
                half_up_ratio(line.line_total_minor, new_cum_qty, line.quantity)?;
            let incremental = checked_sub(cumulative_refund, previous_refunded)?;
            refund_total = checked_add(refund_total, incremental)?;
            line_snapshots.push((
                line,
                req_line.quantity,
                new_cum_qty,
                previous_refunded,
                cumulative_refund,
                incremental,
            ));
        }
        let mut refund_paid = 0_i64;
        let mut credit_adjusted = 0_i64;
        let mut refund_by_method: HashMap<&'static str, i64> = HashMap::new();
        for refund in &request.refunds {
            if refund.amount_minor <= 0 {
                return Err(AppError::payment_mismatch());
            }
            match refund.method {
                RefundMethod::Cash | RefundMethod::Card => {
                    refund_paid = checked_add(refund_paid, refund.amount_minor)?;
                }
                RefundMethod::CreditAdjustment => {
                    credit_adjusted = checked_add(credit_adjusted, refund.amount_minor)?;
                }
            }
            let entry = refund_by_method.entry(refund.method.as_str()).or_insert(0);
            *entry = checked_add(*entry, refund.amount_minor)?;
        }
        if checked_add(refund_paid, credit_adjusted)? != refund_total {
            return Err(AppError::payment_mismatch());
        }
        if credit_adjusted > 0 && sale.customer_id.is_none() {
            return Err(AppError::payment_mismatch());
        }
        self.validate_refund_caps(&mut tx, request.sale_id, &refund_by_method)
            .await?;

        let return_id: i64 = sqlx::query_scalar(&format!(
            "INSERT INTO sale_returns \
             (sale_id, return_number, idempotency_key, refund_total_minor, refund_paid_minor, \
              credit_adjusted_minor, notes, created_at) \
             VALUES (?, 'pending', ?, ?, ?, ?, ?, {NOW}) RETURNING id",
        ))
        .bind(request.sale_id)
        .bind(&key)
        .bind(refund_total)
        .bind(refund_paid)
        .bind(credit_adjusted)
        .bind(trimmed_optional(request.notes.as_deref()))
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_write_error("sale_returns", e))?;
        let return_number = format!("SR{:08}", return_id);
        sqlx::query("UPDATE sale_returns SET return_number = ? WHERE id = ?")
            .bind(&return_number)
            .bind(return_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("sale_returns", e))?;

        for (line, qty, new_cum_qty, previous_refunded, cumulative_refund, incremental) in
            &line_snapshots
        {
            let affected = sqlx::query(
                "UPDATE sale_lines SET returned_quantity = returned_quantity + ? \
                 WHERE id = ? AND returned_quantity + ? <= quantity",
            )
            .bind(*qty)
            .bind(line.id)
            .bind(*qty)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("sale_lines", e))?
            .rows_affected();
            if affected != 1 {
                return Err(AppError::conflict());
            }
            let restore_stock = line.track_stock_snapshot && !line.is_service_snapshot;
            sqlx::query(&format!(
                "INSERT INTO sale_return_lines \
                 (return_id, sale_line_id, item_id, quantity, cumulative_quantity, unit_price_minor, \
                  unit_cost_minor, discount_allocated_minor, taxable_amount_minor, tax_refund_minor, \
                  previous_refunded_minor, line_refund_minor, cumulative_refund_minor, restore_stock, created_at) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, {NOW})",
            ))
            .bind(return_id)
            .bind(line.id)
            .bind(line.item_id)
            .bind(*qty)
            .bind(*new_cum_qty)
            .bind(line.unit_price_minor)
            .bind(line.unit_cost_minor)
            .bind(checked_add(line.line_discount_minor, line.sale_discount_allocated_minor)?)
            .bind(line.line_taxable_minor)
            .bind(line.line_tax_minor)
            .bind(*previous_refunded)
            .bind(*incremental)
            .bind(*cumulative_refund)
            .bind(i64::from(restore_stock))
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("sale_return_lines", e))?;
            if restore_stock {
                sqlx::query("UPDATE items SET on_hand_quantity = on_hand_quantity + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
                    .bind(*qty)
                    .bind(line.item_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| map_write_error("items", e))?;
                sqlx::query(&format!(
                    "INSERT INTO stock_movements \
                     (item_id, quantity_delta, movement_type, source_type, source_id, unit_cost_minor, created_at) \
                     VALUES (?, ?, 'customer_return', 'sale_return', ?, ?, {NOW})",
                ))
                .bind(line.item_id)
                .bind(*qty)
                .bind(return_id)
                .bind(line.unit_cost_minor)
                .execute(&mut *tx)
                .await
                .map_err(|e| map_write_error("stock_movements", e))?;
            }
        }
        for refund in &request.refunds {
            sqlx::query(&format!(
                "INSERT INTO sale_refunds (return_id, method, amount_minor, reference, created_at) \
                 VALUES (?, ?, ?, ?, {NOW})",
            ))
            .bind(return_id)
            .bind(refund.method.as_str())
            .bind(refund.amount_minor)
            .bind(trimmed_optional(refund.reference.as_deref()))
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("sale_refunds", e))?;
        }
        if credit_adjusted > 0 {
            let customer_id = sale.customer_id.ok_or_else(AppError::payment_mismatch)?;
            let previous = self.credit_balance(&mut tx, customer_id).await?;
            if credit_adjusted > previous {
                return Err(AppError::payment_mismatch());
            }
            let balance = checked_sub(previous, credit_adjusted)?;
            sqlx::query(&format!(
                "INSERT INTO customer_credit_ledger \
                 (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
                 VALUES (?, 'sale_return', ?, 'decrease', ?, ?, {NOW})",
            ))
            .bind(customer_id)
            .bind(return_id)
            .bind(credit_adjusted)
            .bind(balance)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("customer_credit_ledger", e))?;
        }
        let remaining: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sale_lines WHERE sale_id = ? AND returned_quantity < quantity",
        )
        .bind(request.sale_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_read_error("sale_lines", e))?;
        let new_status = if remaining == 0 {
            "returned"
        } else {
            "partially_returned"
        };
        let returned_at_expr = if remaining == 0 {
            format!(", returned_at = {NOW}")
        } else {
            String::new()
        };
        let sql = format!(
            "UPDATE sales SET status = ?, updated_at = {NOW}{returned_at_expr} WHERE id = ?"
        );
        sqlx::query(&sql)
            .bind(new_status)
            .bind(request.sale_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("sales", e))?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        Ok(ReturnResult {
            sale: self.get_sale(request.sale_id).await?,
            return_id,
            refund_total_minor: refund_total,
        })
    }

    async fn validate_refund_caps(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        sale_id: i64,
        refund_by_method: &HashMap<&'static str, i64>,
    ) -> AppResult<()> {
        for method in ["cash", "card"] {
            let requested = *refund_by_method.get(method).unwrap_or(&0);
            if requested == 0 {
                continue;
            }
            let paid: i64 = sqlx::query_scalar(
                "SELECT COALESCE(SUM(amount_minor), 0) FROM sale_payments WHERE sale_id = ? AND method = ?",
            )
            .bind(sale_id)
            .bind(method)
            .fetch_one(&mut **tx)
            .await
            .map_err(|e| map_read_error("sale_payments", e))?;
            let refunded: i64 = sqlx::query_scalar(
                "SELECT COALESCE(SUM(sr.amount_minor), 0) FROM sale_refunds sr \
                 JOIN sale_returns r ON r.id = sr.return_id WHERE r.sale_id = ? AND sr.method = ?",
            )
            .bind(sale_id)
            .bind(method)
            .fetch_one(&mut **tx)
            .await
            .map_err(|e| map_read_error("sale_refunds", e))?;
            if requested > checked_sub(paid, refunded)? {
                return Err(AppError::payment_mismatch());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    async fn fresh_db() -> (TempDir, Database) {
        let dir = TempDir::new().expect("temp dir");
        let path = dir.path().join("test.db");
        let db = Database::connect_at(&path).await.expect("connect");
        db.migrate().await.expect("migrate");
        (dir, db)
    }

    async fn seed_category(db: &Database) -> i64 {
        sqlx::query(
            "INSERT OR IGNORE INTO categories (name, normalized_name, created_at, updated_at) \
             VALUES ('Screens', 'screens', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        )
        .execute(db.pool())
        .await
        .unwrap();
        sqlx::query_scalar("SELECT id FROM categories WHERE normalized_name = 'screens'")
            .fetch_one(db.pool())
            .await
            .unwrap()
    }

    async fn seed_item(db: &Database, sku: &str, price: i64, qty: i64) -> i64 {
        let category_id = seed_category(db).await;
        sqlx::query_scalar(
            "INSERT INTO items \
             (sku, barcode, name, normalized_name, category_id, sale_price_minor, average_cost_minor, \
              on_hand_quantity, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, 100, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(sku)
        .bind(format!("BAR-{sku}"))
        .bind(format!("Item {sku}"))
        .bind(normalize_name(&format!("Item {sku}")))
        .bind(category_id)
        .bind(price)
        .bind(qty)
        .fetch_one(db.pool())
        .await
        .unwrap()
    }

    async fn seed_customer(db: &Database) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO customers (name, created_at, updated_at) \
             VALUES ('Ali', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .fetch_one(db.pool())
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn create_customer_trims_normalizes_and_is_searchable() {
        let (_dir, db) = fresh_db().await;
        let customer = db
            .create_customer(&CreateCustomerRequest {
                name: "  Ali   Khan  ".to_string(),
                phone: Some(" 0300-1234567 ".to_string()),
                email: Some(" ali@example.com ".to_string()),
                address: Some(" Market ".to_string()),
                notes: Some(" Good payer ".to_string()),
            })
            .await
            .unwrap();
        assert_eq!(customer.name, "Ali Khan");
        assert_eq!(customer.phone.as_deref(), Some("0300-1234567"));
        assert_eq!(customer.credit_balance_minor, 0);

        let normalized_phone: Option<String> =
            sqlx::query_scalar("SELECT normalized_phone FROM customers WHERE id = ?")
                .bind(customer.id)
                .fetch_one(db.pool())
                .await
                .unwrap();
        assert_eq!(normalized_phone.as_deref(), Some("03001234567"));

        let page = db
            .search_sale_customers(&CustomerLookupParams {
                search: Some("ali".to_string()),
                limit: Some(20),
                offset: Some(0),
            })
            .await
            .unwrap();
        assert_eq!(page.items[0].id, customer.id);
    }

    #[tokio::test]
    async fn create_customer_rejects_blank_name_and_duplicate_phone() {
        let (_dir, db) = fresh_db().await;
        let blank = db
            .create_customer(&CreateCustomerRequest {
                name: "   ".to_string(),
                phone: None,
                email: None,
                address: None,
                notes: None,
            })
            .await
            .expect_err("blank name");
        assert_eq!(blank.code, "validation_error");

        let request = CreateCustomerRequest {
            name: "Ali".to_string(),
            phone: Some("0300 1234567".to_string()),
            email: None,
            address: None,
            notes: None,
        };
        db.create_customer(&request).await.unwrap();
        let duplicate = db
            .create_customer(&CreateCustomerRequest {
                name: "Ali 2".to_string(),
                phone: Some("03001234567".to_string()),
                email: None,
                address: None,
                notes: None,
            })
            .await
            .expect_err("duplicate phone");
        assert_eq!(duplicate.code, "conflict");
    }

    fn line(item_id: i64, quantity: i64, discount: i64) -> SaleCartLineRequest {
        SaleCartLineRequest {
            item_id,
            quantity,
            line_discount_minor: Some(discount),
        }
    }

    fn cash_payment(amount_minor: i64) -> CheckoutPaymentRequest {
        CheckoutPaymentRequest {
            method: CheckoutPaymentMethod::Cash,
            amount_minor,
            reference: None,
        }
    }

    fn checkout_request(item_id: i64, amount_minor: i64, key: Option<&str>) -> CheckoutSaleRequest {
        CheckoutSaleRequest {
            held_sale_id: None,
            customer_id: None,
            sale_discount_minor: None,
            credit_minor: None,
            idempotency_key: key.map(str::to_string),
            cashier_label: None,
            notes: None,
            lines: vec![line(item_id, 1, 0)],
            payments: vec![cash_payment(amount_minor)],
        }
    }

    async fn table_count(db: &Database, table: &str) -> i64 {
        sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(db.pool())
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn barcode_lookup_and_duplicate_cart_validation() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 5).await;
        assert_eq!(db.lookup_barcode("BAR-A").await.unwrap().unwrap().id, item);
        let err = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: None,
                sale_discount_minor: None,
                credit_minor: None,
                idempotency_key: Some("dup-lines".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(item, 1, 0), line(item, 1, 0)],
                payments: vec![CheckoutPaymentRequest {
                    method: CheckoutPaymentMethod::Cash,
                    amount_minor: 200,
                    reference: None,
                }],
            })
            .await
            .expect_err("duplicate line");
        assert_eq!(err.code, "validation_error");
    }

    #[tokio::test]
    async fn sale_discount_allocation_tax_and_cash_change() {
        let (_dir, db) = fresh_db().await;
        sqlx::query("UPDATE store_settings SET tax_enabled = 1, default_tax_rate_basis_points = 500 WHERE id = 1")
            .execute(db.pool())
            .await
            .unwrap();
        let a = seed_item(&db, "A", 100, 10).await;
        let b = seed_item(&db, "B", 101, 10).await;
        let receipt = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: None,
                sale_discount_minor: Some(1),
                credit_minor: Some(0),
                idempotency_key: Some("alloc-tax".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(a, 1, 0), line(b, 1, 0)],
                payments: vec![CheckoutPaymentRequest {
                    method: CheckoutPaymentMethod::Cash,
                    amount_minor: 300,
                    reference: None,
                }],
            })
            .await
            .unwrap();
        let allocated: i64 = receipt
            .sale
            .lines
            .iter()
            .map(|l| l.sale_discount_allocated_minor)
            .sum();
        assert_eq!(allocated, 1);
        assert_eq!(receipt.sale.row.tax_total_minor, 10);
        assert_eq!(receipt.sale.row.grand_total_minor, 210);
        assert_eq!(receipt.sale.row.change_due_minor, 90);
    }

    #[tokio::test]
    async fn split_and_credit_payment_reconciliation() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 1000, 5).await;
        let customer = seed_customer(&db).await;
        let sale = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: Some(customer),
                sale_discount_minor: None,
                credit_minor: Some(300),
                idempotency_key: Some("partial-credit".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(item, 1, 0)],
                payments: vec![
                    CheckoutPaymentRequest {
                        method: CheckoutPaymentMethod::Cash,
                        amount_minor: 400,
                        reference: None,
                    },
                    CheckoutPaymentRequest {
                        method: CheckoutPaymentMethod::Card,
                        amount_minor: 300,
                        reference: Some("AUTH".to_string()),
                    },
                ],
            })
            .await
            .unwrap();
        assert_eq!(sale.sale.row.amount_paid_minor, 700);
        assert_eq!(sale.sale.row.credit_due_minor, 300);
        let balance: i64 = sqlx::query_scalar(
            "SELECT balance_after_minor FROM customer_credit_ledger WHERE source_type = 'sale'",
        )
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert_eq!(balance, 300);
    }

    #[tokio::test]
    async fn failed_checkout_rolls_back_stock_and_movements() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 1).await;
        let err = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: None,
                sale_discount_minor: None,
                credit_minor: None,
                idempotency_key: Some("stock-fail".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(item, 2, 0)],
                payments: vec![CheckoutPaymentRequest {
                    method: CheckoutPaymentMethod::Cash,
                    amount_minor: 200,
                    reference: None,
                }],
            })
            .await
            .expect_err("stock");
        assert_eq!(err.code, "insufficient_stock");
        let qty: i64 = sqlx::query_scalar("SELECT on_hand_quantity FROM items WHERE id = ?")
            .bind(item)
            .fetch_one(db.pool())
            .await
            .unwrap();
        let movements: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM stock_movements")
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(qty, 1);
        assert_eq!(movements, 0);
    }

    #[tokio::test]
    async fn checkout_requires_valid_caller_idempotency_key() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 5).await;
        for key in [None, Some("   ".to_string()), Some("x".repeat(129))] {
            let err = db
                .checkout_sale(&checkout_request(item, 100, key.as_deref()))
                .await
                .expect_err("invalid key");
            assert_eq!(err.code, "validation_error");
        }
        let sales = table_count(&db, "sales").await;
        assert_eq!(sales, 0);
    }

    #[tokio::test]
    async fn checkout_same_key_retries_only_equivalent_intent_without_duplicates() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 5).await;
        let first = db
            .checkout_sale(&checkout_request(item, 100, Some("same-key")))
            .await
            .unwrap();
        let retry = db
            .checkout_sale(&checkout_request(item, 100, Some("same-key")))
            .await
            .unwrap();
        assert_eq!(retry.sale.row.id, first.sale.row.id);
        assert_eq!(table_count(&db, "sales").await, 1);
        assert_eq!(table_count(&db, "sale_payments").await, 1);
        assert_eq!(table_count(&db, "stock_movements").await, 1);
        let qty: i64 = sqlx::query_scalar("SELECT on_hand_quantity FROM items WHERE id = ?")
            .bind(item)
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(qty, 4);

        let other_item = seed_item(&db, "B", 100, 5).await;
        let line_conflict = db
            .checkout_sale(&checkout_request(other_item, 100, Some("same-key")))
            .await
            .expect_err("different item");
        assert_eq!(line_conflict.code, "conflict");

        let payment_conflict = db
            .checkout_sale(&checkout_request(item, 200, Some("same-key")))
            .await
            .expect_err("different payment");
        assert_eq!(payment_conflict.code, "conflict");
    }

    #[tokio::test]
    async fn checkout_retry_uses_persisted_intent_not_current_item_state() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 5).await;
        let first = db
            .checkout_sale(&checkout_request(item, 100, Some("stable-retry")))
            .await
            .unwrap();

        sqlx::query("UPDATE items SET sale_price_minor = 999, is_active = 0 WHERE id = ?")
            .bind(item)
            .execute(db.pool())
            .await
            .unwrap();

        let retry = db
            .checkout_sale(&checkout_request(item, 100, Some("stable-retry")))
            .await
            .unwrap();
        assert_eq!(retry.sale.row.id, first.sale.row.id);
        assert_eq!(retry.sale.row.grand_total_minor, 100);
        assert_eq!(retry.sale.lines[0].unit_price_minor, 100);
        assert_eq!(table_count(&db, "sales").await, 1);
        assert_eq!(table_count(&db, "sale_payments").await, 1);
        assert_eq!(table_count(&db, "stock_movements").await, 1);
    }

    #[tokio::test]
    async fn checkout_same_key_different_customer_conflicts() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 5).await;
        db.checkout_sale(&checkout_request(item, 100, Some("customer-key")))
            .await
            .unwrap();
        let customer = seed_customer(&db).await;
        let mut request = checkout_request(item, 100, Some("customer-key"));
        request.customer_id = Some(customer);
        let err = db
            .checkout_sale(&request)
            .await
            .expect_err("customer differs");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn return_requires_valid_key_and_retries_without_duplicates() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 3).await;
        let sale = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: None,
                sale_discount_minor: None,
                credit_minor: None,
                idempotency_key: Some("return-base-key".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(item, 2, 0)],
                payments: vec![cash_payment(200)],
            })
            .await
            .unwrap();
        let line_id = sale.sale.lines[0].id;
        let base = RecordReturnRequest {
            sale_id: sale.sale.row.id,
            idempotency_key: Some("return-key".to_string()),
            notes: None,
            lines: vec![ReturnLineRequest {
                sale_line_id: line_id,
                quantity: 1,
            }],
            refunds: vec![RefundRequest {
                method: RefundMethod::Cash,
                amount_minor: 100,
                reference: None,
            }],
        };
        for key in [None, Some("   ".to_string()), Some("x".repeat(129))] {
            let mut invalid = base.clone();
            invalid.idempotency_key = key;
            let err = db
                .record_sale_return(&invalid)
                .await
                .expect_err("invalid return key");
            assert_eq!(err.code, "validation_error");
        }
        let first = db.record_sale_return(&base).await.unwrap();
        let retry = db.record_sale_return(&base).await.unwrap();
        assert_eq!(retry.return_id, first.return_id);
        assert_eq!(table_count(&db, "sale_returns").await, 1);
        assert_eq!(table_count(&db, "sale_return_lines").await, 1);
        assert_eq!(table_count(&db, "sale_refunds").await, 1);
        assert_eq!(table_count(&db, "stock_movements").await, 2);

        let mut different = base.clone();
        different.lines[0].quantity = 2;
        different.refunds[0].amount_minor = 200;
        let err = db
            .record_sale_return(&different)
            .await
            .expect_err("different return payload");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn equal_value_partial_returns_with_different_keys_both_succeed() {
        let (_dir, db) = fresh_db().await;
        let item_a = seed_item(&db, "A", 100, 2).await;
        let item_b = seed_item(&db, "B", 100, 2).await;
        let sale = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: None,
                sale_discount_minor: None,
                credit_minor: None,
                idempotency_key: Some("equal-return-base".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(item_a, 1, 0), line(item_b, 1, 0)],
                payments: vec![cash_payment(200)],
            })
            .await
            .unwrap();
        for (index, sale_line) in sale.sale.lines.iter().enumerate() {
            db.record_sale_return(&RecordReturnRequest {
                sale_id: sale.sale.row.id,
                idempotency_key: Some(format!("equal-return-{index}")),
                notes: None,
                lines: vec![ReturnLineRequest {
                    sale_line_id: sale_line.id,
                    quantity: 1,
                }],
                refunds: vec![RefundRequest {
                    method: RefundMethod::Cash,
                    amount_minor: 100,
                    reference: None,
                }],
            })
            .await
            .unwrap();
        }
        assert_eq!(table_count(&db, "sale_returns").await, 2);
    }

    #[tokio::test]
    async fn quote_sale_matches_checkout_and_performs_no_mutation() {
        let (_dir, db) = fresh_db().await;
        sqlx::query("UPDATE store_settings SET tax_enabled = 1, default_tax_rate_basis_points = 500 WHERE id = 1")
            .execute(db.pool())
            .await
            .unwrap();
        let item = seed_item(&db, "A", 101, 5).await;
        let quote = db
            .quote_sale(&QuoteSaleRequest {
                sale_discount_minor: Some(1),
                lines: vec![line(item, 1, 0)],
            })
            .await
            .unwrap();
        assert_eq!(quote.taxable_amount_minor, 100);
        assert_eq!(quote.tax_total_minor, 5);
        assert_eq!(quote.grand_total_minor, 105);
        assert_eq!(table_count(&db, "sales").await, 0);
        assert_eq!(table_count(&db, "stock_movements").await, 0);

        let sale = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: None,
                sale_discount_minor: Some(1),
                credit_minor: None,
                idempotency_key: Some("quote-match".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(item, 1, 0)],
                payments: vec![cash_payment(105)],
            })
            .await
            .unwrap();
        assert_eq!(sale.sale.row.subtotal_minor, quote.subtotal_minor);
        assert_eq!(sale.sale.row.tax_total_minor, quote.tax_total_minor);
        assert_eq!(sale.sale.row.grand_total_minor, quote.grand_total_minor);
    }

    #[tokio::test]
    async fn held_sale_has_no_stock_impact_and_can_cancel() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 2).await;
        let held = db
            .create_held_sale(&HeldSaleRequest {
                customer_id: None,
                sale_discount_minor: None,
                notes: None,
                lines: vec![line(item, 1, 0)],
            })
            .await
            .unwrap();
        assert_eq!(held.row.status, "held");
        let qty: i64 = sqlx::query_scalar("SELECT on_hand_quantity FROM items WHERE id = ?")
            .bind(item)
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(qty, 2);
        assert_eq!(
            db.cancel_held_sale(held.row.id).await.unwrap().row.status,
            "cancelled"
        );
    }

    #[tokio::test]
    async fn partial_returns_round_cumulatively_and_restore_stock() {
        let (_dir, db) = fresh_db().await;
        let item = seed_item(&db, "A", 100, 3).await;
        let sale = db
            .checkout_sale(&CheckoutSaleRequest {
                held_sale_id: None,
                customer_id: None,
                sale_discount_minor: Some(1),
                credit_minor: None,
                idempotency_key: Some("return-base".to_string()),
                cashier_label: None,
                notes: None,
                lines: vec![line(item, 3, 0)],
                payments: vec![CheckoutPaymentRequest {
                    method: CheckoutPaymentMethod::Cash,
                    amount_minor: 299,
                    reference: None,
                }],
            })
            .await
            .unwrap();
        let line_id = sale.sale.lines[0].id;
        let first = db
            .record_sale_return(&RecordReturnRequest {
                sale_id: sale.sale.row.id,
                idempotency_key: Some("return-one".to_string()),
                notes: None,
                lines: vec![ReturnLineRequest {
                    sale_line_id: line_id,
                    quantity: 1,
                }],
                refunds: vec![RefundRequest {
                    method: RefundMethod::Cash,
                    amount_minor: 100,
                    reference: None,
                }],
            })
            .await
            .unwrap();
        assert_eq!(first.refund_total_minor, 100);
        let second = db
            .record_sale_return(&RecordReturnRequest {
                sale_id: sale.sale.row.id,
                idempotency_key: Some("return-two".to_string()),
                notes: None,
                lines: vec![ReturnLineRequest {
                    sale_line_id: line_id,
                    quantity: 2,
                }],
                refunds: vec![RefundRequest {
                    method: RefundMethod::Cash,
                    amount_minor: 199,
                    reference: None,
                }],
            })
            .await
            .unwrap();
        assert_eq!(second.refund_total_minor, 199);
        assert_eq!(second.sale.row.status, "returned");
        let qty: i64 = sqlx::query_scalar("SELECT on_hand_quantity FROM items WHERE id = ?")
            .bind(item)
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(qty, 3);
    }
}
