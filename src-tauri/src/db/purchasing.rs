//! Purchasing records and stock receiving.
//!
//! Purchase drafts store only supplier/date/reference fields plus line
//! quantity and unit-cost snapshots. Line totals and purchase totals are
//! derived authoritatively from those persisted values. Receiving runs inside
//! one SQLite transaction: it re-reads the draft, validates references, updates
//! stock and weighted-average cost, inserts stock movements, and then marks the
//! purchase received.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sqlx::{FromRow, QueryBuilder, Sqlite};

use super::support::{like_pattern, map_read_error, map_write_error, normalize_name, Page};
use super::Database;
use crate::error::{AppError, AppResult};

const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";
const PURCHASE_COLUMNS: &str = "p.id, p.supplier_id, s.name AS supplier_name, p.status, \
     p.invoice_reference, p.normalized_reference, p.purchase_date, p.notes, \
     p.created_at, p.updated_at, p.received_at, p.cancelled_at";
const LINE_COLUMNS: &str = "pl.id, pl.purchase_id, pl.item_id, i.sku AS item_sku, \
     i.name AS item_name, pl.line_number, pl.quantity, pl.unit_cost_minor, \
     pl.notes, pl.created_at, pl.updated_at";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseRow {
    pub id: i64,
    pub supplier_id: i64,
    pub supplier_name: String,
    pub status: String,
    pub invoice_reference: Option<String>,
    pub normalized_reference: Option<String>,
    pub purchase_date: String,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub received_at: Option<String>,
    pub cancelled_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseLine {
    pub id: i64,
    pub purchase_id: i64,
    pub item_id: i64,
    pub item_sku: String,
    pub item_name: String,
    pub line_number: i64,
    pub quantity: i64,
    pub unit_cost_minor: i64,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl PurchaseLine {
    pub fn line_total_minor(&self) -> AppResult<i64> {
        checked_line_total(self.quantity, self.unit_cost_minor)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseLineDto {
    #[serde(flatten)]
    pub line: PurchaseLine,
    pub line_total_minor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseSummary {
    #[serde(flatten)]
    pub row: PurchaseRow,
    pub line_count: i64,
    pub total_quantity: i64,
    pub total_minor: i64,
}

#[derive(Debug, FromRow)]
struct PurchaseSummaryRow {
    pub id: i64,
    pub supplier_id: i64,
    pub supplier_name: String,
    pub status: String,
    pub invoice_reference: Option<String>,
    pub normalized_reference: Option<String>,
    pub purchase_date: String,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub received_at: Option<String>,
    pub cancelled_at: Option<String>,
}

#[derive(Debug, FromRow)]
struct PurchaseSummaryLine {
    purchase_id: i64,
    quantity: i64,
    unit_cost_minor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseDetail {
    #[serde(flatten)]
    pub row: PurchaseRow,
    pub lines: Vec<PurchaseLineDto>,
    pub total_quantity: i64,
    pub total_minor: i64,
}

pub type PurchasePage = Page<PurchaseSummary>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceivePurchaseResult {
    pub purchase: PurchaseDetail,
    pub movement_count: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseLineRequest {
    pub item_id: i64,
    pub quantity: i64,
    pub unit_cost_minor: i64,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePurchaseRequest {
    pub supplier_id: i64,
    pub invoice_reference: Option<String>,
    pub purchase_date: String,
    pub notes: Option<String>,
    #[serde(default)]
    pub lines: Vec<PurchaseLineRequest>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePurchaseRequest {
    pub supplier_id: i64,
    pub invoice_reference: Option<String>,
    pub purchase_date: String,
    pub notes: Option<String>,
    #[serde(default)]
    pub lines: Vec<PurchaseLineRequest>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PurchaseStatusFilter {
    Draft,
    Received,
    Cancelled,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseListParams {
    pub search: Option<String>,
    pub supplier_id: Option<i64>,
    pub status: Option<PurchaseStatusFilter>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

impl PurchaseListParams {
    fn effective_limit(&self) -> i64 {
        self.limit
            .unwrap_or(super::support::DEFAULT_PAGE_SIZE)
            .clamp(1, super::support::MAX_PAGE_SIZE)
    }

    fn effective_offset(&self) -> i64 {
        self.offset.unwrap_or(0).max(0)
    }

    fn search_pattern(&self) -> Option<String> {
        self.search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| like_pattern(&normalize_name(s)))
    }
}

impl PurchaseStatusFilter {
    fn as_str(self) -> &'static str {
        match self {
            PurchaseStatusFilter::Draft => "draft",
            PurchaseStatusFilter::Received => "received",
            PurchaseStatusFilter::Cancelled => "cancelled",
        }
    }
}

struct ValidatedPurchase {
    supplier_id: i64,
    invoice_reference: Option<String>,
    normalized_reference: Option<String>,
    purchase_date: String,
    notes: Option<String>,
    lines: Vec<ValidatedLine>,
}

struct ValidatedLine {
    item_id: i64,
    quantity: i64,
    unit_cost_minor: i64,
    notes: Option<String>,
}

#[derive(Debug, FromRow)]
struct ReceiveLine {
    item_id: i64,
    quantity: i64,
    unit_cost_minor: i64,
    on_hand_quantity: i64,
    average_cost_minor: i64,
    track_stock: bool,
    is_service: bool,
    is_active: bool,
}

fn checked_line_total(quantity: i64, unit_cost_minor: i64) -> AppResult<i64> {
    if quantity <= 0 || unit_cost_minor < 0 {
        return Err(AppError::validation());
    }
    quantity
        .checked_mul(unit_cost_minor)
        .ok_or_else(AppError::validation)
}

fn checked_sum_totals(lines: &[ValidatedLine]) -> AppResult<i64> {
    let mut total = 0_i64;
    for line in lines {
        total = total
            .checked_add(checked_line_total(line.quantity, line.unit_cost_minor)?)
            .ok_or_else(AppError::validation)?;
    }
    Ok(total)
}

fn normalize_reference(value: Option<&str>) -> (Option<String>, Option<String>) {
    let invoice_reference = super::support::trimmed_optional(value);
    let normalized_reference = invoice_reference
        .as_deref()
        .map(normalize_name)
        .filter(|v| !v.is_empty());
    (invoice_reference, normalized_reference)
}

fn validate_iso_date(value: &str) -> AppResult<String> {
    let date = value.trim();
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return Err(AppError::validation());
    }
    if !bytes
        .iter()
        .enumerate()
        .all(|(idx, b)| idx == 4 || idx == 7 || b.is_ascii_digit())
    {
        return Err(AppError::validation());
    }
    let year: i32 = date[0..4].parse().map_err(|_| AppError::validation())?;
    let month: i32 = date[5..7].parse().map_err(|_| AppError::validation())?;
    let day: i32 = date[8..10].parse().map_err(|_| AppError::validation())?;
    if year <= 0 || !(1..=12).contains(&month) {
        return Err(AppError::validation());
    }
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => return Err(AppError::validation()),
    };
    if !(1..=max_day).contains(&day) {
        return Err(AppError::validation());
    }
    Ok(date.to_string())
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn validate_purchase_fields(
    supplier_id: i64,
    invoice_reference: Option<&str>,
    purchase_date: &str,
    notes: Option<&str>,
    lines: &[PurchaseLineRequest],
) -> AppResult<ValidatedPurchase> {
    if supplier_id <= 0 {
        return Err(AppError::validation());
    }
    let (invoice_reference, normalized_reference) = normalize_reference(invoice_reference);
    let purchase_date = validate_iso_date(purchase_date)?;

    let mut seen_items = HashSet::new();
    let mut validated_lines = Vec::with_capacity(lines.len());
    for line in lines {
        if line.item_id <= 0 || line.quantity <= 0 || line.unit_cost_minor < 0 {
            return Err(AppError::validation());
        }
        if !seen_items.insert(line.item_id) {
            return Err(AppError::validation());
        }
        let valid_line = ValidatedLine {
            item_id: line.item_id,
            quantity: line.quantity,
            unit_cost_minor: line.unit_cost_minor,
            notes: super::support::trimmed_optional(line.notes.as_deref()),
        };
        checked_line_total(valid_line.quantity, valid_line.unit_cost_minor)?;
        validated_lines.push(valid_line);
    }
    checked_sum_totals(&validated_lines)?;

    Ok(ValidatedPurchase {
        supplier_id,
        invoice_reference,
        normalized_reference,
        purchase_date,
        notes: super::support::trimmed_optional(notes),
        lines: validated_lines,
    })
}

fn weighted_average_half_up(
    old_quantity: i64,
    old_average_cost: i64,
    received_quantity: i64,
    received_unit_cost: i64,
) -> AppResult<i64> {
    if old_quantity < 0 || old_average_cost < 0 || received_quantity <= 0 || received_unit_cost < 0
    {
        return Err(AppError::validation());
    }
    let new_total = old_quantity
        .checked_add(received_quantity)
        .ok_or_else(AppError::validation)?;
    if new_total <= 0 {
        return Err(AppError::validation());
    }

    let old_value = i128::from(old_quantity)
        .checked_mul(i128::from(old_average_cost))
        .ok_or_else(AppError::validation)?;
    let received_value = i128::from(received_quantity)
        .checked_mul(i128::from(received_unit_cost))
        .ok_or_else(AppError::validation)?;
    let numerator = old_value
        .checked_add(received_value)
        .ok_or_else(AppError::validation)?;
    let denominator = i128::from(new_total);
    let rounded = numerator
        .checked_add(denominator / 2)
        .ok_or_else(AppError::validation)?
        / denominator;
    i64::try_from(rounded).map_err(|_| AppError::validation())
}

fn purchase_row_from_summary_row(row: PurchaseSummaryRow) -> PurchaseRow {
    PurchaseRow {
        id: row.id,
        supplier_id: row.supplier_id,
        supplier_name: row.supplier_name,
        status: row.status,
        invoice_reference: row.invoice_reference,
        normalized_reference: row.normalized_reference,
        purchase_date: row.purchase_date,
        notes: row.notes,
        created_at: row.created_at,
        updated_at: row.updated_at,
        received_at: row.received_at,
        cancelled_at: row.cancelled_at,
    }
}

fn purchase_summary_from_parts(
    row: PurchaseRow,
    lines: &[PurchaseSummaryLine],
) -> AppResult<PurchaseSummary> {
    let mut total_quantity = 0_i64;
    let mut total_minor = 0_i64;
    for line in lines {
        total_quantity = total_quantity
            .checked_add(line.quantity)
            .ok_or_else(AppError::validation)?;
        let line_total = checked_line_total(line.quantity, line.unit_cost_minor)?;
        total_minor = total_minor
            .checked_add(line_total)
            .ok_or_else(AppError::validation)?;
    }
    Ok(PurchaseSummary {
        row,
        line_count: i64::try_from(lines.len()).map_err(|_| AppError::validation())?,
        total_quantity,
        total_minor,
    })
}

fn purchase_detail_from_parts(
    row: PurchaseRow,
    lines: Vec<PurchaseLine>,
) -> AppResult<PurchaseDetail> {
    let mut total_quantity = 0_i64;
    let mut total_minor = 0_i64;
    let mut dtos = Vec::with_capacity(lines.len());
    for line in lines {
        total_quantity = total_quantity
            .checked_add(line.quantity)
            .ok_or_else(AppError::validation)?;
        let line_total_minor = line.line_total_minor()?;
        total_minor = total_minor
            .checked_add(line_total_minor)
            .ok_or_else(AppError::validation)?;
        dtos.push(PurchaseLineDto {
            line,
            line_total_minor,
        });
    }
    Ok(PurchaseDetail {
        row,
        lines: dtos,
        total_quantity,
        total_minor,
    })
}

async fn require_active_supplier<'e, E>(executor: E, supplier_id: i64) -> AppResult<()>
where
    E: sqlx::Executor<'e, Database = Sqlite>,
{
    let active: Option<i64> = sqlx::query_scalar("SELECT is_active FROM suppliers WHERE id = ?")
        .bind(supplier_id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("suppliers", e))?;
    match active {
        Some(1) => Ok(()),
        Some(_) => Err(AppError::validation()),
        None => Err(AppError::not_found()),
    }
}

async fn validate_line_items(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    lines: &[ValidatedLine],
) -> AppResult<()> {
    for line in lines {
        let row: Option<(i64, i64, i64)> =
            sqlx::query_as("SELECT is_active, track_stock, is_service FROM items WHERE id = ?")
                .bind(line.item_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(|e| map_read_error("items", e))?;
        match row {
            Some((1, 1, 0)) => {}
            Some(_) => return Err(AppError::validation()),
            None => return Err(AppError::not_found()),
        }
    }
    Ok(())
}

impl Database {
    async fn fetch_purchase_row<'e, E>(&self, executor: E, id: i64) -> AppResult<PurchaseRow>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        let sql = format!(
            "SELECT {PURCHASE_COLUMNS} FROM purchases p \
             JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?",
        );
        sqlx::query_as::<_, PurchaseRow>(&sql)
            .bind(id)
            .fetch_optional(executor)
            .await
            .map_err(|e| map_read_error("purchases", e))?
            .ok_or_else(AppError::not_found)
    }

    async fn fetch_purchase_lines<'e, E>(
        &self,
        executor: E,
        id: i64,
    ) -> AppResult<Vec<PurchaseLine>>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        let sql = format!(
            "SELECT {LINE_COLUMNS} FROM purchase_lines pl \
             JOIN items i ON i.id = pl.item_id \
             WHERE pl.purchase_id = ? ORDER BY pl.line_number ASC",
        );
        sqlx::query_as::<_, PurchaseLine>(&sql)
            .bind(id)
            .fetch_all(executor)
            .await
            .map_err(|e| map_read_error("purchase_lines", e))
    }

    pub async fn get_purchase(&self, id: i64) -> AppResult<PurchaseDetail> {
        let row = self.fetch_purchase_row(self.pool(), id).await?;
        let lines = self.fetch_purchase_lines(self.pool(), id).await?;
        purchase_detail_from_parts(row, lines)
    }

    pub async fn create_purchase(
        &self,
        request: &CreatePurchaseRequest,
    ) -> AppResult<PurchaseDetail> {
        let v = validate_purchase_fields(
            request.supplier_id,
            request.invoice_reference.as_deref(),
            &request.purchase_date,
            request.notes.as_deref(),
            &request.lines,
        )?;

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        require_active_supplier(&mut *tx, v.supplier_id).await?;
        validate_line_items(&mut tx, &v.lines).await?;

        let purchase_id: i64 = sqlx::query_scalar(&format!(
            "INSERT INTO purchases \
             (supplier_id, status, invoice_reference, normalized_reference, purchase_date, notes, created_at, updated_at) \
             VALUES (?, 'draft', ?, ?, ?, ?, {NOW}, {NOW}) RETURNING id",
        ))
        .bind(v.supplier_id)
        .bind(&v.invoice_reference)
        .bind(&v.normalized_reference)
        .bind(&v.purchase_date)
        .bind(&v.notes)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_write_error("purchases", e))?;

        self.insert_purchase_lines(&mut tx, purchase_id, &v.lines)
            .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_purchase(purchase_id).await
    }

    pub async fn update_purchase(
        &self,
        id: i64,
        request: &UpdatePurchaseRequest,
    ) -> AppResult<PurchaseDetail> {
        let v = validate_purchase_fields(
            request.supplier_id,
            request.invoice_reference.as_deref(),
            &request.purchase_date,
            request.notes.as_deref(),
            &request.lines,
        )?;

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let status: Option<String> =
            sqlx::query_scalar("SELECT status FROM purchases WHERE id = ?")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| map_read_error("purchases", e))?;
        match status.as_deref() {
            Some("draft") => {}
            Some(_) => return Err(AppError::invalid_state()),
            None => return Err(AppError::not_found()),
        }

        require_active_supplier(&mut *tx, v.supplier_id).await?;
        validate_line_items(&mut tx, &v.lines).await?;

        sqlx::query(&format!(
            "UPDATE purchases SET supplier_id = ?, invoice_reference = ?, normalized_reference = ?, \
             purchase_date = ?, notes = ?, updated_at = {NOW} WHERE id = ?",
        ))
        .bind(v.supplier_id)
        .bind(&v.invoice_reference)
        .bind(&v.normalized_reference)
        .bind(&v.purchase_date)
        .bind(&v.notes)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("purchases", e))?;

        sqlx::query("DELETE FROM purchase_lines WHERE purchase_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("purchase_lines", e))?;
        self.insert_purchase_lines(&mut tx, id, &v.lines).await?;

        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_purchase(id).await
    }

    async fn insert_purchase_lines(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        purchase_id: i64,
        lines: &[ValidatedLine],
    ) -> AppResult<()> {
        for (index, line) in lines.iter().enumerate() {
            sqlx::query(&format!(
                "INSERT INTO purchase_lines \
                 (purchase_id, item_id, line_number, quantity, unit_cost_minor, notes, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?, {NOW}, {NOW})",
            ))
            .bind(purchase_id)
            .bind(line.item_id)
            .bind(i64::try_from(index + 1).map_err(|_| AppError::validation())?)
            .bind(line.quantity)
            .bind(line.unit_cost_minor)
            .bind(&line.notes)
            .execute(&mut **tx)
            .await
            .map_err(|e| map_write_error("purchase_lines", e))?;
        }
        Ok(())
    }

    pub async fn cancel_purchase(&self, id: i64) -> AppResult<PurchaseDetail> {
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let result = sqlx::query(&format!(
            "UPDATE purchases SET status = 'cancelled', cancelled_at = {NOW}, updated_at = {NOW} \
             WHERE id = ? AND status = 'draft'",
        ))
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("purchases", e))?;
        if result.rows_affected() != 1 {
            let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM purchases WHERE id = ?")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| map_read_error("purchases", e))?;
            return match exists {
                Some(_) => Err(AppError::invalid_state()),
                None => Err(AppError::not_found()),
            };
        }
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_purchase(id).await
    }

    pub async fn receive_purchase(&self, id: i64) -> AppResult<ReceivePurchaseResult> {
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let result = sqlx::query(&format!(
            "UPDATE purchases SET status = 'received', received_at = {NOW}, updated_at = {NOW} \
             WHERE id = ? AND status = 'draft'",
        ))
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("purchases", e))?;
        if result.rows_affected() != 1 {
            let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM purchases WHERE id = ?")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| map_read_error("purchases", e))?;
            return match exists {
                Some(_) => Err(AppError::invalid_state()),
                None => Err(AppError::not_found()),
            };
        }

        let supplier_id: i64 = sqlx::query_scalar("SELECT supplier_id FROM purchases WHERE id = ?")
            .bind(id)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_read_error("purchases", e))?;
        require_active_supplier(&mut *tx, supplier_id).await?;

        let lines = sqlx::query_as::<_, ReceiveLine>(
            "SELECT pl.item_id, pl.quantity, pl.unit_cost_minor, i.on_hand_quantity, \
             i.average_cost_minor, i.track_stock, i.is_service, i.is_active \
             FROM purchase_lines pl JOIN items i ON i.id = pl.item_id \
             WHERE pl.purchase_id = ? ORDER BY pl.line_number ASC",
        )
        .bind(id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| map_read_error("purchase_lines", e))?;
        if lines.is_empty() {
            return Err(AppError::validation());
        }

        let mut movement_count = 0_i64;
        for line in &lines {
            if !line.is_active || !line.track_stock || line.is_service {
                return Err(AppError::validation());
            }
            let new_quantity = line
                .on_hand_quantity
                .checked_add(line.quantity)
                .ok_or_else(AppError::validation)?;
            if line.on_hand_quantity < 0 || new_quantity < 0 {
                return Err(AppError::validation());
            }
            let new_average = weighted_average_half_up(
                line.on_hand_quantity,
                line.average_cost_minor,
                line.quantity,
                line.unit_cost_minor,
            )?;

            sqlx::query(&format!(
                "UPDATE items SET on_hand_quantity = ?, average_cost_minor = ?, updated_at = {NOW} \
                 WHERE id = ?",
            ))
            .bind(new_quantity)
            .bind(new_average)
            .bind(line.item_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("items", e))?;

            sqlx::query(&format!(
                "INSERT INTO stock_movements \
                 (item_id, quantity_delta, movement_type, source_type, source_id, unit_cost_minor, note, created_at) \
                 VALUES (?, ?, 'purchase_receipt', 'purchase', ?, ?, ?, {NOW})",
            ))
            .bind(line.item_id)
            .bind(line.quantity)
            .bind(id)
            .bind(line.unit_cost_minor)
            .bind("Purchase receipt")
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("stock_movements", e))?;
            movement_count = movement_count
                .checked_add(1)
                .ok_or_else(AppError::validation)?;
        }

        tx.commit().await.map_err(|_| AppError::internal())?;
        Ok(ReceivePurchaseResult {
            purchase: self.get_purchase(id).await?,
            movement_count,
        })
    }

    pub async fn list_purchases(&self, params: &PurchaseListParams) -> AppResult<PurchasePage> {
        let limit = params.effective_limit();
        let offset = params.effective_offset();
        let pattern = params.search_pattern();

        let mut list = QueryBuilder::<Sqlite>::new(format!(
            "SELECT {PURCHASE_COLUMNS} \
             FROM purchases p JOIN suppliers s ON s.id = p.supplier_id",
        ));
        push_purchase_where(&mut list, params, pattern.as_deref());
        list.push(" ORDER BY p.purchase_date DESC, p.id DESC LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset);
        let rows = list
            .build_query_as::<PurchaseSummaryRow>()
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("purchases", e))?;
        let purchase_ids: Vec<i64> = rows.iter().map(|row| row.id).collect();

        let mut count = QueryBuilder::<Sqlite>::new(
            "SELECT COUNT(*) FROM purchases p JOIN suppliers s ON s.id = p.supplier_id",
        );
        push_purchase_where(&mut count, params, pattern.as_deref());
        let total: i64 = count
            .build_query_scalar()
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("purchases", e))?;

        if purchase_ids.is_empty() {
            return Ok(PurchasePage {
                items: Vec::new(),
                total,
                limit,
                offset,
            });
        }

        let mut line_query = QueryBuilder::<Sqlite>::new(
            "SELECT purchase_id, quantity, unit_cost_minor FROM purchase_lines WHERE purchase_id IN (",
        );
        let mut separated = line_query.separated(", ");
        for purchase_id in &purchase_ids {
            separated.push_bind(purchase_id);
        }
        separated.push_unseparated(") ORDER BY purchase_id, line_number ASC");
        let summary_lines = line_query
            .build_query_as::<PurchaseSummaryLine>()
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("purchase_lines", e))?;
        let mut lines_by_purchase: HashMap<i64, Vec<PurchaseSummaryLine>> = HashMap::new();
        for line in summary_lines {
            lines_by_purchase
                .entry(line.purchase_id)
                .or_default()
                .push(line);
        }

        let mut items = Vec::with_capacity(rows.len());
        for row in rows {
            let id = row.id;
            let row = purchase_row_from_summary_row(row);
            let lines = lines_by_purchase.remove(&id).unwrap_or_default();
            items.push(purchase_summary_from_parts(row, &lines)?);
        }

        Ok(PurchasePage {
            items,
            total,
            limit,
            offset,
        })
    }
}

fn push_purchase_where<'a>(
    qb: &mut QueryBuilder<'a, Sqlite>,
    params: &PurchaseListParams,
    pattern: Option<&'a str>,
) {
    let mut has_clause = false;
    if let Some(supplier_id) = params.supplier_id {
        qb.push(if has_clause { " AND " } else { " WHERE " });
        has_clause = true;
        qb.push("p.supplier_id = ").push_bind(supplier_id);
    }
    if let Some(status) = params.status {
        qb.push(if has_clause { " AND " } else { " WHERE " });
        has_clause = true;
        qb.push("p.status = ").push_bind(status.as_str());
    }
    if let Some(ref date_from) = params.date_from {
        qb.push(if has_clause { " AND " } else { " WHERE " });
        has_clause = true;
        qb.push("p.purchase_date >= ").push_bind(date_from.clone());
    }
    if let Some(ref date_to) = params.date_to {
        qb.push(if has_clause { " AND " } else { " WHERE " });
        has_clause = true;
        qb.push("p.purchase_date <= ").push_bind(date_to.clone());
    }
    if let Some(pattern) = pattern {
        qb.push(if has_clause { " AND " } else { " WHERE " });
        qb.push("(p.normalized_reference LIKE ")
            .push_bind(pattern)
            .push(" ESCAPE '\\' OR s.normalized_name LIKE ")
            .push_bind(pattern)
            .push(" ESCAPE '\\')");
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

    async fn seed_supplier(db: &Database) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO suppliers (name, normalized_name, created_at, updated_at) \
             VALUES ('Parts Hub', 'parts hub', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .fetch_one(db.pool())
        .await
        .unwrap()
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

    async fn seed_item(db: &Database, sku: &str, quantity: i64, cost: i64) -> i64 {
        let category_id = seed_category(db).await;
        sqlx::query_scalar(
            "INSERT INTO items \
             (sku, name, normalized_name, category_id, on_hand_quantity, average_cost_minor, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(sku)
        .bind(sku)
        .bind(normalize_name(sku))
        .bind(category_id)
        .bind(quantity)
        .bind(cost)
        .fetch_one(db.pool())
        .await
        .unwrap()
    }

    fn purchase(supplier_id: i64, item_id: i64, qty: i64, cost: i64) -> CreatePurchaseRequest {
        CreatePurchaseRequest {
            supplier_id,
            invoice_reference: Some(" Inv 001 ".to_string()),
            purchase_date: "2026-07-08".to_string(),
            notes: None,
            lines: vec![PurchaseLineRequest {
                item_id,
                quantity: qty,
                unit_cost_minor: cost,
                notes: None,
            }],
        }
    }

    async fn stock_state(db: &Database, item_id: i64) -> (i64, i64) {
        sqlx::query_as("SELECT on_hand_quantity, average_cost_minor FROM items WHERE id = ?")
            .bind(item_id)
            .fetch_one(db.pool())
            .await
            .unwrap()
    }

    async fn purchase_movement_count(db: &Database, purchase_id: i64) -> i64 {
        sqlx::query_scalar(
            "SELECT COUNT(*) FROM stock_movements WHERE source_type = 'purchase' AND source_id = ?",
        )
        .bind(purchase_id)
        .fetch_one(db.pool())
        .await
        .unwrap()
    }

    async fn raw_purchase_with_lines(
        db: &Database,
        supplier_id: i64,
        lines: &[(i64, i64, i64)],
    ) -> i64 {
        let purchase_id: i64 = sqlx::query_scalar(
            "INSERT INTO purchases \
             (supplier_id, status, purchase_date, created_at, updated_at) \
             VALUES (?, 'draft', '2026-07-08', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .bind(supplier_id)
        .fetch_one(db.pool())
        .await
        .unwrap();
        for (index, (item_id, quantity, unit_cost_minor)) in lines.iter().enumerate() {
            sqlx::query(
                "INSERT INTO purchase_lines \
                 (purchase_id, item_id, line_number, quantity, unit_cost_minor, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            )
            .bind(purchase_id)
            .bind(item_id)
            .bind(i64::try_from(index + 1).unwrap())
            .bind(quantity)
            .bind(unit_cost_minor)
            .execute(db.pool())
            .await
            .unwrap();
        }
        purchase_id
    }

    #[test]
    fn weighted_average_rounds_half_up() {
        assert_eq!(weighted_average_half_up(1, 100, 1, 101).unwrap(), 101);
        assert_eq!(weighted_average_half_up(2, 100, 1, 101).unwrap(), 100);
    }

    #[tokio::test]
    async fn create_draft_computes_totals_and_normalizes_reference() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let created = db
            .create_purchase(&purchase(supplier_id, item_id, 3, 1250))
            .await
            .unwrap();
        assert_eq!(created.row.status, "draft");
        assert_eq!(created.row.invoice_reference.as_deref(), Some("Inv 001"));
        assert_eq!(created.row.normalized_reference.as_deref(), Some("inv 001"));
        assert_eq!(created.lines[0].line_total_minor, 3750);
        assert_eq!(created.total_minor, 3750);
    }

    #[tokio::test]
    async fn duplicate_item_in_draft_is_rejected_before_write() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let mut req = purchase(supplier_id, item_id, 1, 100);
        req.lines.push(PurchaseLineRequest {
            item_id,
            quantity: 1,
            unit_cost_minor: 200,
            notes: None,
        });
        assert_eq!(
            db.create_purchase(&req).await.expect_err("duplicate").code,
            "validation_error"
        );
    }

    #[tokio::test]
    async fn supplier_reference_is_unique_per_supplier_only() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let other_supplier = sqlx::query_scalar(
            "INSERT INTO suppliers (name, normalized_name, created_at, updated_at) \
             VALUES ('Other', 'other', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
        )
        .fetch_one(db.pool())
        .await
        .unwrap();
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        db.create_purchase(&purchase(supplier_id, item_id, 1, 100))
            .await
            .unwrap();
        assert_eq!(
            db.create_purchase(&purchase(supplier_id, item_id, 1, 100))
                .await
                .expect_err("dup")
                .code,
            "conflict"
        );
        db.create_purchase(&purchase(other_supplier, item_id, 1, 100))
            .await
            .expect("same reference for other supplier");
    }

    #[tokio::test]
    async fn invalid_date_and_overflow_are_rejected() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let mut bad_date = purchase(supplier_id, item_id, 1, 100);
        bad_date.purchase_date = "2026-99-99".to_string();
        assert_eq!(
            db.create_purchase(&bad_date).await.expect_err("date").code,
            "validation_error"
        );
        let overflow = purchase(supplier_id, item_id, i64::MAX, 2);
        assert_eq!(
            db.create_purchase(&overflow)
                .await
                .expect_err("overflow")
                .code,
            "validation_error"
        );
    }

    #[tokio::test]
    async fn failed_update_keeps_previous_lines_and_totals() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let created = db
            .create_purchase(&purchase(supplier_id, item_id, 2, 100))
            .await
            .unwrap();
        let mut bad = UpdatePurchaseRequest {
            supplier_id,
            invoice_reference: None,
            purchase_date: "2026-07-09".to_string(),
            notes: None,
            lines: vec![PurchaseLineRequest {
                item_id: 999,
                quantity: 1,
                unit_cost_minor: 100,
                notes: None,
            }],
        };
        assert_eq!(
            db.update_purchase(created.row.id, &bad)
                .await
                .expect_err("missing")
                .code,
            "not_found"
        );
        let fetched = db.get_purchase(created.row.id).await.unwrap();
        assert_eq!(fetched.total_minor, 200);
        assert_eq!(fetched.lines.len(), 1);
        bad.lines[0].item_id = item_id;
    }

    #[tokio::test]
    async fn receive_updates_stock_average_cost_and_movement() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 10, 1000).await;
        let created = db
            .create_purchase(&purchase(supplier_id, item_id, 10, 2000))
            .await
            .unwrap();
        let result = db.receive_purchase(created.row.id).await.unwrap();
        assert_eq!(result.purchase.row.status, "received");
        assert_eq!(result.movement_count, 1);
        let (qty, avg): (i64, i64) =
            sqlx::query_as("SELECT on_hand_quantity, average_cost_minor FROM items WHERE id = ?")
                .bind(item_id)
                .fetch_one(db.pool())
                .await
                .unwrap();
        assert_eq!(qty, 20);
        assert_eq!(avg, 1500);
        let (source_type, source_id): (String, i64) =
            sqlx::query_as("SELECT source_type, source_id FROM stock_movements WHERE item_id = ?")
                .bind(item_id)
                .fetch_one(db.pool())
                .await
                .unwrap();
        assert_eq!(source_type, "purchase");
        assert_eq!(source_id, created.row.id);
    }

    #[tokio::test]
    async fn duplicate_receipt_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let created = db
            .create_purchase(&purchase(supplier_id, item_id, 1, 100))
            .await
            .unwrap();
        db.receive_purchase(created.row.id).await.unwrap();
        assert_eq!(
            db.receive_purchase(created.row.id)
                .await
                .expect_err("second")
                .code,
            "invalid_state"
        );
    }

    #[tokio::test]
    async fn receive_multiple_lines_for_different_items() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_a = seed_item(&db, "A", 0, 0).await;
        let item_b = seed_item(&db, "B", 4, 250).await;
        let req = CreatePurchaseRequest {
            supplier_id,
            invoice_reference: None,
            purchase_date: "2026-07-08".to_string(),
            notes: None,
            lines: vec![
                PurchaseLineRequest {
                    item_id: item_a,
                    quantity: 3,
                    unit_cost_minor: 100,
                    notes: None,
                },
                PurchaseLineRequest {
                    item_id: item_b,
                    quantity: 2,
                    unit_cost_minor: 350,
                    notes: None,
                },
            ],
        };
        let created = db.create_purchase(&req).await.unwrap();
        let result = db.receive_purchase(created.row.id).await.unwrap();
        assert_eq!(result.movement_count, 2);

        let a: (i64, i64) =
            sqlx::query_as("SELECT on_hand_quantity, average_cost_minor FROM items WHERE id = ?")
                .bind(item_a)
                .fetch_one(db.pool())
                .await
                .unwrap();
        let b: (i64, i64) =
            sqlx::query_as("SELECT on_hand_quantity, average_cost_minor FROM items WHERE id = ?")
                .bind(item_b)
                .fetch_one(db.pool())
                .await
                .unwrap();
        assert_eq!(a, (3, 100));
        assert_eq!(b, (6, 283));
    }

    #[tokio::test]
    async fn inactive_supplier_or_item_rejected_before_receipt_effects() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let created = db
            .create_purchase(&purchase(supplier_id, item_id, 1, 100))
            .await
            .unwrap();
        sqlx::query("UPDATE suppliers SET is_active = 0 WHERE id = ?")
            .bind(supplier_id)
            .execute(db.pool())
            .await
            .unwrap();
        assert_eq!(
            db.receive_purchase(created.row.id)
                .await
                .expect_err("inactive supplier")
                .code,
            "validation_error"
        );

        sqlx::query("UPDATE suppliers SET is_active = 1 WHERE id = ?")
            .bind(supplier_id)
            .execute(db.pool())
            .await
            .unwrap();
        sqlx::query("UPDATE items SET is_active = 0 WHERE id = ?")
            .bind(item_id)
            .execute(db.pool())
            .await
            .unwrap();
        assert_eq!(
            db.receive_purchase(created.row.id)
                .await
                .expect_err("inactive item")
                .code,
            "validation_error"
        );
    }

    #[tokio::test]
    async fn cancelling_draft_blocks_edit_and_receive() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let created = db
            .create_purchase(&purchase(supplier_id, item_id, 1, 100))
            .await
            .unwrap();
        let cancelled = db.cancel_purchase(created.row.id).await.unwrap();
        assert_eq!(cancelled.row.status, "cancelled");

        let update = UpdatePurchaseRequest {
            supplier_id,
            invoice_reference: None,
            purchase_date: "2026-07-09".to_string(),
            notes: None,
            lines: vec![PurchaseLineRequest {
                item_id,
                quantity: 1,
                unit_cost_minor: 100,
                notes: None,
            }],
        };
        assert_eq!(
            db.update_purchase(created.row.id, &update)
                .await
                .expect_err("edit cancelled")
                .code,
            "invalid_state"
        );
        assert_eq!(
            db.receive_purchase(created.row.id)
                .await
                .expect_err("receive cancelled")
                .code,
            "invalid_state"
        );
    }

    #[tokio::test]
    async fn terminal_purchase_transitions_are_conditionally_claimed() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 3, 100).await;

        let received = db
            .create_purchase(&purchase(supplier_id, item_id, 2, 250))
            .await
            .unwrap();
        let result = db.receive_purchase(received.row.id).await.unwrap();
        assert_eq!(result.purchase.row.status, "received");
        assert!(result.purchase.row.received_at.is_some());
        assert_eq!(result.movement_count, 1);
        assert_eq!(purchase_movement_count(&db, received.row.id).await, 1);
        assert_eq!(
            db.receive_purchase(received.row.id)
                .await
                .expect_err("received again")
                .code,
            "invalid_state"
        );
        assert_eq!(
            db.cancel_purchase(received.row.id)
                .await
                .expect_err("cancel received")
                .code,
            "invalid_state"
        );

        let cancelled = db
            .create_purchase(&CreatePurchaseRequest {
                supplier_id,
                invoice_reference: Some("Cancel Me".to_string()),
                purchase_date: "2026-07-09".to_string(),
                notes: None,
                lines: vec![PurchaseLineRequest {
                    item_id,
                    quantity: 1,
                    unit_cost_minor: 100,
                    notes: None,
                }],
            })
            .await
            .unwrap();
        let before_stock = stock_state(&db, item_id).await;
        let cancelled_detail = db.cancel_purchase(cancelled.row.id).await.unwrap();
        assert_eq!(cancelled_detail.row.status, "cancelled");
        assert!(cancelled_detail.row.cancelled_at.is_some());
        assert_eq!(stock_state(&db, item_id).await, before_stock);
        assert_eq!(purchase_movement_count(&db, cancelled.row.id).await, 0);
        assert_eq!(
            db.cancel_purchase(cancelled.row.id)
                .await
                .expect_err("cancelled again")
                .code,
            "invalid_state"
        );
        assert_eq!(
            db.receive_purchase(cancelled.row.id)
                .await
                .expect_err("receive cancelled")
                .code,
            "invalid_state"
        );

        assert_eq!(
            db.receive_purchase(999_999)
                .await
                .expect_err("missing receive")
                .code,
            "not_found"
        );
        assert_eq!(
            db.cancel_purchase(999_999)
                .await
                .expect_err("missing cancel")
                .code,
            "not_found"
        );
    }

    #[tokio::test]
    async fn receive_rolls_back_when_one_line_fails() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let ok_item = seed_item(&db, "OK", 5, 100).await;
        let bad_item = seed_item(&db, "BAD", 5, 100).await;
        let req = CreatePurchaseRequest {
            supplier_id,
            invoice_reference: None,
            purchase_date: "2026-07-08".to_string(),
            notes: None,
            lines: vec![
                PurchaseLineRequest {
                    item_id: ok_item,
                    quantity: 2,
                    unit_cost_minor: 500,
                    notes: None,
                },
                PurchaseLineRequest {
                    item_id: bad_item,
                    quantity: 2,
                    unit_cost_minor: 500,
                    notes: None,
                },
            ],
        };
        let created = db.create_purchase(&req).await.expect("draft");
        let before_ok = stock_state(&db, ok_item).await;
        let before_movement_count = purchase_movement_count(&db, created.row.id).await;
        let before_purchase = db.get_purchase(created.row.id).await.unwrap();
        assert_eq!(before_purchase.row.status, "draft");
        assert!(before_purchase.row.received_at.is_none());
        sqlx::query("UPDATE items SET track_stock = 0 WHERE id = ?")
            .bind(bad_item)
            .execute(db.pool())
            .await
            .unwrap();
        assert_eq!(
            db.receive_purchase(created.row.id)
                .await
                .expect_err("receive fails")
                .code,
            "validation_error"
        );
        let after_purchase = db.get_purchase(created.row.id).await.unwrap();
        assert_eq!(stock_state(&db, ok_item).await, before_ok);
        assert_eq!(
            purchase_movement_count(&db, created.row.id).await,
            before_movement_count
        );
        assert_eq!(after_purchase.row.status, "draft");
        assert!(after_purchase.row.received_at.is_none());
        assert_eq!(
            after_purchase.total_quantity,
            before_purchase.total_quantity
        );
        assert_eq!(after_purchase.total_minor, before_purchase.total_minor);
        assert_eq!(after_purchase.lines.len(), before_purchase.lines.len());
        for (after, before) in after_purchase
            .lines
            .iter()
            .zip(before_purchase.lines.iter())
        {
            assert_eq!(after.line, before.line);
            assert_eq!(after.line_total_minor, before.line_total_minor);
        }

        sqlx::query("UPDATE items SET track_stock = 1 WHERE id = ?")
            .bind(bad_item)
            .execute(db.pool())
            .await
            .unwrap();
        let retry = db.receive_purchase(created.row.id).await.unwrap();
        assert_eq!(retry.purchase.row.status, "received");
        assert_eq!(retry.movement_count, 2);
        assert_eq!(
            db.receive_purchase(created.row.id)
                .await
                .expect_err("retry once only")
                .code,
            "invalid_state"
        );
    }

    #[tokio::test]
    async fn list_totals_match_detail_with_batched_multiple_purchase_lines() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_a = seed_item(&db, "A", 0, 0).await;
        let item_b = seed_item(&db, "B", 0, 0).await;
        let item_c = seed_item(&db, "C", 0, 0).await;

        let first = db
            .create_purchase(&CreatePurchaseRequest {
                supplier_id,
                invoice_reference: Some("FIRST".to_string()),
                purchase_date: "2026-07-09".to_string(),
                notes: None,
                lines: vec![
                    PurchaseLineRequest {
                        item_id: item_a,
                        quantity: 2,
                        unit_cost_minor: 150,
                        notes: None,
                    },
                    PurchaseLineRequest {
                        item_id: item_b,
                        quantity: 3,
                        unit_cost_minor: 200,
                        notes: None,
                    },
                ],
            })
            .await
            .unwrap();
        let second = db
            .create_purchase(&CreatePurchaseRequest {
                supplier_id,
                invoice_reference: Some("SECOND".to_string()),
                purchase_date: "2026-07-08".to_string(),
                notes: None,
                lines: vec![
                    PurchaseLineRequest {
                        item_id: item_b,
                        quantity: 1,
                        unit_cost_minor: 100,
                        notes: None,
                    },
                    PurchaseLineRequest {
                        item_id: item_c,
                        quantity: 4,
                        unit_cost_minor: 125,
                        notes: None,
                    },
                ],
            })
            .await
            .unwrap();

        let page = db
            .list_purchases(&PurchaseListParams {
                supplier_id: Some(supplier_id),
                date_from: None,
                date_to: None,
                limit: Some(10),
                offset: Some(0),
                ..PurchaseListParams::default()
            })
            .await
            .unwrap();
        assert_eq!(page.total, 2);
        assert_eq!(page.items.len(), 2);
        for summary in &page.items {
            let detail = db.get_purchase(summary.row.id).await.unwrap();
            assert_eq!(
                summary.line_count,
                i64::try_from(detail.lines.len()).unwrap()
            );
            assert_eq!(summary.total_quantity, detail.total_quantity);
            assert_eq!(summary.total_minor, detail.total_minor);
        }
        assert_eq!(page.items[0].row.id, first.row.id);
        assert_eq!(page.items[1].row.id, second.row.id);

        let first_page = db
            .list_purchases(&PurchaseListParams {
                limit: Some(1),
                offset: Some(0),
                ..PurchaseListParams::default()
            })
            .await
            .unwrap();
        assert_eq!(first_page.total, 2);
        assert_eq!(first_page.items.len(), 1);
        assert_eq!(first_page.items[0].row.id, first.row.id);
        assert_eq!(first_page.items[0].total_minor, 900);

        let second_page = db
            .list_purchases(&PurchaseListParams {
                limit: Some(1),
                offset: Some(1),
                ..PurchaseListParams::default()
            })
            .await
            .unwrap();
        assert_eq!(second_page.total, 2);
        assert_eq!(second_page.items.len(), 1);
        assert_eq!(second_page.items[0].row.id, second.row.id);
        assert_eq!(second_page.items[0].total_minor, 600);
    }

    #[tokio::test]
    async fn list_purchases_returns_empty_page_without_line_query_totals() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        db.create_purchase(&purchase(supplier_id, item_id, 1, 100))
            .await
            .unwrap();

        let page = db
            .list_purchases(&PurchaseListParams {
                search: Some("does-not-exist".to_string()),
                limit: Some(10),
                offset: Some(0),
                ..PurchaseListParams::default()
            })
            .await
            .unwrap();
        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
    }

    #[tokio::test]
    async fn list_purchase_total_multiplication_overflow_returns_safe_error() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        raw_purchase_with_lines(&db, supplier_id, &[(item_id, i64::MAX, 2)]).await;

        let error = db
            .list_purchases(&PurchaseListParams::default())
            .await
            .expect_err("overflow");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn list_purchase_total_addition_overflow_returns_safe_error() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_a = seed_item(&db, "A", 0, 0).await;
        let item_b = seed_item(&db, "B", 0, 0).await;
        raw_purchase_with_lines(&db, supplier_id, &[(item_a, 1, i64::MAX), (item_b, 1, 1)]).await;

        let error = db
            .list_purchases(&PurchaseListParams::default())
            .await
            .expect_err("overflow");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn history_filters_searches_and_paginates() {
        let (_dir, db) = fresh_db().await;
        let supplier_id = seed_supplier(&db).await;
        let item_id = seed_item(&db, "LCD", 0, 0).await;
        let mut first = purchase(supplier_id, item_id, 1, 100);
        first.invoice_reference = Some("AAA".to_string());
        first.purchase_date = "2026-07-01".to_string();
        db.create_purchase(&first).await.unwrap();
        let mut second = purchase(supplier_id, item_id, 2, 100);
        second.invoice_reference = Some("BBB".to_string());
        second.purchase_date = "2026-07-09".to_string();
        db.create_purchase(&second).await.unwrap();

        let page = db
            .list_purchases(&PurchaseListParams {
                search: Some("bbb".to_string()),
                supplier_id: Some(supplier_id),
                status: Some(PurchaseStatusFilter::Draft),
                date_from: None,
                date_to: None,
                limit: Some(10),
                offset: Some(0),
            })
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].row.invoice_reference.as_deref(), Some("BBB"));
        assert_eq!(page.items[0].total_minor, 200);
    }
}
