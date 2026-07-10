//! Repair job persistence, estimate, payment, stock, and delivery workflows.
//!
//! The repair backend owns authoritative totals, status transitions,
//! idempotency, customer-credit integration, and auditable stock movements.

use serde::{Deserialize, Serialize};
use sqlx::{FromRow, QueryBuilder, Sqlite};

use super::support::{
    like_pattern, map_read_error, map_write_error, normalize_name, trimmed_optional, Page,
    DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE,
};
use super::Database;
use crate::error::{AppError, AppResult};

const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

const STATUSES: [&str; 11] = [
    "received",
    "diagnosing",
    "awaiting_approval",
    "approved",
    "in_progress",
    "awaiting_part",
    "ready",
    "delivered",
    "unrepairable",
    "cancelled",
    "estimate_rejected",
];

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairJobRow {
    pub id: i64,
    pub repair_number: String,
    pub customer_id: i64,
    pub customer_name_snapshot: String,
    pub customer_phone_snapshot: Option<String>,
    pub device_type: String,
    pub device_brand: String,
    pub device_model: String,
    pub device_color: Option<String>,
    pub imei_serial: Option<String>,
    pub reported_fault: String,
    pub intake_condition: Option<String>,
    pub accessories_received: Option<String>,
    pub access_state: String,
    pub technician_label_snapshot: Option<String>,
    pub cashier_label_snapshot: Option<String>,
    pub diagnosis: Option<String>,
    pub internal_notes: Option<String>,
    pub customer_visible_notes: Option<String>,
    pub estimated_completion_date: Option<String>,
    pub current_estimate_revision: Option<i64>,
    pub approved_estimate_revision: Option<i64>,
    pub status: String,
    pub final_labor_subtotal_minor: Option<i64>,
    pub final_parts_subtotal_minor: Option<i64>,
    pub final_discount_minor: Option<i64>,
    pub final_taxable_amount_minor: Option<i64>,
    pub final_tax_enabled: Option<bool>,
    pub final_tax_rate_basis_points: Option<i64>,
    pub final_tax_total_minor: Option<i64>,
    pub final_grand_total_minor: Option<i64>,
    pub final_cash_card_paid_minor: Option<i64>,
    pub final_credit_due_minor: Option<i64>,
    pub final_change_due_minor: Option<i64>,
    pub store_name_snapshot: Option<String>,
    pub currency_code_snapshot: Option<String>,
    pub receipt_footer_snapshot: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub approved_at: Option<String>,
    pub ready_at: Option<String>,
    pub delivered_at: Option<String>,
    pub cancelled_at: Option<String>,
    pub unrepairable_at: Option<String>,
    pub estimate_rejected_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairEstimateRevision {
    pub id: i64,
    pub repair_id: i64,
    pub revision_number: i64,
    pub status: String,
    pub repair_discount_minor: i64,
    pub labor_subtotal_minor: i64,
    pub parts_subtotal_minor: i64,
    pub taxable_amount_minor: i64,
    pub tax_enabled: bool,
    pub tax_rate_basis_points: i64,
    pub tax_total_minor: i64,
    pub grand_total_minor: i64,
    pub created_at: String,
    pub approved_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairLaborLine {
    pub id: i64,
    pub repair_id: i64,
    pub estimate_revision: i64,
    pub line_number: i64,
    pub description: String,
    pub quantity_units: i64,
    pub unit_price_minor: i64,
    pub line_discount_minor: i64,
    pub line_subtotal_minor: i64,
    pub line_taxable_minor: i64,
    pub line_tax_minor: i64,
    pub line_total_minor: i64,
    pub locked: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairPartLine {
    pub id: i64,
    pub repair_id: i64,
    pub estimate_revision: i64,
    pub item_id: Option<i64>,
    pub line_number: i64,
    pub item_name_snapshot: String,
    pub item_sku_snapshot: Option<String>,
    pub barcode_snapshot: Option<String>,
    pub track_stock_snapshot: bool,
    pub is_service_snapshot: bool,
    pub requested_quantity: i64,
    pub consumed_quantity: i64,
    pub restored_quantity: i64,
    pub unit_selling_price_minor: i64,
    pub line_discount_minor: i64,
    pub line_subtotal_minor: i64,
    pub line_taxable_minor: i64,
    pub line_tax_minor: i64,
    pub line_total_minor: i64,
    pub locked: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairStatusHistory {
    pub id: i64,
    pub repair_id: i64,
    pub previous_status: Option<String>,
    pub new_status: String,
    pub reason_note: Option<String>,
    pub actor_label: Option<String>,
    pub changed_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairPaymentEvent {
    pub id: i64,
    pub repair_id: i64,
    pub operation_id: i64,
    pub event_type: String,
    pub stage: String,
    pub cash_amount_minor: i64,
    pub card_amount_minor: i64,
    pub card_reference: Option<String>,
    pub reason: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairPartEvent {
    pub id: i64,
    pub repair_id: i64,
    pub repair_part_id: i64,
    pub operation_id: i64,
    pub event_type: String,
    pub quantity: i64,
    pub unit_cost_minor: i64,
    pub total_cost_minor: i64,
    pub original_consume_event_id: Option<i64>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RepairDocument {
    pub id: i64,
    pub repair_id: i64,
    pub document_type: String,
    pub revision_number: i64,
    pub operation_id: Option<i64>,
    pub snapshot_json: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairDetail {
    #[serde(flatten)]
    pub row: RepairJobRow,
    pub estimates: Vec<RepairEstimateRevision>,
    pub labor: Vec<RepairLaborLine>,
    pub parts: Vec<RepairPartLine>,
    pub payments: Vec<RepairPaymentEvent>,
    pub part_events: Vec<RepairPartEvent>,
    pub status_history: Vec<RepairStatusHistory>,
    pub documents: Vec<RepairDocument>,
    pub gross_cash_advance_minor: i64,
    pub gross_card_advance_minor: i64,
    pub cash_advance_refund_minor: i64,
    pub card_advance_refund_minor: i64,
    pub net_cash_advance_minor: i64,
    pub net_card_advance_minor: i64,
}

pub type RepairPage = Page<RepairJobRow>;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairListParams {
    pub search: Option<String>,
    pub status: Option<String>,
    pub statuses: Option<Vec<String>>,
    pub customer_id: Option<i64>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRepairRequest {
    pub idempotency_key: String,
    pub customer_id: i64,
    pub device_type: String,
    pub device_brand: String,
    pub device_model: String,
    pub device_color: Option<String>,
    pub imei_serial: Option<String>,
    pub reported_fault: String,
    pub intake_condition: Option<String>,
    pub accessories_received: Option<String>,
    pub access_state: String,
    pub technician_label: Option<String>,
    pub cashier_label: Option<String>,
    pub internal_notes: Option<String>,
    pub customer_visible_notes: Option<String>,
    pub estimated_completion_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRepairIntakeRequest {
    pub customer_id: Option<i64>,
    pub device_type: String,
    pub device_brand: String,
    pub device_model: String,
    pub device_color: Option<String>,
    pub imei_serial: Option<String>,
    pub reported_fault: String,
    pub intake_condition: Option<String>,
    pub accessories_received: Option<String>,
    pub access_state: String,
    pub technician_label: Option<String>,
    pub cashier_label: Option<String>,
    pub internal_notes: Option<String>,
    pub customer_visible_notes: Option<String>,
    pub estimated_completion_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRepairDiagnosisRequest {
    pub diagnosis: Option<String>,
    pub internal_notes: Option<String>,
    pub customer_visible_notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteRepairEstimateRequest {
    pub repair_id: i64,
    pub repair_discount_minor: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairQuote {
    pub repair_id: i64,
    pub revision_number: i64,
    pub repair_discount_minor: i64,
    pub labor_subtotal_minor: i64,
    pub parts_subtotal_minor: i64,
    pub taxable_amount_minor: i64,
    pub tax_enabled: bool,
    pub tax_rate_basis_points: i64,
    pub tax_total_minor: i64,
    pub grand_total_minor: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationRequest {
    pub repair_id: i64,
    pub idempotency_key: String,
    pub actor_label: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressStatusRequest {
    pub repair_id: i64,
    pub status: String,
    pub actor_label: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertRepairLaborLineRequest {
    pub repair_id: i64,
    pub line_id: Option<i64>,
    pub line_number: i64,
    pub description: String,
    pub quantity_units: i64,
    pub unit_price_minor: i64,
    pub line_discount_minor: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveRepairLineRequest {
    pub repair_id: i64,
    pub line_id: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertRepairPartRequest {
    pub repair_id: i64,
    pub line_id: Option<i64>,
    pub line_number: i64,
    pub item_id: Option<i64>,
    pub item_name: Option<String>,
    pub requested_quantity: i64,
    pub unit_selling_price_minor: Option<i64>,
    pub line_discount_minor: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsumeRepairPartRequest {
    pub repair_id: i64,
    pub repair_part_id: i64,
    pub quantity: i64,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreRepairPartRequest {
    pub repair_id: i64,
    pub repair_part_id: i64,
    pub original_consume_event_id: i64,
    pub quantity: i64,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairMoneyEventRequest {
    pub repair_id: i64,
    pub idempotency_key: String,
    pub cash_amount_minor: Option<i64>,
    pub card_amount_minor: Option<i64>,
    pub card_reference: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairSettlementQuoteRequest {
    pub repair_id: i64,
    pub final_cash_amount_minor: Option<i64>,
    pub final_card_amount_minor: Option<i64>,
    pub credit_due_minor: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairSettlementQuoteResponse {
    pub final_grand_total_minor: i64,
    pub gross_cash_advance_minor: i64,
    pub gross_card_advance_minor: i64,
    pub cash_advance_refund_minor: i64,
    pub card_advance_refund_minor: i64,
    pub net_cash_advance_minor: i64,
    pub net_card_advance_minor: i64,
    pub net_advance_minor: i64,
    pub final_cash_minor: i64,
    pub final_card_minor: i64,
    pub credit_due_minor: i64,
    pub required_advance_card_refund_minor: i64,
    pub final_card_excess_minor: i64,
    pub change_due_minor: i64,
    pub remaining_minor: i64,
    pub is_reconciled: bool,
    pub can_deliver: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliverRepairRequest {
    pub repair_id: i64,
    pub idempotency_key: String,
    pub final_cash_amount_minor: Option<i64>,
    pub final_card_amount_minor: Option<i64>,
    pub final_card_reference: Option<String>,
    pub credit_due_minor: Option<i64>,
    pub cashier_label: Option<String>,
    pub actor_label: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSnapshot {
    pub brand: String,
    pub model: String,
    pub color: Option<String>,
    pub imei_serial: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairPaymentBreakdown {
    pub gross_cash_advance_minor: i64,
    pub gross_card_advance_minor: i64,
    pub cash_advance_refund_minor: i64,
    pub card_advance_refund_minor: i64,
    pub net_cash_advance_minor: i64,
    pub net_card_advance_minor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairReceiptSnapshotV1 {
    pub version: i64,
    pub document_kind: String,
    pub repair_id: i64,
    pub repair_number: String,
    pub terminal_status: String,
    pub approved_revision_id: i64,
    pub store_snapshot: Option<StoreSnapshot>,
    pub customer_snapshot: Option<CustomerSnapshot>,
    pub device_snapshot: DeviceSnapshot,
    pub reported_fault: String,
    pub technical_outcome: Option<String>,
    pub approved_labor_lines: Vec<RepairLaborLine>,
    pub approved_part_lines: Vec<RepairPartLine>,
    pub totals: RepairQuote,
    pub payment_breakdown: RepairPaymentBreakdown,
    pub cashier_label: Option<String>,
    pub technician_label: Option<String>,
    pub created_at: String,
    pub delivered_at: Option<String>,
    pub finalized_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct StoreSnapshot {
    store_name: String,
    currency_code: String,
    tax_enabled: bool,
    default_tax_rate_basis_points: i64,
    receipt_footer: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct CustomerSnapshot {
    id: i64,
    name: String,
    phone: Option<String>,
    credit_limit_minor: Option<i64>,
    is_active: bool,
}

#[derive(Debug, Clone, FromRow)]
struct ItemSnapshot {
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
struct OperationOutcome {
    repair_id: i64,
    intent_snapshot_json: String,
    result_snapshot_json: String,
}

struct PaymentEventInsert<'a> {
    repair_id: i64,
    operation_id: i64,
    event_type: &'a str,
    stage: &'a str,
    cash: i64,
    card: i64,
    card_reference: Option<&'a str>,
    reason: Option<&'a str>,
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

fn require_key(value: &str) -> AppResult<String> {
    let key = value.trim();
    if key.is_empty() || key.chars().count() > 128 {
        return Err(AppError::validation());
    }
    Ok(key.to_string())
}

fn required_text(value: &str) -> AppResult<String> {
    let normalized = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return Err(AppError::validation());
    }
    Ok(normalized)
}

fn validate_access_state(value: &str) -> AppResult<()> {
    match value {
        "device_supplied_unlocked"
        | "customer_will_unlock"
        | "access_unavailable"
        | "not_required" => Ok(()),
        _ => Err(AppError::validation()),
    }
}

fn contains_secret(value: Option<&str>) -> bool {
    let Some(value) = value else {
        return false;
    };
    let value = value.to_lowercase();
    ["pin", "password", "passcode", "pattern", "recovery code"]
        .iter()
        .any(|needle| value.contains(needle))
}

fn validate_no_access_secrets(values: &[Option<&str>]) -> AppResult<()> {
    if values.iter().copied().any(contains_secret) {
        return Err(AppError::validation());
    }
    Ok(())
}

fn effective_limit(limit: Option<i64>) -> i64 {
    limit.unwrap_or(DEFAULT_PAGE_SIZE).clamp(1, MAX_PAGE_SIZE)
}

fn effective_offset(offset: Option<i64>) -> i64 {
    offset.unwrap_or(0).max(0)
}

fn push_repair_list_filters(
    qb: &mut QueryBuilder<'_, Sqlite>,
    params: &RepairListParams,
    pattern: Option<&str>,
) {
    if let Some(status) = params.status.as_deref() {
        qb.push(" AND r.status = ").push_bind(status.to_string());
    }
    if let Some(statuses) = params
        .statuses
        .as_ref()
        .filter(|statuses| !statuses.is_empty())
    {
        qb.push(" AND r.status IN (");
        let mut separated = qb.separated(", ");
        for status in statuses {
            separated.push_bind(status.to_string());
        }
        separated.push_unseparated(")");
    }
    if let Some(customer_id) = params.customer_id {
        qb.push(" AND r.customer_id = ").push_bind(customer_id);
    }
    if let Some(pattern) = pattern {
        qb.push(" AND (lower(r.repair_number) LIKE ")
            .push_bind(pattern.to_string())
            .push(" ESCAPE '\\' OR lower(r.customer_name_snapshot) LIKE ")
            .push_bind(pattern.to_string())
            .push(" ESCAPE '\\' OR lower(COALESCE(r.customer_phone_snapshot, '')) LIKE ")
            .push_bind(pattern.to_string())
            .push(" ESCAPE '\\' OR lower(r.device_brand) LIKE ")
            .push_bind(pattern.to_string())
            .push(" ESCAPE '\\' OR lower(r.device_model) LIKE ")
            .push_bind(pattern.to_string())
            .push(" ESCAPE '\\' OR lower(COALESCE(r.imei_serial, '')) LIKE ")
            .push_bind(pattern.to_string())
            .push(" ESCAPE '\\')");
    }
    if let Some(date_from) = params.date_from.as_deref() {
        qb.push(" AND substr(r.created_at, 1, 10) >= ")
            .push_bind(date_from.to_string());
    }
    if let Some(date_to) = params.date_to.as_deref() {
        qb.push(" AND substr(r.created_at, 1, 10) <= ")
            .push_bind(date_to.to_string());
    }
}

fn result_json(repair_id: i64) -> String {
    format!(r#"{{"repairId":{repair_id}}}"#)
}

fn operation_result_id(snapshot: &str) -> AppResult<i64> {
    let value: serde_json::Value =
        serde_json::from_str(snapshot).map_err(|_| AppError::internal())?;
    value
        .get("repairId")
        .and_then(serde_json::Value::as_i64)
        .ok_or_else(AppError::internal)
}

fn canonical<T: Serialize>(value: &T) -> AppResult<String> {
    serde_json::to_string(value).map_err(|_| AppError::validation())
}

fn terminal(status: &str) -> bool {
    matches!(
        status,
        "delivered" | "unrepairable" | "cancelled" | "estimate_rejected"
    )
}

fn progress_transition_allowed(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("received", "diagnosing")
            | ("diagnosing", "awaiting_approval")
            | ("awaiting_approval", "diagnosing")
            | ("approved", "in_progress")
            | ("approved", "awaiting_part")
            | ("approved", "awaiting_approval")
            | ("in_progress", "awaiting_part")
            | ("in_progress", "ready")
            | ("in_progress", "awaiting_approval")
            | ("awaiting_part", "in_progress")
            | ("awaiting_part", "awaiting_approval")
            | ("ready", "in_progress")
    )
}

impl Database {
    pub async fn list_repairs(&self, params: &RepairListParams) -> AppResult<RepairPage> {
        let limit = effective_limit(params.limit);
        let offset = effective_offset(params.offset);
        let pattern = params
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| like_pattern(&normalize_name(s)));

        if let Some(status) = params.status.as_deref() {
            if !STATUSES.contains(&status) {
                return Err(AppError::validation());
            }
        }
        if let Some(statuses) = params.statuses.as_ref() {
            if statuses
                .iter()
                .any(|status| !STATUSES.contains(&status.as_str()))
            {
                return Err(AppError::validation());
            }
        }

        let mut qb = QueryBuilder::<Sqlite>::new("SELECT ");
        qb.push(REPAIR_COLUMNS);
        qb.push(" FROM repair_jobs r WHERE 1 = 1");
        push_repair_list_filters(&mut qb, params, pattern.as_deref());
        qb.push(" ORDER BY r.created_at DESC, r.id DESC LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset);
        let items = qb
            .build_query_as::<RepairJobRow>()
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("repair_jobs", e))?;

        let mut count_qb =
            QueryBuilder::<Sqlite>::new("SELECT COUNT(*) FROM repair_jobs r WHERE 1 = 1");
        push_repair_list_filters(&mut count_qb, params, pattern.as_deref());
        let total: i64 = count_qb
            .build_query_scalar()
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("repair_jobs", e))?;

        Ok(Page {
            items,
            total,
            limit,
            offset,
        })
    }

    pub async fn get_repair(&self, id: i64) -> AppResult<RepairDetail> {
        let row = self.fetch_repair_row(self.pool(), id).await?;
        let estimates = sqlx::query_as::<_, RepairEstimateRevision>(
            "SELECT id, repair_id, revision_number, status, repair_discount_minor, \
             labor_subtotal_minor, parts_subtotal_minor, taxable_amount_minor, tax_enabled, \
             tax_rate_basis_points, tax_total_minor, grand_total_minor, created_at, approved_at \
             FROM repair_estimate_revisions WHERE repair_id = ? ORDER BY revision_number",
        )
        .bind(id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("repair_estimate_revisions", e))?;
        let labor = self.fetch_labor_lines(self.pool(), id).await?;
        let parts = self.fetch_part_lines(self.pool(), id).await?;
        let payments = sqlx::query_as::<_, RepairPaymentEvent>(
            "SELECT id, repair_id, operation_id, event_type, stage, cash_amount_minor, \
             card_amount_minor, card_reference, reason, created_at \
             FROM repair_payment_events WHERE repair_id = ? ORDER BY created_at, id",
        )
        .bind(id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("repair_payment_events", e))?;
        let part_events = sqlx::query_as::<_, RepairPartEvent>(
            "SELECT id, repair_id, repair_part_id, operation_id, event_type, quantity, \
             unit_cost_minor, total_cost_minor, original_consume_event_id, created_at \
             FROM repair_part_events WHERE repair_id = ? ORDER BY created_at, id",
        )
        .bind(id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("repair_part_events", e))?;
        let status_history = sqlx::query_as::<_, RepairStatusHistory>(
            "SELECT id, repair_id, previous_status, new_status, reason_note, actor_label, changed_at \
             FROM repair_status_history WHERE repair_id = ? ORDER BY changed_at, id",
        )
        .bind(id)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("repair_status_history", e))?;
        let documents = self.fetch_documents(self.pool(), id).await?;
        let br = self.payment_breakdown(self.pool(), id).await?;
        Ok(RepairDetail {
            row,
            estimates,
            labor,
            parts,
            payments,
            part_events,
            status_history,
            documents,
            gross_cash_advance_minor: br.gross_cash_advance_minor,
            gross_card_advance_minor: br.gross_card_advance_minor,
            cash_advance_refund_minor: br.cash_advance_refund_minor,
            card_advance_refund_minor: br.card_advance_refund_minor,
            net_cash_advance_minor: br.net_cash_advance_minor,
            net_card_advance_minor: br.net_card_advance_minor,
        })
    }

    pub async fn create_repair(&self, request: &CreateRepairRequest) -> AppResult<RepairDetail> {
        let key = require_key(&request.idempotency_key)?;
        let intent = canonical(request)?;
        if let Some(op) = self.find_operation("create_repair", &key).await? {
            if op.intent_snapshot_json == intent {
                return self
                    .get_repair(operation_result_id(&op.result_snapshot_json)?)
                    .await;
            }
            return Err(AppError::conflict());
        }
        validate_access_state(&request.access_state)?;
        validate_no_access_secrets(&[
            Some(&request.reported_fault),
            request.intake_condition.as_deref(),
            request.accessories_received.as_deref(),
            request.internal_notes.as_deref(),
            request.customer_visible_notes.as_deref(),
        ])?;
        let customer = self
            .customer_snapshot(self.pool(), request.customer_id)
            .await?;
        if !customer.is_active {
            return Err(AppError::validation());
        }
        let settings = self.repair_store_snapshot(self.pool()).await?;
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let repair_id: i64 = sqlx::query_scalar(&format!(
            "INSERT INTO repair_jobs \
             (repair_number, customer_id, customer_name_snapshot, customer_phone_snapshot, \
              device_type, device_brand, device_model, device_color, imei_serial, reported_fault, \
              intake_condition, accessories_received, access_state, technician_label_snapshot, \
              cashier_label_snapshot, internal_notes, customer_visible_notes, estimated_completion_date, \
              status, store_name_snapshot, currency_code_snapshot, receipt_footer_snapshot, created_at, updated_at) \
             VALUES ('TMP-' || lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \
              'received', ?, ?, ?, {NOW}, {NOW}) RETURNING id",
        ))
        .bind(customer.id)
        .bind(&customer.name)
        .bind(&customer.phone)
        .bind(required_text(&request.device_type)?)
        .bind(required_text(&request.device_brand)?)
        .bind(required_text(&request.device_model)?)
        .bind(trimmed_optional(request.device_color.as_deref()))
        .bind(trimmed_optional(request.imei_serial.as_deref()))
        .bind(required_text(&request.reported_fault)?)
        .bind(trimmed_optional(request.intake_condition.as_deref()))
        .bind(trimmed_optional(request.accessories_received.as_deref()))
        .bind(&request.access_state)
        .bind(trimmed_optional(request.technician_label.as_deref()))
        .bind(trimmed_optional(request.cashier_label.as_deref()))
        .bind(trimmed_optional(request.internal_notes.as_deref()))
        .bind(trimmed_optional(request.customer_visible_notes.as_deref()))
        .bind(trimmed_optional(request.estimated_completion_date.as_deref()))
        .bind(&settings.store_name)
        .bind(&settings.currency_code)
        .bind(&settings.receipt_footer)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_jobs", e))?;
        let repair_number = format!("REP-{repair_id:08}");
        sqlx::query("UPDATE repair_jobs SET repair_number = ? WHERE id = ?")
            .bind(&repair_number)
            .bind(repair_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("repair_jobs", e))?;
        sqlx::query(&format!(
            "INSERT INTO repair_estimate_revisions \
             (repair_id, revision_number, status, created_at) VALUES (?, 1, 'draft', {NOW})",
        ))
        .bind(repair_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_estimate_revisions", e))?;
        sqlx::query("UPDATE repair_jobs SET current_estimate_revision = 1 WHERE id = ?")
            .bind(repair_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("repair_jobs", e))?;
        self.insert_history(&mut tx, repair_id, None, "received", None, None)
            .await?;
        let result = result_json(repair_id);
        let operation_id = self
            .insert_operation(&mut tx, repair_id, "create_repair", &key, &intent, &result)
            .await?;
        self.insert_document(
            &mut tx,
            repair_id,
            "job_sheet",
            1,
            Some(operation_id),
            &format!(
                r#"{{"documentType":"job_sheet","repairId":{repair_id},"repairNumber":"{repair_number}"}}"#
            ),
        )
        .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(repair_id).await
    }

    pub async fn update_repair_intake(
        &self,
        id: i64,
        request: &UpdateRepairIntakeRequest,
    ) -> AppResult<RepairDetail> {
        validate_access_state(&request.access_state)?;
        validate_no_access_secrets(&[
            Some(&request.reported_fault),
            request.intake_condition.as_deref(),
            request.accessories_received.as_deref(),
            request.internal_notes.as_deref(),
            request.customer_visible_notes.as_deref(),
        ])?;
        let row = self.fetch_repair_row(self.pool(), id).await?;
        if terminal(&row.status)
            || !matches!(
                row.status.as_str(),
                "received" | "diagnosing" | "awaiting_approval"
            )
        {
            return Err(AppError::invalid_state());
        }
        let (customer_id, customer_name, customer_phone) =
            if let Some(customer_id) = request.customer_id {
                let customer = self.customer_snapshot(self.pool(), customer_id).await?;
                if !customer.is_active {
                    return Err(AppError::validation());
                }
                (customer.id, customer.name, customer.phone)
            } else {
                (
                    row.customer_id,
                    row.customer_name_snapshot,
                    row.customer_phone_snapshot,
                )
            };
        sqlx::query(&format!(
            "UPDATE repair_jobs SET customer_id = ?, customer_name_snapshot = ?, customer_phone_snapshot = ?, \
             device_type = ?, device_brand = ?, device_model = ?, device_color = ?, imei_serial = ?, \
             reported_fault = ?, intake_condition = ?, accessories_received = ?, access_state = ?, \
             technician_label_snapshot = ?, cashier_label_snapshot = ?, internal_notes = ?, \
             customer_visible_notes = ?, estimated_completion_date = ?, updated_at = {NOW} \
             WHERE id = ? AND status IN ('received', 'diagnosing', 'awaiting_approval')",
        ))
        .bind(customer_id)
        .bind(customer_name)
        .bind(customer_phone)
        .bind(required_text(&request.device_type)?)
        .bind(required_text(&request.device_brand)?)
        .bind(required_text(&request.device_model)?)
        .bind(trimmed_optional(request.device_color.as_deref()))
        .bind(trimmed_optional(request.imei_serial.as_deref()))
        .bind(required_text(&request.reported_fault)?)
        .bind(trimmed_optional(request.intake_condition.as_deref()))
        .bind(trimmed_optional(request.accessories_received.as_deref()))
        .bind(&request.access_state)
        .bind(trimmed_optional(request.technician_label.as_deref()))
        .bind(trimmed_optional(request.cashier_label.as_deref()))
        .bind(trimmed_optional(request.internal_notes.as_deref()))
        .bind(trimmed_optional(request.customer_visible_notes.as_deref()))
        .bind(trimmed_optional(request.estimated_completion_date.as_deref()))
        .bind(id)
        .execute(self.pool())
        .await
        .map_err(|e| map_write_error("repair_jobs", e))?;
        self.get_repair(id).await
    }

    pub async fn update_repair_diagnosis(
        &self,
        id: i64,
        request: &UpdateRepairDiagnosisRequest,
    ) -> AppResult<RepairDetail> {
        let row = self.fetch_repair_row(self.pool(), id).await?;
        if terminal(&row.status) {
            return Err(AppError::invalid_state());
        }
        sqlx::query(&format!(
            "UPDATE repair_jobs SET diagnosis = ?, internal_notes = ?, customer_visible_notes = ?, updated_at = {NOW} \
             WHERE id = ? AND status NOT IN ('delivered', 'unrepairable', 'cancelled', 'estimate_rejected')",
        ))
        .bind(trimmed_optional(request.diagnosis.as_deref()))
        .bind(trimmed_optional(request.internal_notes.as_deref()))
        .bind(trimmed_optional(request.customer_visible_notes.as_deref()))
        .bind(id)
        .execute(self.pool())
        .await
        .map_err(|e| map_write_error("repair_jobs", e))?;
        self.get_repair(id).await
    }

    pub async fn quote_repair_estimate(
        &self,
        request: &QuoteRepairEstimateRequest,
    ) -> AppResult<RepairQuote> {
        let row = self
            .fetch_repair_row(self.pool(), request.repair_id)
            .await?;
        let revision = row
            .current_estimate_revision
            .ok_or_else(AppError::invalid_state)?;
        let discount = request.repair_discount_minor.unwrap_or(0);
        let settings = self.repair_store_snapshot(self.pool()).await?;
        self.compute_quote(
            self.pool(),
            request.repair_id,
            revision,
            discount,
            settings.tax_enabled,
            settings.default_tax_rate_basis_points,
        )
        .await
    }

    pub async fn approve_repair_estimate(
        &self,
        request: &OperationRequest,
    ) -> AppResult<RepairDetail> {
        let note = request.note.clone();
        let actor = request.actor_label.clone();
        self.operation_once("approve_estimate", request, |db, tx, repair_id| {
            Box::pin(async move {
                let row = db.fetch_repair_row(&mut **tx, repair_id).await?;
                if row.status != "awaiting_approval" {
                    return Err(AppError::invalid_state());
                }
                let revision = row.current_estimate_revision.ok_or_else(AppError::invalid_state)?;
                let settings = db.repair_store_snapshot(&mut **tx).await?;
                let discount = db.revision_discount(&mut **tx, repair_id, revision).await?;
                let quote = db
                    .compute_quote(
                        &mut **tx,
                        repair_id,
                        revision,
                        discount,
                        settings.tax_enabled,
                        settings.default_tax_rate_basis_points,
                    )
                    .await?;
                sqlx::query(&format!(
                    "UPDATE repair_estimate_revisions SET status = 'approved', repair_discount_minor = ?, \
                     labor_subtotal_minor = ?, parts_subtotal_minor = ?, taxable_amount_minor = ?, \
                     tax_enabled = ?, tax_rate_basis_points = ?, tax_total_minor = ?, grand_total_minor = ?, \
                     approved_at = {NOW} WHERE repair_id = ? AND revision_number = ? AND status = 'draft'",
                ))
                .bind(quote.repair_discount_minor)
                .bind(quote.labor_subtotal_minor)
                .bind(quote.parts_subtotal_minor)
                .bind(quote.taxable_amount_minor)
                .bind(i64::from(quote.tax_enabled))
                .bind(quote.tax_rate_basis_points)
                .bind(quote.tax_total_minor)
                .bind(quote.grand_total_minor)
                .bind(repair_id)
                .bind(revision)
                .execute(&mut **tx)
                .await
                .map_err(|e| map_write_error("repair_estimate_revisions", e))?;
                sqlx::query(&format!(
                    "UPDATE repair_labor_lines SET locked = 1, updated_at = {NOW} WHERE repair_id = ? AND estimate_revision = ?",
                ))
                .bind(repair_id)
                .bind(revision)
                .execute(&mut **tx)
                .await
                .map_err(|e| map_write_error("repair_labor_lines", e))?;
                sqlx::query(&format!(
                    "UPDATE repair_parts SET locked = 1, updated_at = {NOW} WHERE repair_id = ? AND estimate_revision = ?",
                ))
                .bind(repair_id)
                .bind(revision)
                .execute(&mut **tx)
                .await
                .map_err(|e| map_write_error("repair_parts", e))?;
                db.transition(
                    tx,
                    repair_id,
                    &["awaiting_approval"],
                    "approved",
                    note.as_deref(),
                    actor.as_deref(),
                )
                .await?;
                sqlx::query(&format!(
                    "UPDATE repair_jobs SET approved_estimate_revision = ?, approved_at = {NOW}, updated_at = {NOW} WHERE id = ?",
                ))
                .bind(revision)
                .bind(repair_id)
                .execute(&mut **tx)
                .await
                .map_err(|e| map_write_error("repair_jobs", e))?;
                db.insert_document(
                    tx,
                    repair_id,
                    "estimate",
                    revision,
                    None,
                    &serde_json::to_string(&quote).map_err(|_| AppError::internal())?,
                )
                .await?;
                Ok(())
            })
        })
        .await
    }

    pub async fn reject_repair_estimate(
        &self,
        request: &OperationRequest,
    ) -> AppResult<RepairDetail> {
        let note = request.note.clone();
        let actor = request.actor_label.clone();
        self.operation_once("reject_estimate", request, |db, tx, repair_id| {
            Box::pin(async move {
                let row = db.fetch_repair_row(&mut **tx, repair_id).await?;
                if row.status != "awaiting_approval" {
                    return Err(AppError::invalid_state());
                }
                let revision = row
                    .current_estimate_revision
                    .ok_or_else(AppError::invalid_state)?;
                let revision_affected = sqlx::query(
                    "UPDATE repair_estimate_revisions SET status = 'rejected' \
                     WHERE repair_id = ? AND revision_number = ? AND status = 'draft'",
                )
                .bind(repair_id)
                .bind(revision)
                .execute(&mut **tx)
                .await
                .map_err(|e| map_write_error("repair_estimate_revisions", e))?
                .rows_affected();
                if revision_affected != 1 {
                    return Err(AppError::conflict());
                }
                let repair_affected = sqlx::query(&format!(
                    "UPDATE repair_jobs SET status = 'estimate_rejected', estimate_rejected_at = {NOW}, updated_at = {NOW} \
                     WHERE id = ? AND status = 'awaiting_approval'",
                ))
                .bind(repair_id)
                .execute(&mut **tx)
                .await
                .map_err(|e| map_write_error("repair_jobs", e))?;
                if repair_affected.rows_affected() != 1 {
                    return Err(AppError::conflict());
                }
                db.insert_history(
                    tx,
                    repair_id,
                    Some("awaiting_approval"),
                    "estimate_rejected",
                    note.as_deref(),
                    actor.as_deref(),
                )
                .await?;
                db.insert_document(
                    tx,
                    repair_id,
                    "estimate",
                    revision,
                    None,
                    &format!(r#"{{"documentType":"estimate_rejection","revision":{revision}}}"#),
                )
                .await?;
                Ok(())
            })
        })
        .await
    }

    pub async fn change_repair_progress_status(
        &self,
        request: &ProgressStatusRequest,
    ) -> AppResult<RepairDetail> {
        if matches!(
            request.status.as_str(),
            "approved" | "delivered" | "unrepairable" | "cancelled" | "estimate_rejected"
        ) {
            return Err(AppError::invalid_state());
        }
        let row = self
            .fetch_repair_row(self.pool(), request.repair_id)
            .await?;
        if !progress_transition_allowed(&row.status, &request.status) {
            return Err(AppError::invalid_state());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let ready_expr = if request.status == "ready" {
            format!(", ready_at = {NOW}")
        } else if row.status == "ready" && request.status == "in_progress" {
            ", ready_at = NULL".to_string()
        } else {
            String::new()
        };
        let sql = format!(
            "UPDATE repair_jobs SET status = ?, updated_at = {NOW}{ready_expr} WHERE id = ? AND status = ?"
        );
        let affected = sqlx::query(&sql)
            .bind(&request.status)
            .bind(request.repair_id)
            .bind(&row.status)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("repair_jobs", e))?
            .rows_affected();
        if affected != 1 {
            return Err(AppError::conflict());
        }
        self.insert_history(
            &mut tx,
            request.repair_id,
            Some(&row.status),
            &request.status,
            request.note.as_deref(),
            request.actor_label.as_deref(),
        )
        .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(request.repair_id).await
    }

    pub async fn upsert_repair_labor_line(
        &self,
        request: &UpsertRepairLaborLineRequest,
    ) -> AppResult<RepairDetail> {
        let revision = self.ensure_editable_revision(request.repair_id).await?;
        let quantity = request.quantity_units;
        let unit = request.unit_price_minor;
        let discount = request.line_discount_minor.unwrap_or(0);
        if request.line_number <= 0 || quantity <= 0 || unit < 0 || discount < 0 {
            return Err(AppError::validation());
        }
        let subtotal = checked_mul(quantity, unit)?;
        if discount > subtotal {
            return Err(AppError::validation());
        }
        let taxable = checked_sub(subtotal, discount)?;
        let total = taxable;
        if let Some(id) = request.line_id {
            sqlx::query(&format!(
                "UPDATE repair_labor_lines SET line_number = ?, description = ?, quantity_units = ?, \
                 unit_price_minor = ?, line_discount_minor = ?, line_subtotal_minor = ?, line_taxable_minor = ?, \
                 line_tax_minor = 0, line_total_minor = ?, updated_at = {NOW} \
                 WHERE id = ? AND repair_id = ? AND estimate_revision = ? AND locked = 0",
            ))
            .bind(request.line_number)
            .bind(required_text(&request.description)?)
            .bind(quantity)
            .bind(unit)
            .bind(discount)
            .bind(subtotal)
            .bind(taxable)
            .bind(total)
            .bind(id)
            .bind(request.repair_id)
            .bind(revision)
            .execute(self.pool())
            .await
            .map_err(|e| map_write_error("repair_labor_lines", e))?;
        } else {
            sqlx::query(&format!(
                "INSERT INTO repair_labor_lines \
                 (repair_id, estimate_revision, line_number, description, quantity_units, unit_price_minor, \
                  line_discount_minor, line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, {NOW}, {NOW})",
            ))
            .bind(request.repair_id)
            .bind(revision)
            .bind(request.line_number)
            .bind(required_text(&request.description)?)
            .bind(quantity)
            .bind(unit)
            .bind(discount)
            .bind(subtotal)
            .bind(taxable)
            .bind(total)
            .execute(self.pool())
            .await
            .map_err(|e| map_write_error("repair_labor_lines", e))?;
        }
        self.refresh_revision_totals(request.repair_id, revision)
            .await?;
        self.get_repair(request.repair_id).await
    }

    pub async fn remove_repair_labor_line(
        &self,
        request: &RemoveRepairLineRequest,
    ) -> AppResult<RepairDetail> {
        let revision = self.ensure_editable_revision(request.repair_id).await?;
        let affected = sqlx::query(
            "DELETE FROM repair_labor_lines WHERE id = ? AND repair_id = ? AND estimate_revision = ? AND locked = 0",
        )
        .bind(request.line_id)
        .bind(request.repair_id)
        .bind(revision)
        .execute(self.pool())
        .await
        .map_err(|e| map_write_error("repair_labor_lines", e))?
        .rows_affected();
        if affected != 1 {
            return Err(AppError::invalid_state());
        }
        self.refresh_revision_totals(request.repair_id, revision)
            .await?;
        self.get_repair(request.repair_id).await
    }

    pub async fn upsert_repair_part(
        &self,
        request: &UpsertRepairPartRequest,
    ) -> AppResult<RepairDetail> {
        let revision = self.ensure_editable_revision(request.repair_id).await?;
        if request.line_number <= 0 || request.requested_quantity <= 0 {
            return Err(AppError::validation());
        }
        let item = if let Some(item_id) = request.item_id {
            let item = self.item_snapshot(self.pool(), item_id).await?;
            if !item.is_active {
                return Err(AppError::validation());
            }
            Some(item)
        } else {
            None
        };
        let name = if let Some(item) = &item {
            item.name.clone()
        } else {
            required_text(
                request
                    .item_name
                    .as_deref()
                    .ok_or_else(AppError::validation)?,
            )?
        };
        let sku = item.as_ref().map(|i| i.sku.clone());
        let barcode = item.as_ref().and_then(|i| i.barcode.clone());
        let track_stock = item.as_ref().map(|i| i.track_stock).unwrap_or(false);
        let is_service = item.as_ref().map(|i| i.is_service).unwrap_or(true);
        let unit = request
            .unit_selling_price_minor
            .unwrap_or_else(|| item.as_ref().map(|i| i.sale_price_minor).unwrap_or(0));
        let discount = request.line_discount_minor.unwrap_or(0);
        if unit < 0 || discount < 0 {
            return Err(AppError::validation());
        }
        let subtotal = checked_mul(request.requested_quantity, unit)?;
        if discount > subtotal {
            return Err(AppError::validation());
        }
        let taxable = checked_sub(subtotal, discount)?;
        if let Some(id) = request.line_id {
            sqlx::query(&format!(
                "UPDATE repair_parts SET line_number = ?, item_id = ?, item_name_snapshot = ?, item_sku_snapshot = ?, \
                 barcode_snapshot = ?, track_stock_snapshot = ?, is_service_snapshot = ?, requested_quantity = ?, \
                 unit_selling_price_minor = ?, line_discount_minor = ?, line_subtotal_minor = ?, line_taxable_minor = ?, \
                 line_tax_minor = 0, line_total_minor = ?, updated_at = {NOW} \
                 WHERE id = ? AND repair_id = ? AND estimate_revision = ? AND locked = 0 AND consumed_quantity = 0",
            ))
            .bind(request.line_number)
            .bind(request.item_id)
            .bind(&name)
            .bind(&sku)
            .bind(&barcode)
            .bind(i64::from(track_stock))
            .bind(i64::from(is_service))
            .bind(request.requested_quantity)
            .bind(unit)
            .bind(discount)
            .bind(subtotal)
            .bind(taxable)
            .bind(taxable)
            .bind(id)
            .bind(request.repair_id)
            .bind(revision)
            .execute(self.pool())
            .await
            .map_err(|e| map_write_error("repair_parts", e))?;
        } else {
            sqlx::query(&format!(
                "INSERT INTO repair_parts \
                 (repair_id, estimate_revision, item_id, line_number, item_name_snapshot, item_sku_snapshot, \
                  barcode_snapshot, track_stock_snapshot, is_service_snapshot, requested_quantity, unit_selling_price_minor, \
                  line_discount_minor, line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, {NOW}, {NOW})",
            ))
            .bind(request.repair_id)
            .bind(revision)
            .bind(request.item_id)
            .bind(request.line_number)
            .bind(&name)
            .bind(&sku)
            .bind(&barcode)
            .bind(i64::from(track_stock))
            .bind(i64::from(is_service))
            .bind(request.requested_quantity)
            .bind(unit)
            .bind(discount)
            .bind(subtotal)
            .bind(taxable)
            .bind(taxable)
            .execute(self.pool())
            .await
            .map_err(|e| map_write_error("repair_parts", e))?;
        }
        self.refresh_revision_totals(request.repair_id, revision)
            .await?;
        self.get_repair(request.repair_id).await
    }

    pub async fn remove_unconsumed_repair_part(
        &self,
        request: &RemoveRepairLineRequest,
    ) -> AppResult<RepairDetail> {
        let revision = self.ensure_editable_revision(request.repair_id).await?;
        let affected = sqlx::query(
            "DELETE FROM repair_parts WHERE id = ? AND repair_id = ? AND estimate_revision = ? AND locked = 0 AND consumed_quantity = 0",
        )
        .bind(request.line_id)
        .bind(request.repair_id)
        .bind(revision)
        .execute(self.pool())
        .await
        .map_err(|e| map_write_error("repair_parts", e))?
        .rows_affected();
        if affected != 1 {
            return Err(AppError::invalid_state());
        }
        self.refresh_revision_totals(request.repair_id, revision)
            .await?;
        self.get_repair(request.repair_id).await
    }

    pub async fn consume_repair_part(
        &self,
        request: &ConsumeRepairPartRequest,
    ) -> AppResult<RepairDetail> {
        let key = require_key(&request.idempotency_key)?;
        let intent = canonical(request)?;
        if let Some(op) = self.find_operation("consume_part", &key).await? {
            if op.intent_snapshot_json == intent {
                return self.get_repair(op.repair_id).await;
            }
            return Err(AppError::conflict());
        }
        if request.quantity <= 0 {
            return Err(AppError::validation());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let row = self.fetch_repair_row(&mut *tx, request.repair_id).await?;
        if !matches!(
            row.status.as_str(),
            "approved" | "in_progress" | "awaiting_part"
        ) {
            return Err(AppError::invalid_state());
        }
        let part = self
            .fetch_part_line(&mut *tx, request.repair_part_id)
            .await?;
        if part.repair_id != request.repair_id
            || part.consumed_quantity + request.quantity > part.requested_quantity
        {
            return Err(AppError::invalid_state());
        }
        let op_id = self
            .insert_operation(
                &mut tx,
                request.repair_id,
                "consume_part",
                &key,
                &intent,
                &result_json(request.repair_id),
            )
            .await?;
        let unit_cost = if part.track_stock_snapshot && !part.is_service_snapshot {
            let item_id = part.item_id.ok_or_else(AppError::validation)?;
            let item = self.item_snapshot(&mut *tx, item_id).await?;
            item.average_cost_minor
        } else {
            0
        };
        let total_cost = checked_mul(request.quantity, unit_cost)?;
        let event_id: i64 = sqlx::query_scalar(&format!(
            "INSERT INTO repair_part_events \
             (repair_id, repair_part_id, operation_id, event_type, quantity, unit_cost_minor, total_cost_minor, created_at) \
             VALUES (?, ?, ?, 'consume', ?, ?, ?, {NOW}) RETURNING id",
        ))
        .bind(request.repair_id)
        .bind(request.repair_part_id)
        .bind(op_id)
        .bind(request.quantity)
        .bind(unit_cost)
        .bind(total_cost)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_part_events", e))?;
        if part.track_stock_snapshot && !part.is_service_snapshot {
            let item_id = part.item_id.ok_or_else(AppError::validation)?;
            let affected = sqlx::query(&format!(
                "UPDATE items SET on_hand_quantity = on_hand_quantity - ?, updated_at = {NOW} \
                 WHERE id = ? AND on_hand_quantity >= ?",
            ))
            .bind(request.quantity)
            .bind(item_id)
            .bind(request.quantity)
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
                 VALUES (?, ?, 'repair_use', 'repair_part_event', ?, ?, {NOW})",
            ))
            .bind(item_id)
            .bind(-request.quantity)
            .bind(event_id)
            .bind(unit_cost)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("stock_movements", e))?;
        }
        sqlx::query(&format!(
            "UPDATE repair_parts SET consumed_quantity = consumed_quantity + ?, updated_at = {NOW} \
             WHERE id = ? AND consumed_quantity + ? <= requested_quantity",
        ))
        .bind(request.quantity)
        .bind(request.repair_part_id)
        .bind(request.quantity)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_parts", e))?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(request.repair_id).await
    }

    pub async fn restore_repair_part(
        &self,
        request: &RestoreRepairPartRequest,
    ) -> AppResult<RepairDetail> {
        let key = require_key(&request.idempotency_key)?;
        let intent = canonical(request)?;
        if let Some(op) = self.find_operation("restore_part", &key).await? {
            if op.intent_snapshot_json == intent {
                return self.get_repair(op.repair_id).await;
            }
            return Err(AppError::conflict());
        }
        if request.quantity <= 0 {
            return Err(AppError::validation());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let row = self.fetch_repair_row(&mut *tx, request.repair_id).await?;
        if terminal(&row.status) {
            return Err(AppError::invalid_state());
        }
        let part = self
            .fetch_part_line(&mut *tx, request.repair_part_id)
            .await?;
        let original: RepairPartEvent = sqlx::query_as(
            "SELECT id, repair_id, repair_part_id, operation_id, event_type, quantity, unit_cost_minor, \
             total_cost_minor, original_consume_event_id, created_at FROM repair_part_events WHERE id = ?",
        )
        .bind(request.original_consume_event_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_read_error("repair_part_events", e))?
        .ok_or_else(AppError::not_found)?;
        if original.event_type != "consume"
            || original.repair_part_id != request.repair_part_id
            || original.repair_id != request.repair_id
        {
            return Err(AppError::validation());
        }
        let restored_against: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity), 0) FROM repair_part_events WHERE original_consume_event_id = ?",
        )
        .bind(original.id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_read_error("repair_part_events", e))?;
        if checked_add(restored_against, request.quantity)? > original.quantity {
            return Err(AppError::invalid_state());
        }
        let op_id = self
            .insert_operation(
                &mut tx,
                request.repair_id,
                "restore_part",
                &key,
                &intent,
                &result_json(request.repair_id),
            )
            .await?;
        let total_cost = checked_mul(request.quantity, original.unit_cost_minor)?;
        let event_id: i64 = sqlx::query_scalar(&format!(
            "INSERT INTO repair_part_events \
             (repair_id, repair_part_id, operation_id, event_type, quantity, unit_cost_minor, total_cost_minor, original_consume_event_id, created_at) \
             VALUES (?, ?, ?, 'restore', ?, ?, ?, ?, {NOW}) RETURNING id",
        ))
        .bind(request.repair_id)
        .bind(request.repair_part_id)
        .bind(op_id)
        .bind(request.quantity)
        .bind(original.unit_cost_minor)
        .bind(total_cost)
        .bind(original.id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_part_events", e))?;
        if part.track_stock_snapshot && !part.is_service_snapshot {
            let item_id = part.item_id.ok_or_else(AppError::validation)?;
            sqlx::query(&format!(
                "UPDATE items SET on_hand_quantity = on_hand_quantity + ?, updated_at = {NOW} WHERE id = ?",
            ))
            .bind(request.quantity)
            .bind(item_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("items", e))?;
            sqlx::query(&format!(
                "INSERT INTO stock_movements \
                 (item_id, quantity_delta, movement_type, source_type, source_id, unit_cost_minor, created_at) \
                 VALUES (?, ?, 'repair_reversal', 'repair_part_event', ?, ?, {NOW})",
            ))
            .bind(item_id)
            .bind(request.quantity)
            .bind(event_id)
            .bind(original.unit_cost_minor)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("stock_movements", e))?;
        }
        sqlx::query(&format!(
            "UPDATE repair_parts SET restored_quantity = restored_quantity + ?, updated_at = {NOW} \
             WHERE id = ? AND restored_quantity + ? <= consumed_quantity",
        ))
        .bind(request.quantity)
        .bind(request.repair_part_id)
        .bind(request.quantity)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_parts", e))?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(request.repair_id).await
    }

    pub async fn record_repair_advance_payment(
        &self,
        request: &RepairMoneyEventRequest,
    ) -> AppResult<RepairDetail> {
        self.payment_operation("advance_payment", "advance_payment", "advance", request)
            .await
    }

    pub async fn refund_repair_advance(
        &self,
        request: &RepairMoneyEventRequest,
    ) -> AppResult<RepairDetail> {
        let cash = request.cash_amount_minor.unwrap_or(0);
        let card = request.card_amount_minor.unwrap_or(0);
        let (net_cash, net_card) = self.net_advances(self.pool(), request.repair_id).await?;
        if cash > net_cash || card > net_card {
            return Err(AppError::payment_mismatch());
        }
        self.payment_operation("advance_refund", "advance_refund", "advance", request)
            .await
    }

    fn calculate_repair_settlement(
        grand_total_minor: i64,
        payment_breakdown: &RepairPaymentBreakdown,
        final_cash_minor: i64,
        final_card_minor: i64,
        credit_due_minor: i64,
    ) -> AppResult<RepairSettlementQuoteResponse> {
        let net_advance_minor = checked_add(
            payment_breakdown.net_cash_advance_minor,
            payment_breakdown.net_card_advance_minor,
        )?;

        let total_card = checked_add(payment_breakdown.net_card_advance_minor, final_card_minor)?;
        let mut required_advance_card_refund_minor = 0;
        let mut final_card_excess_minor = 0;

        let card_applied = if total_card > grand_total_minor {
            let excess = checked_sub(total_card, grand_total_minor)?;
            if payment_breakdown.net_card_advance_minor > grand_total_minor {
                required_advance_card_refund_minor =
                    checked_sub(payment_breakdown.net_card_advance_minor, grand_total_minor)?;
                final_card_excess_minor = final_card_minor;
            } else {
                final_card_excess_minor = excess;
            }
            grand_total_minor
        } else {
            total_card
        };

        let remaining_after_card = checked_sub(grand_total_minor, card_applied)?;

        let total_cash = checked_add(payment_breakdown.net_cash_advance_minor, final_cash_minor)?;

        let mut change_due_minor = 0;
        let cash_applied = if total_cash > remaining_after_card {
            change_due_minor = checked_sub(total_cash, remaining_after_card)?;
            remaining_after_card
        } else {
            total_cash
        };

        let remaining_after_cash = checked_sub(remaining_after_card, cash_applied)?;
        let mut remaining_minor = remaining_after_cash;
        let mut is_reconciled = false;

        if credit_due_minor > 0 {
            if credit_due_minor != remaining_after_cash || change_due_minor > 0 {
                is_reconciled = false;
            } else {
                is_reconciled = true;
                remaining_minor = 0;
            }
        } else if remaining_after_cash == 0 {
            is_reconciled = true;
        }

        let mut can_deliver = is_reconciled;
        if required_advance_card_refund_minor > 0 || final_card_excess_minor > 0 {
            can_deliver = false;
            is_reconciled = false;
        }

        Ok(RepairSettlementQuoteResponse {
            final_grand_total_minor: grand_total_minor,
            gross_cash_advance_minor: payment_breakdown.gross_cash_advance_minor,
            gross_card_advance_minor: payment_breakdown.gross_card_advance_minor,
            cash_advance_refund_minor: payment_breakdown.cash_advance_refund_minor,
            card_advance_refund_minor: payment_breakdown.card_advance_refund_minor,
            net_cash_advance_minor: payment_breakdown.net_cash_advance_minor,
            net_card_advance_minor: payment_breakdown.net_card_advance_minor,
            net_advance_minor,
            final_cash_minor,
            final_card_minor,
            credit_due_minor,
            required_advance_card_refund_minor,
            final_card_excess_minor,
            change_due_minor,
            remaining_minor,
            is_reconciled,
            can_deliver,
        })
    }

    pub async fn quote_repair_settlement(
        &self,
        request: &RepairSettlementQuoteRequest,
    ) -> AppResult<RepairSettlementQuoteResponse> {
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;

        let _row = self.fetch_repair_row(&mut *tx, request.repair_id).await?;

        let final_totals = self.final_totals(&mut tx, request.repair_id, false).await?;
        let br = self.payment_breakdown(&mut *tx, request.repair_id).await?;

        let cash = request.final_cash_amount_minor.unwrap_or(0);
        let card = request.final_card_amount_minor.unwrap_or(0);
        let credit = request.credit_due_minor.unwrap_or(0);

        Self::calculate_repair_settlement(final_totals.grand_total_minor, &br, cash, card, credit)
    }

    pub async fn deliver_repair(&self, request: &DeliverRepairRequest) -> AppResult<RepairDetail> {
        let key = require_key(&request.idempotency_key)?;
        let intent = canonical(request)?;
        if let Some(op) = self.find_operation("deliver", &key).await? {
            if op.intent_snapshot_json == intent {
                return self.get_repair(op.repair_id).await;
            }
            return Err(AppError::conflict());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let row = self.fetch_repair_row(&mut *tx, request.repair_id).await?;
        if row.status != "ready" {
            return Err(AppError::invalid_state());
        }
        let final_totals = self.final_totals(&mut tx, request.repair_id, false).await?;
        let cash = request.final_cash_amount_minor.unwrap_or(0);
        let card = request.final_card_amount_minor.unwrap_or(0);
        let credit = request.credit_due_minor.unwrap_or(0);
        self.validate_money_inputs(cash, card, request.final_card_reference.as_deref(), true)?;
        let br = self.payment_breakdown(&mut *tx, request.repair_id).await?;
        let quote = Self::calculate_repair_settlement(
            final_totals.grand_total_minor,
            &br,
            cash,
            card,
            credit,
        )?;
        if !quote.can_deliver {
            return Err(AppError::payment_mismatch());
        }
        let cash_card_paid = checked_add(
            checked_add(br.net_cash_advance_minor, br.net_card_advance_minor)?,
            checked_add(cash, card)?,
        )?;
        let change = quote.change_due_minor;
        let op_id = self
            .insert_operation(
                &mut tx,
                request.repair_id,
                "deliver",
                &key,
                &intent,
                &result_json(request.repair_id),
            )
            .await?;
        if cash > 0 || card > 0 {
            self.insert_payment_event(
                &mut tx,
                PaymentEventInsert {
                    repair_id: request.repair_id,
                    operation_id: op_id,
                    event_type: "final_payment",
                    stage: "final",
                    cash,
                    card,
                    card_reference: request.final_card_reference.as_deref(),
                    reason: request.note.as_deref(),
                },
            )
            .await?;
        }
        if credit > 0 {
            self.insert_repair_credit(&mut tx, request.repair_id, credit)
                .await?;
        }
        sqlx::query(&format!(
            "UPDATE repair_jobs SET status = 'delivered', cashier_label_snapshot = COALESCE(?, cashier_label_snapshot), \
             final_labor_subtotal_minor = ?, final_parts_subtotal_minor = ?, final_discount_minor = ?, \
             final_taxable_amount_minor = ?, final_tax_enabled = ?, final_tax_rate_basis_points = ?, \
             final_tax_total_minor = ?, final_grand_total_minor = ?, final_cash_card_paid_minor = ?, \
             final_credit_due_minor = ?, final_change_due_minor = ?, delivered_at = {NOW}, updated_at = {NOW} \
             WHERE id = ? AND status = 'ready'",
        ))
        .bind(trimmed_optional(request.cashier_label.as_deref()))
        .bind(final_totals.labor_subtotal_minor)
        .bind(final_totals.parts_subtotal_minor)
        .bind(final_totals.repair_discount_minor)
        .bind(final_totals.taxable_amount_minor)
        .bind(i64::from(final_totals.tax_enabled))
        .bind(final_totals.tax_rate_basis_points)
        .bind(final_totals.tax_total_minor)
        .bind(final_totals.grand_total_minor)
        .bind(cash_card_paid)
        .bind(credit)
        .bind(change)
        .bind(request.repair_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_jobs", e))?;
        self.insert_history(
            &mut tx,
            request.repair_id,
            Some("ready"),
            "delivered",
            request.note.as_deref(),
            request.actor_label.as_deref(),
        )
        .await?;
        let final_br = self.payment_breakdown(&mut *tx, request.repair_id).await?;
        let snapshot_json = self
            .build_receipt_snapshot(
                &mut tx,
                request.repair_id,
                &row,
                &final_totals,
                &final_br,
                "delivered",
                request.cashier_label.clone(),
            )
            .await?;
        self.insert_document(
            &mut tx,
            request.repair_id,
            "final_receipt",
            1,
            Some(op_id),
            &snapshot_json,
        )
        .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(request.repair_id).await
    }

    pub async fn cancel_repair(&self, request: &OperationRequest) -> AppResult<RepairDetail> {
        let note = request.note.clone();
        let actor = request.actor_label.clone();
        self.operation_once("cancel", request, |db, tx, repair_id| {
            Box::pin(async move {
                let row = db.fetch_repair_row(&mut **tx, repair_id).await?;
                if !matches!(
                    row.status.as_str(),
                    "received"
                        | "diagnosing"
                        | "awaiting_approval"
                        | "approved"
                        | "in_progress"
                        | "awaiting_part"
                ) {
                    return Err(AppError::invalid_state());
                }
                let (cash, card) = db.net_advances(&mut **tx, repair_id).await?;
                if cash != 0
                    || card != 0
                    || db.has_unrestored_consumption(&mut **tx, repair_id).await?
                {
                    return Err(AppError::invalid_state());
                }
                let affected = sqlx::query(&format!(
                    "UPDATE repair_jobs SET status = 'cancelled', cancelled_at = {NOW}, updated_at = {NOW} \
                     WHERE id = ? AND status IN ('received', 'diagnosing', 'awaiting_approval', 'approved', 'in_progress', 'awaiting_part')",
                ))
                .bind(repair_id)
                .execute(&mut **tx)
                .await
                .map_err(|e| map_write_error("repair_jobs", e))?
                .rows_affected();
                if affected != 1 {
                    return Err(AppError::conflict());
                }
                db.insert_history(
                    tx,
                    repair_id,
                    Some(&row.status),
                    "cancelled",
                    note.as_deref(),
                    actor.as_deref(),
                )
                .await?;
                db.insert_document(
                    tx,
                    repair_id,
                    "cancellation",
                    1,
                    None,
                    r#"{"documentType":"cancellation"}"#,
                )
                .await?;
                Ok(())
            })
        })
        .await
    }

    pub async fn mark_repair_unrepairable(
        &self,
        request: &DeliverRepairRequest,
    ) -> AppResult<RepairDetail> {
        let key = require_key(&request.idempotency_key)?;
        let intent = canonical(request)?;
        if let Some(op) = self.find_operation("mark_unrepairable", &key).await? {
            if op.intent_snapshot_json == intent {
                return self.get_repair(op.repair_id).await;
            }
            return Err(AppError::conflict());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let row = self.fetch_repair_row(&mut *tx, request.repair_id).await?;
        if !matches!(
            row.status.as_str(),
            "diagnosing" | "awaiting_approval" | "approved" | "in_progress" | "awaiting_part"
        ) {
            return Err(AppError::invalid_state());
        }
        if self
            .has_unrestored_consumption(&mut *tx, request.repair_id)
            .await?
        {
            return Err(AppError::invalid_state());
        }
        let final_totals = self.final_totals(&mut tx, request.repair_id, true).await?;
        let cash = request.final_cash_amount_minor.unwrap_or(0);
        let card = request.final_card_amount_minor.unwrap_or(0);
        let credit = request.credit_due_minor.unwrap_or(0);
        self.validate_money_inputs(cash, card, request.final_card_reference.as_deref(), true)?;
        let br = self.payment_breakdown(&mut *tx, request.repair_id).await?;
        let cash_card_paid = checked_add(
            checked_add(br.net_cash_advance_minor, br.net_card_advance_minor)?,
            checked_add(cash, card)?,
        )?;
        let change = if credit > 0 {
            if checked_add(cash_card_paid, credit)? != final_totals.grand_total_minor {
                return Err(AppError::payment_mismatch());
            }
            0
        } else if cash_card_paid >= final_totals.grand_total_minor {
            checked_sub(cash_card_paid, final_totals.grand_total_minor)?
        } else {
            return Err(AppError::payment_mismatch());
        };
        let op_id = self
            .insert_operation(
                &mut tx,
                request.repair_id,
                "mark_unrepairable",
                &key,
                &intent,
                &result_json(request.repair_id),
            )
            .await?;
        if cash > 0 || card > 0 {
            self.insert_payment_event(
                &mut tx,
                PaymentEventInsert {
                    repair_id: request.repair_id,
                    operation_id: op_id,
                    event_type: "final_payment",
                    stage: "final",
                    cash,
                    card,
                    card_reference: request.final_card_reference.as_deref(),
                    reason: request.note.as_deref(),
                },
            )
            .await?;
        }
        if credit > 0 {
            self.insert_repair_credit(&mut tx, request.repair_id, credit)
                .await?;
        }
        sqlx::query(&format!(
            "UPDATE repair_jobs SET status = 'unrepairable', final_labor_subtotal_minor = ?, final_parts_subtotal_minor = ?, \
             final_discount_minor = ?, final_taxable_amount_minor = ?, final_tax_enabled = ?, final_tax_rate_basis_points = ?, \
             final_tax_total_minor = ?, final_grand_total_minor = ?, final_cash_card_paid_minor = ?, \
             final_credit_due_minor = ?, final_change_due_minor = ?, unrepairable_at = {NOW}, updated_at = {NOW} \
             WHERE id = ?",
        ))
        .bind(final_totals.labor_subtotal_minor)
        .bind(final_totals.parts_subtotal_minor)
        .bind(final_totals.repair_discount_minor)
        .bind(final_totals.taxable_amount_minor)
        .bind(i64::from(final_totals.tax_enabled))
        .bind(final_totals.tax_rate_basis_points)
        .bind(final_totals.tax_total_minor)
        .bind(final_totals.grand_total_minor)
        .bind(cash_card_paid)
        .bind(credit)
        .bind(change)
        .bind(request.repair_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_jobs", e))?;
        self.insert_history(
            &mut tx,
            request.repair_id,
            Some(&row.status),
            "unrepairable",
            request.note.as_deref(),
            request.actor_label.as_deref(),
        )
        .await?;
        let final_br = self.payment_breakdown(&mut *tx, request.repair_id).await?;
        let snapshot_json = self
            .build_receipt_snapshot(
                &mut tx,
                request.repair_id,
                &row,
                &final_totals,
                &final_br,
                "unrepairable",
                request.cashier_label.clone(),
            )
            .await?;
        self.insert_document(
            &mut tx,
            request.repair_id,
            "unrepairable",
            1,
            Some(op_id),
            &snapshot_json,
        )
        .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(request.repair_id).await
    }

    pub async fn get_repair_job_sheet(&self, id: i64) -> AppResult<RepairDocument> {
        self.fetch_document(id, "job_sheet", None).await
    }

    pub async fn get_repair_estimate(
        &self,
        id: i64,
        revision_number: Option<i64>,
    ) -> AppResult<RepairDocument> {
        self.fetch_document(id, "estimate", revision_number).await
    }

    pub async fn get_repair_receipt(&self, id: i64) -> AppResult<RepairDocument> {
        self.fetch_document(id, "final_receipt", None).await
    }

    async fn payment_operation(
        &self,
        operation_type: &'static str,
        event_type: &'static str,
        stage: &'static str,
        request: &RepairMoneyEventRequest,
    ) -> AppResult<RepairDetail> {
        let key = require_key(&request.idempotency_key)?;
        let intent = canonical(request)?;
        if let Some(op) = self.find_operation(operation_type, &key).await? {
            if op.intent_snapshot_json == intent {
                return self.get_repair(op.repair_id).await;
            }
            return Err(AppError::conflict());
        }
        let cash = request.cash_amount_minor.unwrap_or(0);
        let card = request.card_amount_minor.unwrap_or(0);
        self.validate_money_inputs(cash, card, request.card_reference.as_deref(), false)?;
        let row = self
            .fetch_repair_row(self.pool(), request.repair_id)
            .await?;
        if !matches!(
            row.status.as_str(),
            "approved" | "in_progress" | "awaiting_part" | "ready"
        ) {
            return Err(AppError::invalid_state());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        let op_id = self
            .insert_operation(
                &mut tx,
                request.repair_id,
                operation_type,
                &key,
                &intent,
                &result_json(request.repair_id),
            )
            .await?;
        self.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: request.repair_id,
                operation_id: op_id,
                event_type,
                stage,
                cash,
                card,
                card_reference: request.card_reference.as_deref(),
                reason: request.reason.as_deref(),
            },
        )
        .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(request.repair_id).await
    }

    async fn operation_once<F>(
        &self,
        operation_type: &'static str,
        request: &OperationRequest,
        body: F,
    ) -> AppResult<RepairDetail>
    where
        F: for<'a> FnOnce(
            &'a Database,
            &'a mut sqlx::Transaction<'_, Sqlite>,
            i64,
        ) -> std::pin::Pin<
            Box<dyn std::future::Future<Output = AppResult<()>> + Send + 'a>,
        >,
    {
        let key = require_key(&request.idempotency_key)?;
        let intent = canonical(request)?;
        if let Some(op) = self.find_operation(operation_type, &key).await? {
            if op.intent_snapshot_json == intent {
                return self.get_repair(op.repair_id).await;
            }
            return Err(AppError::conflict());
        }
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        body(self, &mut tx, request.repair_id).await?;
        self.insert_operation(
            &mut tx,
            request.repair_id,
            operation_type,
            &key,
            &intent,
            &result_json(request.repair_id),
        )
        .await?;
        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_repair(request.repair_id).await
    }

    async fn ensure_editable_revision(&self, repair_id: i64) -> AppResult<i64> {
        let row = self.fetch_repair_row(self.pool(), repair_id).await?;
        if terminal(&row.status) {
            return Err(AppError::invalid_state());
        }
        if let Some(revision) = row.current_estimate_revision {
            let status: String = sqlx::query_scalar(
                "SELECT status FROM repair_estimate_revisions WHERE repair_id = ? AND revision_number = ?",
            )
            .bind(repair_id)
            .bind(revision)
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("repair_estimate_revisions", e))?;
            if status == "draft" {
                return Ok(revision);
            }
        }
        let new_revision = row.current_estimate_revision.unwrap_or(0) + 1;
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;
        sqlx::query(
            "UPDATE repair_estimate_revisions SET status = 'superseded' WHERE repair_id = ? AND status = 'approved'",
        )
        .bind(repair_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_estimate_revisions", e))?;
        sqlx::query(&format!(
            "INSERT INTO repair_estimate_revisions (repair_id, revision_number, status, created_at) \
             VALUES (?, ?, 'draft', {NOW})",
        ))
        .bind(repair_id)
        .bind(new_revision)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("repair_estimate_revisions", e))?;
        if let Some(old) = row.current_estimate_revision {
            sqlx::query(&format!(
                "INSERT INTO repair_labor_lines \
                 (repair_id, estimate_revision, line_number, description, quantity_units, unit_price_minor, \
                  line_discount_minor, line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, created_at, updated_at) \
                 SELECT repair_id, ?, line_number, description, quantity_units, unit_price_minor, line_discount_minor, \
                  line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, {NOW}, {NOW} \
                 FROM repair_labor_lines WHERE repair_id = ? AND estimate_revision = ?",
            ))
            .bind(new_revision)
            .bind(repair_id)
            .bind(old)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("repair_labor_lines", e))?;
            sqlx::query(&format!(
                "INSERT INTO repair_parts \
                 (repair_id, estimate_revision, item_id, line_number, item_name_snapshot, item_sku_snapshot, barcode_snapshot, \
                  track_stock_snapshot, is_service_snapshot, requested_quantity, unit_selling_price_minor, line_discount_minor, \
                  line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, created_at, updated_at) \
                 SELECT repair_id, ?, item_id, line_number, item_name_snapshot, item_sku_snapshot, barcode_snapshot, \
                  track_stock_snapshot, is_service_snapshot, requested_quantity, unit_selling_price_minor, line_discount_minor, \
                  line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, {NOW}, {NOW} \
                 FROM repair_parts WHERE repair_id = ? AND estimate_revision = ?",
            ))
            .bind(new_revision)
            .bind(repair_id)
            .bind(old)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("repair_parts", e))?;
        }
        let old_status = row.status.clone();
        if matches!(
            old_status.as_str(),
            "approved" | "in_progress" | "awaiting_part"
        ) {
            let affected = sqlx::query(&format!(
                "UPDATE repair_jobs SET status = 'awaiting_approval', current_estimate_revision = ?, updated_at = {NOW} \
                 WHERE id = ? AND status IN ('approved', 'in_progress', 'awaiting_part')",
            ))
            .bind(new_revision)
            .bind(repair_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("repair_jobs", e))?
            .rows_affected();
            if affected != 1 {
                return Err(AppError::conflict());
            }
            self.insert_history(
                &mut tx,
                repair_id,
                Some(&old_status),
                "awaiting_approval",
                Some("estimate revision"),
                None,
            )
            .await?;
        } else {
            sqlx::query(&format!(
                "UPDATE repair_jobs SET current_estimate_revision = ?, updated_at = {NOW} WHERE id = ?",
            ))
            .bind(new_revision)
            .bind(repair_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("repair_jobs", e))?;
        }
        tx.commit().await.map_err(|_| AppError::internal())?;
        Ok(new_revision)
    }

    async fn refresh_revision_totals(&self, repair_id: i64, revision: i64) -> AppResult<()> {
        let settings = self.repair_store_snapshot(self.pool()).await?;
        let discount = self
            .revision_discount(self.pool(), repair_id, revision)
            .await?;
        let quote = self
            .compute_quote(
                self.pool(),
                repair_id,
                revision,
                discount,
                settings.tax_enabled,
                settings.default_tax_rate_basis_points,
            )
            .await?;
        sqlx::query(
            "UPDATE repair_estimate_revisions SET labor_subtotal_minor = ?, parts_subtotal_minor = ?, \
             taxable_amount_minor = ?, tax_enabled = ?, tax_rate_basis_points = ?, tax_total_minor = ?, grand_total_minor = ? \
             WHERE repair_id = ? AND revision_number = ? AND status = 'draft'",
        )
        .bind(quote.labor_subtotal_minor)
        .bind(quote.parts_subtotal_minor)
        .bind(quote.taxable_amount_minor)
        .bind(i64::from(quote.tax_enabled))
        .bind(quote.tax_rate_basis_points)
        .bind(quote.tax_total_minor)
        .bind(quote.grand_total_minor)
        .bind(repair_id)
        .bind(revision)
        .execute(self.pool())
        .await
        .map_err(|e| map_write_error("repair_estimate_revisions", e))?;
        Ok(())
    }

    async fn compute_quote<'e, E>(
        &self,
        executor: E,
        repair_id: i64,
        revision: i64,
        discount: i64,
        tax_enabled: bool,
        tax_bps: i64,
    ) -> AppResult<RepairQuote>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        if discount < 0 || !(0..=10_000).contains(&tax_bps) {
            return Err(AppError::validation());
        }
        let (labor_subtotal, parts_subtotal): (i64, i64) = sqlx::query_as(
            "SELECT \
             COALESCE((SELECT SUM(line_total_minor) FROM repair_labor_lines WHERE repair_id = ? AND estimate_revision = ?), 0), \
             COALESCE((SELECT SUM(line_total_minor) FROM repair_parts WHERE repair_id = ? AND estimate_revision = ?), 0)",
        )
        .bind(repair_id)
        .bind(revision)
        .bind(repair_id)
        .bind(revision)
        .fetch_one(executor)
        .await
        .map_err(|e| map_read_error("repair_estimate", e))?;
        let subtotal = checked_add(labor_subtotal, parts_subtotal)?;
        if discount > subtotal {
            return Err(AppError::validation());
        }
        let taxable = checked_sub(subtotal, discount)?;
        let tax = if tax_enabled {
            tax_half_up(taxable, tax_bps)?
        } else {
            0
        };
        Ok(RepairQuote {
            repair_id,
            revision_number: revision,
            repair_discount_minor: discount,
            labor_subtotal_minor: labor_subtotal,
            parts_subtotal_minor: parts_subtotal,
            taxable_amount_minor: taxable,
            tax_enabled,
            tax_rate_basis_points: tax_bps,
            tax_total_minor: tax,
            grand_total_minor: checked_add(taxable, tax)?,
        })
    }

    async fn final_totals(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        repair_id: i64,
        diagnostic_only: bool,
    ) -> AppResult<RepairQuote> {
        let row = self.fetch_repair_row(&mut **tx, repair_id).await?;
        let revision = row
            .approved_estimate_revision
            .ok_or_else(AppError::invalid_state)?;
        let settings = self.repair_store_snapshot(&mut **tx).await?;
        if diagnostic_only {
            let labor_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM repair_labor_lines WHERE repair_id = ? AND estimate_revision = ? AND locked = 1",
            )
            .bind(repair_id)
            .bind(revision)
            .fetch_one(&mut **tx)
            .await
            .map_err(|e| map_read_error("repair_labor_lines", e))?;
            if labor_count == 0 {
                return Err(AppError::invalid_state());
            }
        }
        let discount = self
            .revision_discount(&mut **tx, repair_id, revision)
            .await?;
        self.compute_quote(
            &mut **tx,
            repair_id,
            revision,
            discount,
            settings.tax_enabled,
            settings.default_tax_rate_basis_points,
        )
        .await
    }

    async fn revision_discount<'e, E>(
        &self,
        executor: E,
        repair_id: i64,
        revision: i64,
    ) -> AppResult<i64>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_scalar(
            "SELECT repair_discount_minor FROM repair_estimate_revisions WHERE repair_id = ? AND revision_number = ?",
        )
        .bind(repair_id)
        .bind(revision)
        .fetch_one(executor)
        .await
        .map_err(|e| map_read_error("repair_estimate_revisions", e))
    }

    fn validate_money_inputs(
        &self,
        cash: i64,
        card: i64,
        card_reference: Option<&str>,
        allow_zero: bool,
    ) -> AppResult<()> {
        if cash < 0 || card < 0 {
            return Err(AppError::payment_mismatch());
        }
        if !allow_zero && cash == 0 && card == 0 {
            return Err(AppError::payment_mismatch());
        }
        if card > 0 && trimmed_optional(card_reference).is_none() {
            return Err(AppError::payment_mismatch());
        }
        Ok(())
    }

    async fn insert_repair_credit(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        repair_id: i64,
        credit: i64,
    ) -> AppResult<()> {
        if credit <= 0 {
            return Ok(());
        }
        let row = self.fetch_repair_row(&mut **tx, repair_id).await?;
        let customer = self.customer_snapshot(&mut **tx, row.customer_id).await?;
        if !customer.is_active {
            return Err(AppError::validation());
        }
        let previous = self
            .repair_credit_balance(&mut **tx, row.customer_id)
            .await?;
        let next = checked_add(previous, credit)?;
        if let Some(limit) = customer.credit_limit_minor {
            if next > limit {
                return Err(AppError::payment_mismatch());
            }
        }
        sqlx::query(&format!(
            "INSERT INTO customer_credit_ledger \
             (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
             VALUES (?, 'repair', ?, 'increase', ?, ?, {NOW})",
        ))
        .bind(row.customer_id)
        .bind(repair_id)
        .bind(credit)
        .bind(next)
        .execute(&mut **tx)
        .await
        .map_err(|e| map_write_error("customer_credit_ledger", e))?;
        Ok(())
    }

    async fn repair_credit_balance<'e, E>(&self, executor: E, customer_id: i64) -> AppResult<i64>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_scalar(
            "SELECT COALESCE(SUM(CASE WHEN direction = 'increase' THEN amount_minor ELSE -amount_minor END), 0) \
             FROM customer_credit_ledger WHERE customer_id = ?",
        )
        .bind(customer_id)
        .fetch_one(executor)
        .await
        .map_err(|e| map_read_error("customer_credit_ledger", e))
    }

    async fn payment_breakdown<'e, E>(
        &self,
        executor: E,
        repair_id: i64,
    ) -> AppResult<RepairPaymentBreakdown>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        let (gcash, gcard, rcash, rcard): (i64, i64, i64, i64) = sqlx::query_as(
            "SELECT \
             COALESCE(SUM(CASE WHEN event_type = 'advance_payment' THEN cash_amount_minor ELSE 0 END), 0), \
             COALESCE(SUM(CASE WHEN event_type = 'advance_payment' THEN card_amount_minor ELSE 0 END), 0), \
             COALESCE(SUM(CASE WHEN event_type = 'advance_refund' THEN cash_amount_minor ELSE 0 END), 0), \
             COALESCE(SUM(CASE WHEN event_type = 'advance_refund' THEN card_amount_minor ELSE 0 END), 0) \
             FROM repair_payment_events WHERE repair_id = ? AND stage = 'advance'",
        )
        .bind(repair_id)
        .fetch_one(executor)
        .await
        .map_err(|e| map_read_error("repair_payment_events", e))?;
        if rcash > gcash || rcard > gcard {
            return Err(AppError::conflict());
        }
        let net_cash = checked_sub(gcash, rcash)?;
        let net_card = checked_sub(gcard, rcard)?;

        Ok(RepairPaymentBreakdown {
            gross_cash_advance_minor: gcash,
            gross_card_advance_minor: gcard,
            cash_advance_refund_minor: rcash,
            card_advance_refund_minor: rcard,
            net_cash_advance_minor: net_cash,
            net_card_advance_minor: net_card,
        })
    }

    async fn net_advances<'e, E>(&self, executor: E, repair_id: i64) -> AppResult<(i64, i64)>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        let br = self.payment_breakdown(executor, repair_id).await?;
        Ok((br.net_cash_advance_minor, br.net_card_advance_minor))
    }

    async fn has_unrestored_consumption<'e, E>(
        &self,
        executor: E,
        repair_id: i64,
    ) -> AppResult<bool>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM repair_parts WHERE repair_id = ? AND consumed_quantity > restored_quantity AND track_stock_snapshot = 1 AND is_service_snapshot = 0",
        )
        .bind(repair_id)
        .fetch_one(executor)
        .await
        .map_err(|e| map_read_error("repair_parts", e))?;
        Ok(count > 0)
    }

    async fn insert_payment_event(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        event: PaymentEventInsert<'_>,
    ) -> AppResult<()> {
        sqlx::query(&format!(
            "INSERT INTO repair_payment_events \
             (repair_id, operation_id, event_type, stage, cash_amount_minor, card_amount_minor, card_reference, reason, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, {NOW})",
        ))
        .bind(event.repair_id)
        .bind(event.operation_id)
        .bind(event.event_type)
        .bind(event.stage)
        .bind(event.cash)
        .bind(event.card)
        .bind(trimmed_optional(event.card_reference))
        .bind(trimmed_optional(event.reason))
        .execute(&mut **tx)
        .await
        .map_err(|e| map_write_error("repair_payment_events", e))?;
        Ok(())
    }

    async fn transition(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        repair_id: i64,
        allowed_from: &[&str],
        to: &str,
        note: Option<&str>,
        actor: Option<&str>,
    ) -> AppResult<()> {
        let current = self.fetch_repair_row(&mut **tx, repair_id).await?.status;
        if !allowed_from.contains(&current.as_str()) || terminal(&current) {
            return Err(AppError::invalid_state());
        }
        let placeholders = allowed_from
            .iter()
            .map(|_| "?")
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "UPDATE repair_jobs SET status = ?, updated_at = {NOW} WHERE id = ? AND status IN ({placeholders})"
        );
        let mut query = sqlx::query(&sql).bind(to).bind(repair_id);
        for status in allowed_from {
            query = query.bind(*status);
        }
        let affected = query
            .execute(&mut **tx)
            .await
            .map_err(|e| map_write_error("repair_jobs", e))?
            .rows_affected();
        if affected != 1 {
            return Err(AppError::conflict());
        }
        self.insert_history(tx, repair_id, Some(&current), to, note, actor)
            .await
    }

    async fn insert_history(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        repair_id: i64,
        previous: Option<&str>,
        new: &str,
        note: Option<&str>,
        actor: Option<&str>,
    ) -> AppResult<()> {
        sqlx::query(&format!(
            "INSERT INTO repair_status_history \
             (repair_id, previous_status, new_status, reason_note, actor_label, changed_at) \
             VALUES (?, ?, ?, ?, ?, {NOW})",
        ))
        .bind(repair_id)
        .bind(previous)
        .bind(new)
        .bind(trimmed_optional(note))
        .bind(trimmed_optional(actor))
        .execute(&mut **tx)
        .await
        .map_err(|e| map_write_error("repair_status_history", e))?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn build_receipt_snapshot(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        repair_id: i64,
        repair_row: &RepairJobRow,
        final_totals: &RepairQuote,
        payment_breakdown: &RepairPaymentBreakdown,
        terminal_status: &str,
        cashier_label: Option<String>,
    ) -> AppResult<String> {
        let now_str: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")
            .fetch_one(&mut **tx)
            .await
            .unwrap_or_default();
        let store_snapshot = self.repair_store_snapshot(&mut **tx).await.ok();
        let customer_snapshot = self
            .customer_snapshot(&mut **tx, repair_row.customer_id)
            .await
            .ok();

        let all_labor = self.fetch_labor_lines(&mut **tx, repair_id).await?;
        let all_parts = self.fetch_part_lines(&mut **tx, repair_id).await?;

        let approved_labor_lines = all_labor
            .into_iter()
            .filter(|l| l.estimate_revision == final_totals.revision_number)
            .collect();
        let approved_part_lines = all_parts
            .into_iter()
            .filter(|l| l.estimate_revision == final_totals.revision_number)
            .collect();

        let snapshot = RepairReceiptSnapshotV1 {
            version: 1,
            document_kind: if terminal_status == "unrepairable" {
                "unrepairable".to_string()
            } else {
                "final_receipt".to_string()
            },
            repair_id,
            repair_number: repair_row.repair_number.clone(),
            terminal_status: terminal_status.to_string(),
            approved_revision_id: final_totals.revision_number,
            store_snapshot,
            customer_snapshot,
            device_snapshot: DeviceSnapshot {
                brand: repair_row.device_brand.clone(),
                model: repair_row.device_model.clone(),
                color: repair_row.device_color.clone(),
                imei_serial: repair_row.imei_serial.clone(),
            },
            reported_fault: repair_row.reported_fault.clone(),
            technical_outcome: repair_row.diagnosis.clone(), // using diagnosis as technical outcome
            approved_labor_lines,
            approved_part_lines,
            totals: final_totals.clone(),
            payment_breakdown: payment_breakdown.clone(),
            cashier_label,
            technician_label: repair_row.technician_label_snapshot.clone(),
            created_at: repair_row.created_at.clone(),
            delivered_at: if terminal_status == "delivered" {
                Some(now_str.clone())
            } else {
                None
            },
            finalized_at: now_str.clone(), // we will replace this string below
        };
        serde_json::to_string(&snapshot).map_err(|_| AppError::internal())
    }

    async fn insert_operation(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        repair_id: i64,
        operation_type: &str,
        key: &str,
        intent: &str,
        result: &str,
    ) -> AppResult<i64> {
        sqlx::query_scalar(&format!(
            "INSERT INTO repair_operations \
             (repair_id, operation_type, idempotency_key, intent_snapshot_json, result_snapshot_json, created_at) \
             VALUES (?, ?, ?, ?, ?, {NOW}) RETURNING id",
        ))
        .bind(repair_id)
        .bind(operation_type)
        .bind(key)
        .bind(intent)
        .bind(result)
        .fetch_one(&mut **tx)
        .await
        .map_err(|e| map_write_error("repair_operations", e))
    }

    async fn find_operation(
        &self,
        operation_type: &str,
        key: &str,
    ) -> AppResult<Option<OperationOutcome>> {
        sqlx::query_as::<_, (i64, String, String)>(
            "SELECT repair_id, intent_snapshot_json, result_snapshot_json \
             FROM repair_operations WHERE operation_type = ? AND idempotency_key = ?",
        )
        .bind(operation_type)
        .bind(key)
        .fetch_optional(self.pool())
        .await
        .map(|row| {
            row.map(
                |(repair_id, intent_snapshot_json, result_snapshot_json)| OperationOutcome {
                    repair_id,
                    intent_snapshot_json,
                    result_snapshot_json,
                },
            )
        })
        .map_err(|e| map_read_error("repair_operations", e))
    }

    async fn insert_document(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        repair_id: i64,
        document_type: &str,
        revision: i64,
        operation_id: Option<i64>,
        snapshot: &str,
    ) -> AppResult<()> {
        sqlx::query(&format!(
            "INSERT INTO repair_documents \
             (repair_id, document_type, revision_number, operation_id, snapshot_json, created_at) \
             VALUES (?, ?, ?, ?, ?, {NOW})",
        ))
        .bind(repair_id)
        .bind(document_type)
        .bind(revision)
        .bind(operation_id)
        .bind(snapshot)
        .execute(&mut **tx)
        .await
        .map_err(|e| map_write_error("repair_documents", e))?;
        Ok(())
    }

    async fn fetch_document(
        &self,
        repair_id: i64,
        document_type: &str,
        revision: Option<i64>,
    ) -> AppResult<RepairDocument> {
        let mut qb = QueryBuilder::<Sqlite>::new(
            "SELECT id, repair_id, document_type, revision_number, operation_id, snapshot_json, created_at \
             FROM repair_documents WHERE repair_id = ",
        );
        qb.push_bind(repair_id)
            .push(" AND document_type = ")
            .push_bind(document_type);
        if let Some(revision) = revision {
            qb.push(" AND revision_number = ").push_bind(revision);
        }
        qb.push(" ORDER BY revision_number DESC LIMIT 1");
        qb.build_query_as::<RepairDocument>()
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_read_error("repair_documents", e))?
            .ok_or_else(AppError::not_found)
    }

    async fn fetch_documents<'e, E>(
        &self,
        executor: E,
        repair_id: i64,
    ) -> AppResult<Vec<RepairDocument>>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, RepairDocument>(
            "SELECT id, repair_id, document_type, revision_number, operation_id, snapshot_json, created_at \
             FROM repair_documents WHERE repair_id = ? ORDER BY document_type, revision_number",
        )
        .bind(repair_id)
        .fetch_all(executor)
        .await
        .map_err(|e| map_read_error("repair_documents", e))
    }

    async fn fetch_repair_row<'e, E>(&self, executor: E, id: i64) -> AppResult<RepairJobRow>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, RepairJobRow>(&format!(
            "SELECT {REPAIR_COLUMNS} FROM repair_jobs r WHERE r.id = ?"
        ))
        .bind(id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("repair_jobs", e))?
        .ok_or_else(AppError::not_found)
    }

    async fn fetch_labor_lines<'e, E>(
        &self,
        executor: E,
        repair_id: i64,
    ) -> AppResult<Vec<RepairLaborLine>>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, RepairLaborLine>(
            "SELECT id, repair_id, estimate_revision, line_number, description, quantity_units, \
             unit_price_minor, line_discount_minor, line_subtotal_minor, line_taxable_minor, \
             line_tax_minor, line_total_minor, locked, created_at, updated_at \
             FROM repair_labor_lines WHERE repair_id = ? ORDER BY estimate_revision, line_number",
        )
        .bind(repair_id)
        .fetch_all(executor)
        .await
        .map_err(|e| map_read_error("repair_labor_lines", e))
    }

    async fn fetch_part_lines<'e, E>(
        &self,
        executor: E,
        repair_id: i64,
    ) -> AppResult<Vec<RepairPartLine>>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, RepairPartLine>(
            "SELECT id, repair_id, estimate_revision, item_id, line_number, item_name_snapshot, \
             item_sku_snapshot, barcode_snapshot, track_stock_snapshot, is_service_snapshot, requested_quantity, \
             consumed_quantity, restored_quantity, unit_selling_price_minor, line_discount_minor, \
             line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, locked, created_at, updated_at \
             FROM repair_parts WHERE repair_id = ? ORDER BY estimate_revision, line_number",
        )
        .bind(repair_id)
        .fetch_all(executor)
        .await
        .map_err(|e| map_read_error("repair_parts", e))
    }

    async fn fetch_part_line<'e, E>(&self, executor: E, id: i64) -> AppResult<RepairPartLine>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, RepairPartLine>(
            "SELECT id, repair_id, estimate_revision, item_id, line_number, item_name_snapshot, \
             item_sku_snapshot, barcode_snapshot, track_stock_snapshot, is_service_snapshot, requested_quantity, \
             consumed_quantity, restored_quantity, unit_selling_price_minor, line_discount_minor, \
             line_subtotal_minor, line_taxable_minor, line_tax_minor, line_total_minor, locked, created_at, updated_at \
             FROM repair_parts WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("repair_parts", e))?
        .ok_or_else(AppError::not_found)
    }

    async fn customer_snapshot<'e, E>(&self, executor: E, id: i64) -> AppResult<CustomerSnapshot>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, CustomerSnapshot>(
            "SELECT id, name, phone, credit_limit_minor, is_active FROM customers WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("customers", e))?
        .ok_or_else(AppError::not_found)
    }

    async fn item_snapshot<'e, E>(&self, executor: E, id: i64) -> AppResult<ItemSnapshot>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, ItemSnapshot>(
            "SELECT sku, barcode, name, sale_price_minor, average_cost_minor, \
             track_stock, is_service, is_active FROM items WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error("items", e))?
        .ok_or_else(AppError::not_found)
    }

    async fn repair_store_snapshot<'e, E>(&self, executor: E) -> AppResult<StoreSnapshot>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_as::<_, StoreSnapshot>(
            "SELECT store_name, currency_code, tax_enabled, default_tax_rate_basis_points, receipt_footer \
             FROM store_settings WHERE id = 1",
        )
        .fetch_one(executor)
        .await
        .map_err(|e| map_read_error("store_settings", e))
    }
}

const REPAIR_COLUMNS: &str = "r.id, r.repair_number, r.customer_id, r.customer_name_snapshot, \
    r.customer_phone_snapshot, r.device_type, r.device_brand, r.device_model, r.device_color, \
    r.imei_serial, r.reported_fault, r.intake_condition, r.accessories_received, r.access_state, \
    r.technician_label_snapshot, r.cashier_label_snapshot, r.diagnosis, r.internal_notes, \
    r.customer_visible_notes, r.estimated_completion_date, r.current_estimate_revision, \
    r.approved_estimate_revision, r.status, r.final_labor_subtotal_minor, r.final_parts_subtotal_minor, \
    r.final_discount_minor, r.final_taxable_amount_minor, r.final_tax_enabled, \
    r.final_tax_rate_basis_points, r.final_tax_total_minor, r.final_grand_total_minor, \
    r.final_cash_card_paid_minor, r.final_credit_due_minor, r.final_change_due_minor, \
    r.store_name_snapshot, r.currency_code_snapshot, r.receipt_footer_snapshot, r.created_at, \
    r.updated_at, r.approved_at, r.ready_at, r.delivered_at, r.cancelled_at, r.unrepairable_at, \
    r.estimate_rejected_at";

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

    async fn customer(db: &Database, name: &str, limit: Option<i64>) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO customers (name, credit_limit_minor, created_at, updated_at) \
             VALUES (?, ?, '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z') RETURNING id",
        )
        .bind(name)
        .bind(limit)
        .fetch_one(db.pool())
        .await
        .expect("customer")
    }

    async fn customer_with_phone(db: &Database, name: &str, phone: &str) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO customers (name, phone, credit_limit_minor, created_at, updated_at) \
             VALUES (?, ?, NULL, '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z') RETURNING id",
        )
        .bind(name)
        .bind(phone)
        .fetch_one(db.pool())
        .await
        .expect("customer")
    }

    async fn item(db: &Database, sku: &str, price: i64, cost: i64, stock: i64) -> i64 {
        let category_id: i64 = sqlx::query_scalar(
            "INSERT INTO categories (name, normalized_name, created_at, updated_at) \
             VALUES (?, ?, '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z') RETURNING id",
        )
        .bind(format!("Cat {sku}"))
        .bind(format!("cat {sku}"))
        .fetch_one(db.pool())
        .await
        .expect("category");
        sqlx::query_scalar(
            "INSERT INTO items \
             (sku, name, normalized_name, category_id, sale_price_minor, average_cost_minor, on_hand_quantity, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z') RETURNING id",
        )
        .bind(sku)
        .bind(format!("Item {sku}"))
        .bind(format!("item {sku}"))
        .bind(category_id)
        .bind(price)
        .bind(cost)
        .bind(stock)
        .fetch_one(db.pool())
        .await
        .expect("item")
    }

    fn create_req(customer_id: i64, key: &str) -> CreateRepairRequest {
        CreateRepairRequest {
            idempotency_key: key.to_string(),
            customer_id,
            device_type: "Phone".to_string(),
            device_brand: "Samsung".to_string(),
            device_model: "A10".to_string(),
            device_color: None,
            imei_serial: Some("IMEI-1".to_string()),
            reported_fault: "No display".to_string(),
            intake_condition: Some("Screen cracked".to_string()),
            accessories_received: Some("SIM tray".to_string()),
            access_state: "customer_will_unlock".to_string(),
            technician_label: Some("Tech".to_string()),
            cashier_label: Some("Counter".to_string()),
            internal_notes: None,
            customer_visible_notes: None,
            estimated_completion_date: Some("2026-07-10".to_string()),
        }
    }

    async fn repair_with_estimate(db: &Database, customer_id: i64) -> RepairDetail {
        let repair = db
            .create_repair(&create_req(customer_id, "create-main"))
            .await
            .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: repair.row.id,
            status: "diagnosing".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: repair.row.id,
            status: "awaiting_approval".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        db.upsert_repair_labor_line(&UpsertRepairLaborLineRequest {
            repair_id: repair.row.id,
            line_id: None,
            line_number: 1,
            description: "Diagnostic".to_string(),
            quantity_units: 1,
            unit_price_minor: 500,
            line_discount_minor: None,
        })
        .await
        .unwrap();
        db.approve_repair_estimate(&OperationRequest {
            repair_id: repair.row.id,
            idempotency_key: "approve-main".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap()
    }

    async fn make_repair_ready(db: &Database, repair_id: i64) {
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id,
            status: "in_progress".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id,
            status: "ready".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        let row = db.get_repair(repair_id).await.unwrap();
        assert_eq!(row.row.status, "ready");
    }

    async fn awaiting_approval_repair(db: &Database, customer_id: i64, key: &str) -> RepairDetail {
        let repair = db
            .create_repair(&create_req(customer_id, &format!("create-{key}")))
            .await
            .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: repair.row.id,
            status: "diagnosing".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: repair.row.id,
            status: "awaiting_approval".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap()
    }

    async fn repair_in_status(
        db: &Database,
        customer_id: i64,
        status: &str,
        key: &str,
    ) -> RepairDetail {
        let repair = db
            .create_repair(&create_req(customer_id, &format!("create-{key}")))
            .await
            .unwrap();
        match status {
            "received" => repair,
            "diagnosing" => db
                .change_repair_progress_status(&ProgressStatusRequest {
                    repair_id: repair.row.id,
                    status: "diagnosing".to_string(),
                    actor_label: None,
                    note: None,
                })
                .await
                .unwrap(),
            "awaiting_approval" => {
                db.change_repair_progress_status(&ProgressStatusRequest {
                    repair_id: repair.row.id,
                    status: "diagnosing".to_string(),
                    actor_label: None,
                    note: None,
                })
                .await
                .unwrap();
                db.change_repair_progress_status(&ProgressStatusRequest {
                    repair_id: repair.row.id,
                    status: "awaiting_approval".to_string(),
                    actor_label: None,
                    note: None,
                })
                .await
                .unwrap()
            }
            "approved" | "in_progress" | "awaiting_part" | "ready" => {
                let mut detail = awaiting_approval_repair(db, customer_id, key).await;
                db.upsert_repair_labor_line(&UpsertRepairLaborLineRequest {
                    repair_id: detail.row.id,
                    line_id: None,
                    line_number: 1,
                    description: "Diagnostic".to_string(),
                    quantity_units: 1,
                    unit_price_minor: 500,
                    line_discount_minor: None,
                })
                .await
                .unwrap();
                detail = db
                    .approve_repair_estimate(&OperationRequest {
                        repair_id: detail.row.id,
                        idempotency_key: format!("approve-{key}"),
                        actor_label: None,
                        note: None,
                    })
                    .await
                    .unwrap();
                match status {
                    "approved" => detail,
                    "in_progress" => db
                        .change_repair_progress_status(&ProgressStatusRequest {
                            repair_id: detail.row.id,
                            status: "in_progress".to_string(),
                            actor_label: None,
                            note: None,
                        })
                        .await
                        .unwrap(),
                    "awaiting_part" => db
                        .change_repair_progress_status(&ProgressStatusRequest {
                            repair_id: detail.row.id,
                            status: "awaiting_part".to_string(),
                            actor_label: None,
                            note: None,
                        })
                        .await
                        .unwrap(),
                    "ready" => {
                        db.change_repair_progress_status(&ProgressStatusRequest {
                            repair_id: detail.row.id,
                            status: "in_progress".to_string(),
                            actor_label: None,
                            note: None,
                        })
                        .await
                        .unwrap();
                        db.change_repair_progress_status(&ProgressStatusRequest {
                            repair_id: detail.row.id,
                            status: "ready".to_string(),
                            actor_label: None,
                            note: None,
                        })
                        .await
                        .unwrap()
                    }
                    _ => unreachable!(),
                }
            }
            _ => unreachable!("unsupported test status"),
        }
    }

    async fn count_for(db: &Database, sql: &str, repair_id: i64) -> i64 {
        sqlx::query_scalar::<_, i64>(sql)
            .bind(repair_id)
            .fetch_one(db.pool())
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn repair_tables_exist_and_ledger_accepts_repair_source() {
        let (_dir, db) = fresh_db().await;
        for table in [
            "repair_jobs",
            "repair_estimate_revisions",
            "repair_status_history",
            "repair_operations",
            "repair_labor_lines",
            "repair_parts",
            "repair_part_events",
            "repair_payment_events",
            "repair_documents",
        ] {
            let found: Option<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
            )
            .bind(table)
            .fetch_optional(db.pool())
            .await
            .expect("query");
            assert_eq!(found.as_deref(), Some(table), "missing {table}");
        }
        let customer_id = customer(&db, "Ali", None).await;
        sqlx::query(
            "INSERT INTO customer_credit_ledger \
             (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
             VALUES (?, 'repair', 1, 'increase', 100, 100, '2026-07-09T00:00:00Z')",
        )
        .bind(customer_id)
        .execute(db.pool())
        .await
        .expect("repair source");
        let invalid = sqlx::query(
            "INSERT INTO customer_credit_ledger \
             (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
             VALUES (?, 'bad', 2, 'increase', 100, 200, '2026-07-09T00:00:00Z')",
        )
        .bind(customer_id)
        .execute(db.pool())
        .await;
        assert!(invalid.is_err());
        let fk: Vec<(String, i64, String, i64)> = sqlx::query_as("PRAGMA foreign_key_check")
            .fetch_all(db.pool())
            .await
            .expect("fk check");
        assert!(fk.is_empty());
        let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
            .fetch_one(db.pool())
            .await
            .expect("integrity");
        assert_eq!(integrity, "ok");
    }

    #[tokio::test]
    async fn create_repair_generates_number_and_replays_same_key() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Ali", None).await;
        let first = db
            .create_repair(&create_req(customer_id, "create-1"))
            .await
            .unwrap();
        let retry = db
            .create_repair(&create_req(customer_id, "create-1"))
            .await
            .unwrap();
        assert_eq!(first.row.id, retry.row.id);
        assert_eq!(first.row.repair_number, format!("REP-{:08}", first.row.id));
        assert_eq!(first.row.status, "received");
        assert_eq!(first.estimates[0].revision_number, 1);
        assert_eq!(first.documents[0].document_type, "job_sheet");
        let mut changed = create_req(customer_id, "create-1");
        changed.device_model = "A11".to_string();
        let err = db.create_repair(&changed).await.expect_err("conflict");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn list_repairs_applies_same_filters_to_rows_and_total() {
        let (_dir, db) = fresh_db().await;
        let ali_id = customer_with_phone(&db, "Ali Mobile", "0300-1111111").await;
        let sara_id = customer_with_phone(&db, "Sara Repairs", "0300-2222222").await;
        let nida_id = customer_with_phone(&db, "Nida Accessories", "0300-3333333").await;

        let ali = db
            .create_repair(&create_req(ali_id, "list-filter-ali"))
            .await
            .unwrap();
        let sara = db
            .create_repair(&create_req(sara_id, "list-filter-sara"))
            .await
            .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: sara.row.id,
            status: "diagnosing".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        let mut nida_req = create_req(nida_id, "list-filter-nida");
        nida_req.device_brand = "Apple".to_string();
        nida_req.device_model = "iPhone 12".to_string();
        nida_req.imei_serial = Some("IP-12-333".to_string());
        let nida = db.create_repair(&nida_req).await.unwrap();

        for (id, created_at) in [
            (ali.row.id, "2026-07-01T08:00:00Z"),
            (sara.row.id, "2026-07-02T08:00:00Z"),
            (nida.row.id, "2026-07-03T08:00:00Z"),
        ] {
            sqlx::query("UPDATE repair_jobs SET created_at = ?, updated_at = ? WHERE id = ?")
                .bind(created_at)
                .bind(created_at)
                .bind(id)
                .execute(db.pool())
                .await
                .unwrap();
        }

        let phone = db
            .list_repairs(&RepairListParams {
                search: Some("2222222".to_string()),
                limit: Some(25),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(phone.total, 1);
        assert_eq!(phone.items.len(), 1);
        assert_eq!(phone.items[0].id, sara.row.id);

        let received = db
            .list_repairs(&RepairListParams {
                status: Some("received".to_string()),
                limit: Some(1),
                offset: Some(0),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(received.total, 2);
        assert_eq!(received.items.len(), 1);

        let dated = db
            .list_repairs(&RepairListParams {
                date_from: Some("2026-07-02".to_string()),
                date_to: Some("2026-07-03".to_string()),
                limit: Some(25),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(dated.total, 2);

        let combined = db
            .list_repairs(&RepairListParams {
                search: Some("iphone".to_string()),
                status: Some("received".to_string()),
                date_from: Some("2026-07-03".to_string()),
                date_to: Some("2026-07-03".to_string()),
                limit: Some(25),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(combined.total, 1);
        assert_eq!(combined.items.len(), 1);
        assert_eq!(combined.items[0].id, nida.row.id);

        let active_statuses = db
            .list_repairs(&RepairListParams {
                statuses: Some(vec!["received".to_string(), "diagnosing".to_string()]),
                limit: Some(25),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(active_statuses.total, 3);
    }

    #[tokio::test]
    async fn delivery_requires_ready_and_credit_limit_is_enforced() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Ali", Some(400)).await;
        let repair = repair_with_estimate(&db, customer_id).await;
        let not_ready = db
            .deliver_repair(&DeliverRepairRequest {
                repair_id: repair.row.id,
                idempotency_key: "deliver-early".to_string(),
                final_cash_amount_minor: Some(500),
                final_card_amount_minor: None,
                final_card_reference: None,
                credit_due_minor: None,
                cashier_label: None,
                actor_label: None,
                note: None,
            })
            .await
            .expect_err("not ready");
        assert_eq!(not_ready.code, "invalid_state");
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: repair.row.id,
            status: "in_progress".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: repair.row.id,
            status: "ready".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        let over_limit = db
            .deliver_repair(&DeliverRepairRequest {
                repair_id: repair.row.id,
                idempotency_key: "deliver-limit".to_string(),
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                final_card_reference: None,
                credit_due_minor: Some(500),
                cashier_label: None,
                actor_label: None,
                note: None,
            })
            .await
            .expect_err("credit limit");
        assert_eq!(over_limit.code, "payment_mismatch");
    }

    #[tokio::test]
    async fn advances_are_after_approval_and_refunds_are_method_capped() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Ali", None).await;
        let repair = db
            .create_repair(&create_req(customer_id, "create-pay"))
            .await
            .unwrap();
        let early = db
            .record_repair_advance_payment(&RepairMoneyEventRequest {
                repair_id: repair.row.id,
                idempotency_key: "adv-early".to_string(),
                cash_amount_minor: Some(100),
                card_amount_minor: None,
                card_reference: None,
                reason: None,
            })
            .await
            .expect_err("early");
        assert_eq!(early.code, "invalid_state");
        let repair = repair_with_estimate(&db, customer_id).await;
        db.record_repair_advance_payment(&RepairMoneyEventRequest {
            repair_id: repair.row.id,
            idempotency_key: "adv-1".to_string(),
            cash_amount_minor: Some(300),
            card_amount_minor: Some(200),
            card_reference: Some("CARD".to_string()),
            reason: None,
        })
        .await
        .unwrap();
        let bad_refund = db
            .refund_repair_advance(&RepairMoneyEventRequest {
                repair_id: repair.row.id,
                idempotency_key: "refund-bad".to_string(),
                cash_amount_minor: Some(0),
                card_amount_minor: Some(201),
                card_reference: Some("CARD".to_string()),
                reason: None,
            })
            .await
            .expect_err("refund cap");
        assert_eq!(bad_refund.code, "payment_mismatch");
    }

    #[tokio::test]
    async fn part_consumption_and_restoration_use_original_cost_basis() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Ali", None).await;
        let item_id = item(&db, "LCD-REPAIR", 1000, 300, 5).await;
        let repair = repair_with_estimate(&db, customer_id).await;
        db.upsert_repair_part(&UpsertRepairPartRequest {
            repair_id: repair.row.id,
            line_id: None,
            line_number: 1,
            item_id: Some(item_id),
            item_name: None,
            requested_quantity: 2,
            unit_selling_price_minor: Some(1000),
            line_discount_minor: None,
        })
        .await
        .unwrap();
        db.approve_repair_estimate(&OperationRequest {
            repair_id: repair.row.id,
            idempotency_key: "approve-part".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: repair.row.id,
            status: "in_progress".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        let part_id: i64 = sqlx::query_scalar(
            "SELECT id FROM repair_parts WHERE repair_id = ? ORDER BY id DESC LIMIT 1",
        )
        .bind(repair.row.id)
        .fetch_one(db.pool())
        .await
        .unwrap();
        db.consume_repair_part(&ConsumeRepairPartRequest {
            repair_id: repair.row.id,
            repair_part_id: part_id,
            quantity: 1,
            idempotency_key: "consume-1".to_string(),
        })
        .await
        .unwrap();
        sqlx::query("UPDATE items SET average_cost_minor = 900 WHERE id = ?")
            .bind(item_id)
            .execute(db.pool())
            .await
            .unwrap();
        let consume_event: i64 = sqlx::query_scalar(
            "SELECT id FROM repair_part_events WHERE repair_part_id = ? AND event_type = 'consume'",
        )
        .bind(part_id)
        .fetch_one(db.pool())
        .await
        .unwrap();
        db.restore_repair_part(&RestoreRepairPartRequest {
            repair_id: repair.row.id,
            repair_part_id: part_id,
            original_consume_event_id: consume_event,
            quantity: 1,
            idempotency_key: "restore-1".to_string(),
        })
        .await
        .unwrap();
        let costs: Vec<i64> = sqlx::query_scalar(
            "SELECT unit_cost_minor FROM stock_movements WHERE source_type = 'repair_part_event' ORDER BY id",
        )
        .fetch_all(db.pool())
        .await
        .unwrap();
        assert_eq!(costs, vec![300, 300]);
        let qty: i64 = sqlx::query_scalar("SELECT on_hand_quantity FROM items WHERE id = ?")
            .bind(item_id)
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(qty, 5);
    }

    #[tokio::test]
    async fn cancel_repair_writes_status_and_timestamp_atomically_from_received() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Cancel Received", None).await;
        let repair = repair_in_status(&db, customer_id, "received", "cancel-received").await;

        let cancelled = db
            .cancel_repair(&OperationRequest {
                repair_id: repair.row.id,
                idempotency_key: "cancel-received".to_string(),
                actor_label: Some("Counter".to_string()),
                note: Some("Customer cancelled".to_string()),
            })
            .await
            .unwrap();

        assert_eq!(cancelled.row.status, "cancelled");
        assert!(cancelled.row.cancelled_at.is_some());
        assert_eq!(
            cancelled.row.cancelled_at.as_deref(),
            Some(cancelled.row.updated_at.as_str())
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_status_history WHERE repair_id = ? AND new_status = 'cancelled'",
                repair.row.id
            )
            .await,
            1
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_documents WHERE repair_id = ? AND document_type = 'cancellation'",
                repair.row.id
            )
            .await,
            1
        );
    }

    #[tokio::test]
    async fn cancel_repair_succeeds_from_every_permitted_state() {
        for status in [
            "received",
            "diagnosing",
            "awaiting_approval",
            "approved",
            "in_progress",
            "awaiting_part",
        ] {
            let (_dir, db) = fresh_db().await;
            let customer_id = customer(&db, &format!("Cancel {status}"), None).await;
            let repair = repair_in_status(&db, customer_id, status, status).await;

            let cancelled = db
                .cancel_repair(&OperationRequest {
                    repair_id: repair.row.id,
                    idempotency_key: format!("cancel-{status}"),
                    actor_label: None,
                    note: Some(format!("Cancel from {status}")),
                })
                .await
                .unwrap();

            assert_eq!(cancelled.row.status, "cancelled");
            assert!(cancelled.row.cancelled_at.is_some(), "{status}");
            assert_eq!(
                cancelled
                    .status_history
                    .iter()
                    .filter(|row| row.new_status == "cancelled")
                    .count(),
                1,
                "{status}"
            );
        }
    }

    #[tokio::test]
    async fn status_only_cancel_update_is_rejected_by_terminal_check() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Cancel Check", None).await;
        let repair = repair_in_status(&db, customer_id, "received", "cancel-check").await;

        let result = sqlx::query("UPDATE repair_jobs SET status = 'cancelled' WHERE id = ?")
            .bind(repair.row.id)
            .execute(db.pool())
            .await;

        assert!(result.is_err());
        let row = db.get_repair(repair.row.id).await.unwrap();
        assert_eq!(row.row.status, "received");
        assert!(row.row.cancelled_at.is_none());
    }

    #[tokio::test]
    async fn cancel_repair_idempotency_and_changed_intent_are_safe() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Cancel Idempotency", None).await;
        let repair = repair_in_status(&db, customer_id, "diagnosing", "cancel-idem").await;
        let request = OperationRequest {
            repair_id: repair.row.id,
            idempotency_key: "cancel-idem".to_string(),
            actor_label: Some("Counter".to_string()),
            note: Some("Customer changed mind".to_string()),
        };

        db.cancel_repair(&request).await.unwrap();
        db.cancel_repair(&request).await.unwrap();

        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_operations WHERE repair_id = ? AND operation_type = 'cancel'",
                repair.row.id
            )
            .await,
            1
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_status_history WHERE repair_id = ? AND new_status = 'cancelled'",
                repair.row.id
            )
            .await,
            1
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_documents WHERE repair_id = ? AND document_type = 'cancellation'",
                repair.row.id
            )
            .await,
            1
        );

        let changed = OperationRequest {
            note: Some("Different reason".to_string()),
            ..request
        };
        let err = db.cancel_repair(&changed).await.expect_err("conflict");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn cancel_repair_invalid_source_status_changes_nothing() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Cancel Invalid", None).await;
        let repair = repair_in_status(&db, customer_id, "ready", "cancel-invalid").await;

        let err = db
            .cancel_repair(&OperationRequest {
                repair_id: repair.row.id,
                idempotency_key: "cancel-invalid".to_string(),
                actor_label: None,
                note: Some("Not allowed".to_string()),
            })
            .await
            .expect_err("invalid state");

        assert_eq!(err.code, "invalid_state");
        let unchanged = db.get_repair(repair.row.id).await.unwrap();
        assert_eq!(unchanged.row.status, "ready");
        assert!(unchanged.row.cancelled_at.is_none());
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_documents WHERE repair_id = ? AND document_type = 'cancellation'",
                repair.row.id
            )
            .await,
            0
        );
    }

    #[tokio::test]
    async fn cancel_repair_unresolved_deposits_and_consumed_parts_still_block() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Cancel Blocks", None).await;
        let deposit_repair = repair_in_status(&db, customer_id, "approved", "cancel-deposit").await;
        db.record_repair_advance_payment(&RepairMoneyEventRequest {
            repair_id: deposit_repair.row.id,
            idempotency_key: "advance-cancel-block".to_string(),
            cash_amount_minor: Some(100),
            card_amount_minor: None,
            card_reference: None,
            reason: None,
        })
        .await
        .unwrap();
        let err = db
            .cancel_repair(&OperationRequest {
                repair_id: deposit_repair.row.id,
                idempotency_key: "cancel-deposit".to_string(),
                actor_label: None,
                note: Some("Deposit unresolved".to_string()),
            })
            .await
            .expect_err("deposit blocks");
        assert_eq!(err.code, "invalid_state");
        assert_eq!(
            db.get_repair(deposit_repair.row.id)
                .await
                .unwrap()
                .row
                .status,
            "approved"
        );

        let item_id = item(&db, "BLOCK-PART", 1000, 400, 3).await;
        let part_repair =
            repair_in_status(&db, customer_id, "awaiting_approval", "cancel-part").await;
        db.upsert_repair_part(&UpsertRepairPartRequest {
            repair_id: part_repair.row.id,
            line_id: None,
            line_number: 1,
            item_id: Some(item_id),
            item_name: None,
            requested_quantity: 1,
            unit_selling_price_minor: Some(1200),
            line_discount_minor: None,
        })
        .await
        .unwrap();
        db.approve_repair_estimate(&OperationRequest {
            repair_id: part_repair.row.id,
            idempotency_key: "approve-cancel-part".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        db.change_repair_progress_status(&ProgressStatusRequest {
            repair_id: part_repair.row.id,
            status: "in_progress".to_string(),
            actor_label: None,
            note: None,
        })
        .await
        .unwrap();
        let part_id: i64 = sqlx::query_scalar("SELECT id FROM repair_parts WHERE repair_id = ?")
            .bind(part_repair.row.id)
            .fetch_one(db.pool())
            .await
            .unwrap();
        db.consume_repair_part(&ConsumeRepairPartRequest {
            repair_id: part_repair.row.id,
            repair_part_id: part_id,
            quantity: 1,
            idempotency_key: "consume-cancel-block".to_string(),
        })
        .await
        .unwrap();

        let err = db
            .cancel_repair(&OperationRequest {
                repair_id: part_repair.row.id,
                idempotency_key: "cancel-consumed".to_string(),
                actor_label: None,
                note: Some("Part unresolved".to_string()),
            })
            .await
            .expect_err("consumed part blocks");
        assert_eq!(err.code, "invalid_state");
        assert_eq!(
            db.get_repair(part_repair.row.id).await.unwrap().row.status,
            "in_progress"
        );
    }

    #[tokio::test]
    async fn reject_estimate_atomically_rejects_current_draft_and_documents_once() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Reject Success", None).await;
        let repair = awaiting_approval_repair(&db, customer_id, "reject-success").await;
        let revision = repair.row.current_estimate_revision.unwrap();

        let rejected = db
            .reject_repair_estimate(&OperationRequest {
                repair_id: repair.row.id,
                idempotency_key: "reject-success".to_string(),
                actor_label: Some("Counter".to_string()),
                note: Some("Rejected quote".to_string()),
            })
            .await
            .unwrap();

        assert_eq!(rejected.row.status, "estimate_rejected");
        assert!(rejected.row.estimate_rejected_at.is_some());
        assert_eq!(
            rejected.row.estimate_rejected_at.as_deref(),
            Some(rejected.row.updated_at.as_str())
        );
        let revision_status: String = sqlx::query_scalar(
            "SELECT status FROM repair_estimate_revisions WHERE repair_id = ? AND revision_number = ?",
        )
        .bind(repair.row.id)
        .bind(revision)
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert_eq!(revision_status, "rejected");
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_estimate_revisions WHERE repair_id = ? AND status = 'draft'",
                repair.row.id
            )
            .await,
            0
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_status_history WHERE repair_id = ? AND new_status = 'estimate_rejected'",
                repair.row.id
            )
            .await,
            1
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_documents WHERE repair_id = ? AND snapshot_json LIKE '%estimate_rejection%'",
                repair.row.id
            )
            .await,
            1
        );

        let reopen = db
            .change_repair_progress_status(&ProgressStatusRequest {
                repair_id: repair.row.id,
                status: "diagnosing".to_string(),
                actor_label: None,
                note: None,
            })
            .await
            .expect_err("terminal cannot reopen");
        assert_eq!(reopen.code, "invalid_state");
    }

    #[tokio::test]
    async fn reject_estimate_preserves_older_revision_statuses() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Reject Revisions", None).await;
        let repair = repair_in_status(&db, customer_id, "approved", "reject-revisions").await;
        db.upsert_repair_labor_line(&UpsertRepairLaborLineRequest {
            repair_id: repair.row.id,
            line_id: None,
            line_number: 2,
            description: "Requote".to_string(),
            quantity_units: 1,
            unit_price_minor: 250,
            line_discount_minor: None,
        })
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO repair_estimate_revisions \
             (repair_id, revision_number, status, created_at, approved_at) \
             VALUES (?, 99, 'approved', '2026-07-09T00:00:00Z', '2026-07-09T00:00:00Z')",
        )
        .bind(repair.row.id)
        .execute(db.pool())
        .await
        .unwrap();
        db.reject_repair_estimate(&OperationRequest {
            repair_id: repair.row.id,
            idempotency_key: "reject-revisions".to_string(),
            actor_label: None,
            note: Some("No thanks".to_string()),
        })
        .await
        .unwrap();

        let older: Vec<(i64, String)> = sqlx::query_as(
            "SELECT revision_number, status FROM repair_estimate_revisions \
             WHERE repair_id = ? AND revision_number IN (1, 99) ORDER BY revision_number",
        )
        .bind(repair.row.id)
        .fetch_all(db.pool())
        .await
        .unwrap();
        assert_eq!(
            older,
            vec![(1, "superseded".to_string()), (99, "approved".to_string())]
        );
    }

    #[tokio::test]
    async fn reject_estimate_idempotency_and_changed_intent_are_safe() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Reject Idempotency", None).await;
        let repair = awaiting_approval_repair(&db, customer_id, "reject-idem").await;
        let request = OperationRequest {
            repair_id: repair.row.id,
            idempotency_key: "reject-idem".to_string(),
            actor_label: Some("Counter".to_string()),
            note: Some("Too expensive".to_string()),
        };

        db.reject_repair_estimate(&request).await.unwrap();
        db.reject_repair_estimate(&request).await.unwrap();

        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_operations WHERE repair_id = ? AND operation_type = 'reject_estimate'",
                repair.row.id
            )
            .await,
            1
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_status_history WHERE repair_id = ? AND new_status = 'estimate_rejected'",
                repair.row.id
            )
            .await,
            1
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_documents WHERE repair_id = ? AND snapshot_json LIKE '%estimate_rejection%'",
                repair.row.id
            )
            .await,
            1
        );

        let changed = OperationRequest {
            note: Some("Different rejection reason".to_string()),
            ..request
        };
        let err = db
            .reject_repair_estimate(&changed)
            .await
            .expect_err("conflict");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn reject_estimate_invalid_source_status_changes_nothing() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Reject Invalid", None).await;
        let repair = repair_in_status(&db, customer_id, "received", "reject-invalid").await;

        let err = db
            .reject_repair_estimate(&OperationRequest {
                repair_id: repair.row.id,
                idempotency_key: "reject-invalid".to_string(),
                actor_label: None,
                note: Some("Invalid".to_string()),
            })
            .await
            .expect_err("invalid state");

        assert_eq!(err.code, "invalid_state");
        let unchanged = db.get_repair(repair.row.id).await.unwrap();
        assert_eq!(unchanged.row.status, "received");
        assert!(unchanged.row.estimate_rejected_at.is_none());
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_estimate_revisions WHERE repair_id = ? AND status = 'draft'",
                repair.row.id
            )
            .await,
            1
        );
    }

    #[tokio::test]
    async fn reject_estimate_rolls_back_revision_and_repair_when_document_insert_fails() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Reject Rollback", None).await;
        let repair = awaiting_approval_repair(&db, customer_id, "reject-rollback").await;
        let revision = repair.row.current_estimate_revision.unwrap();
        sqlx::query(
            "INSERT INTO repair_documents \
             (repair_id, document_type, revision_number, snapshot_json, created_at) \
             VALUES (?, 'estimate', ?, '{\"documentType\":\"preexisting\"}', '2026-07-09T00:00:00Z')",
        )
        .bind(repair.row.id)
        .bind(revision)
        .execute(db.pool())
        .await
        .unwrap();

        let err = db
            .reject_repair_estimate(&OperationRequest {
                repair_id: repair.row.id,
                idempotency_key: "reject-rollback".to_string(),
                actor_label: None,
                note: Some("Force duplicate document".to_string()),
            })
            .await
            .expect_err("duplicate document rolls back");

        assert_eq!(err.code, "conflict");
        let row = db.get_repair(repair.row.id).await.unwrap();
        assert_eq!(row.row.status, "awaiting_approval");
        assert!(row.row.estimate_rejected_at.is_none());
        let revision_status: String = sqlx::query_scalar(
            "SELECT status FROM repair_estimate_revisions WHERE repair_id = ? AND revision_number = ?",
        )
        .bind(repair.row.id)
        .bind(revision)
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert_eq!(revision_status, "draft");
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_status_history WHERE repair_id = ? AND new_status = 'estimate_rejected'",
                repair.row.id
            )
            .await,
            0
        );
        assert_eq!(
            count_for(
                &db,
                "SELECT COUNT(*) FROM repair_operations WHERE repair_id = ? AND operation_type = 'reject_estimate'",
                repair.row.id
            )
            .await,
            0
        );
    }

    #[tokio::test]
    async fn status_only_estimate_rejected_update_is_rejected_by_terminal_check() {
        let (_dir, db) = fresh_db().await;
        let customer_id = customer(&db, "Reject Check", None).await;
        let repair = awaiting_approval_repair(&db, customer_id, "reject-check").await;

        let result =
            sqlx::query("UPDATE repair_jobs SET status = 'estimate_rejected' WHERE id = ?")
                .bind(repair.row.id)
                .execute(db.pool())
                .await;

        assert!(result.is_err());
        let row = db.get_repair(repair.row.id).await.unwrap();
        assert_eq!(row.row.status, "awaiting_approval");
        assert!(row.row.estimate_rejected_at.is_none());
    }

    // Phase 5A new tests
    #[tokio::test]
    async fn delivery_exact_payment_succeeds() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;

        make_repair_ready(&db, repair.row.id).await;
        let total = repair.estimates.last().unwrap().grand_total_minor;

        let quote = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: Some(total),
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .unwrap();
        assert!(quote.can_deliver);

        let d = db
            .deliver_repair(&DeliverRepairRequest {
                repair_id: repair.row.id,
                idempotency_key: "k1".into(),
                final_cash_amount_minor: Some(total),
                final_card_amount_minor: None,
                final_card_reference: None,
                credit_due_minor: None,
                cashier_label: None,
                actor_label: None,
                note: None,
            })
            .await
            .unwrap();
        assert_eq!(d.row.final_cash_card_paid_minor, Some(total));
        assert_eq!(d.row.final_change_due_minor, Some(0));
    }

    #[tokio::test]
    async fn delivery_advance_equals_total_no_final_tender() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;
        let total = repair.estimates.last().unwrap().grand_total_minor;

        db.record_repair_advance_payment(&RepairMoneyEventRequest {
            repair_id: repair.row.id,
            idempotency_key: "a1".into(),
            cash_amount_minor: Some(total),
            card_amount_minor: Some(0),
            card_reference: None,
            reason: None,
        })
        .await
        .unwrap();
        make_repair_ready(&db, repair.row.id).await;

        let quote = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .unwrap();
        assert!(quote.can_deliver);

        let d = db
            .deliver_repair(&DeliverRepairRequest {
                repair_id: repair.row.id,
                idempotency_key: "k1".into(),
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                final_card_reference: None,
                credit_due_minor: None,
                cashier_label: None,
                actor_label: None,
                note: None,
            })
            .await
            .unwrap();
        assert_eq!(d.row.final_cash_card_paid_minor, Some(total));
        assert_eq!(d.row.final_change_due_minor, Some(0));
        assert_eq!(d.net_cash_advance_minor, total);
    }

    #[tokio::test]
    async fn delivery_cash_overpayment_generates_change() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;
        let total = repair.estimates.last().unwrap().grand_total_minor;

        db.record_repair_advance_payment(&RepairMoneyEventRequest {
            repair_id: repair.row.id,
            idempotency_key: "a1".into(),
            cash_amount_minor: Some(total + 100),
            card_amount_minor: Some(0),
            card_reference: None,
            reason: None,
        })
        .await
        .unwrap();
        make_repair_ready(&db, repair.row.id).await;

        let quote = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .unwrap();
        assert_eq!(quote.change_due_minor, 100);
        assert!(quote.can_deliver);

        let d = db
            .deliver_repair(&DeliverRepairRequest {
                repair_id: repair.row.id,
                idempotency_key: "k1".into(),
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                final_card_reference: None,
                credit_due_minor: None,
                cashier_label: None,
                actor_label: None,
                note: None,
            })
            .await
            .unwrap();
        assert_eq!(d.row.final_change_due_minor, Some(100));
        assert_eq!(d.row.final_cash_card_paid_minor, Some(total + 100)); // Paid is retained advances + final tender
    }

    #[tokio::test]
    async fn delivery_card_overpayment_requires_refund() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;
        let total = repair.estimates.last().unwrap().grand_total_minor;

        db.record_repair_advance_payment(&RepairMoneyEventRequest {
            repair_id: repair.row.id,
            idempotency_key: "a1".into(),
            cash_amount_minor: Some(0),
            card_amount_minor: Some(total + 100),
            card_reference: Some("x".into()),
            reason: None,
        })
        .await
        .unwrap();
        make_repair_ready(&db, repair.row.id).await;

        let quote = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .unwrap();
        assert_eq!(quote.required_advance_card_refund_minor, 100);
        assert!(!quote.can_deliver);

        let err = db
            .deliver_repair(&DeliverRepairRequest {
                repair_id: repair.row.id,
                idempotency_key: "k1".into(),
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                final_card_reference: None,
                credit_due_minor: None,
                cashier_label: None,
                actor_label: None,
                note: None,
            })
            .await
            .expect_err("should reject");
        assert_eq!(err.code, "payment_mismatch");
    }

    #[tokio::test]
    async fn delivery_mixed_advance_cash_funds_excess() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;
        let total = repair.estimates.last().unwrap().grand_total_minor;

        let card_adv = total - 100;
        let cash_adv = 200;

        db.record_repair_advance_payment(&RepairMoneyEventRequest {
            repair_id: repair.row.id,
            idempotency_key: "a1".into(),
            cash_amount_minor: Some(cash_adv),
            card_amount_minor: Some(card_adv),
            card_reference: Some("x".into()),
            reason: None,
        })
        .await
        .unwrap();
        make_repair_ready(&db, repair.row.id).await;

        let quote = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .unwrap();
        assert_eq!(quote.required_advance_card_refund_minor, 0);
        assert_eq!(quote.change_due_minor, 100);
        assert!(quote.can_deliver);
    }

    #[tokio::test]
    async fn delivery_idempotent_retry_returns_original() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;
        let total = repair.estimates.last().unwrap().grand_total_minor;
        make_repair_ready(&db, repair.row.id).await;

        let req = DeliverRepairRequest {
            repair_id: repair.row.id,
            idempotency_key: "k_idemp".into(),
            final_cash_amount_minor: Some(total),
            final_card_amount_minor: None,
            final_card_reference: None,
            credit_due_minor: None,
            cashier_label: None,
            actor_label: None,
            note: None,
        };

        let d1 = db.deliver_repair(&req).await.unwrap();
        let d2 = db.deliver_repair(&req).await.unwrap();
        assert_eq!(d1.row.id, d2.row.id);

        let req2 = DeliverRepairRequest {
            repair_id: repair.row.id,
            idempotency_key: "k_idemp".into(),
            final_cash_amount_minor: Some(total + 100),
            final_card_amount_minor: None,
            final_card_reference: None,
            credit_due_minor: None,
            cashier_label: None,
            actor_label: None,
            note: None,
        };
        db.deliver_repair(&req2).await.expect_err("should conflict");
    }

    #[tokio::test]
    async fn payment_breakdown_fails_safely_on_excess_refund() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;

        let mut tx = db.pool().begin().await.unwrap();
        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 1,
                event_type: "advance_payment",
                stage: "advance",
                cash: 100,
                card: 0,
                card_reference: None,
                reason: None,
            },
        )
        .await
        .unwrap();

        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 2,
                event_type: "advance_refund",
                stage: "advance",
                cash: 200,
                card: 0,
                card_reference: None,
                reason: None,
            },
        )
        .await
        .unwrap();

        tx.commit().await.unwrap();

        let err = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .expect_err("should fail due to excess refund");

        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn payment_breakdown_fails_safely_on_excess_card_refund() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;

        let mut tx = db.pool().begin().await.unwrap();
        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 1,
                event_type: "advance_payment",
                stage: "advance",
                cash: 0,
                card: 100,
                card_reference: Some("ref"),
                reason: None,
            },
        )
        .await
        .unwrap();

        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 2,
                event_type: "advance_refund",
                stage: "advance",
                cash: 0,
                card: 200,
                card_reference: Some("ref"),
                reason: None,
            },
        )
        .await
        .unwrap();

        tx.commit().await.unwrap();

        let err = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .expect_err("should fail due to excess refund");

        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn payment_breakdown_exact_refund_returns_zero() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;

        let mut tx = db.pool().begin().await.unwrap();
        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 1,
                event_type: "advance_payment",
                stage: "advance",
                cash: 100,
                card: 100,
                card_reference: Some("ref"),
                reason: None,
            },
        )
        .await
        .unwrap();

        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 2,
                event_type: "advance_refund",
                stage: "advance",
                cash: 100,
                card: 100,
                card_reference: Some("ref"),
                reason: None,
            },
        )
        .await
        .unwrap();

        tx.commit().await.unwrap();

        let quote = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .unwrap();

        assert_eq!(quote.net_cash_advance_minor, 0);
        assert_eq!(quote.net_card_advance_minor, 0);
    }

    #[tokio::test]
    async fn payment_breakdown_valid_aggregation_remains_unchanged() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;

        let mut tx = db.pool().begin().await.unwrap();
        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 1,
                event_type: "advance_payment",
                stage: "advance",
                cash: 200,
                card: 300,
                card_reference: Some("ref"),
                reason: None,
            },
        )
        .await
        .unwrap();

        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 2,
                event_type: "advance_refund",
                stage: "advance",
                cash: 50,
                card: 100,
                card_reference: Some("ref"),
                reason: None,
            },
        )
        .await
        .unwrap();

        tx.commit().await.unwrap();

        let quote = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: None,
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .unwrap();

        assert_eq!(quote.net_cash_advance_minor, 150);
        assert_eq!(quote.net_card_advance_minor, 200);
    }

    #[tokio::test]
    async fn addition_overflow_fails_safely_rather_than_saturating() {
        let (_dir, db) = fresh_db().await;
        let c_id = customer(&db, "Test", None).await;
        let repair = repair_with_estimate(&db, c_id).await;

        let mut tx = db.pool().begin().await.unwrap();
        db.insert_payment_event(
            &mut tx,
            PaymentEventInsert {
                repair_id: repair.row.id,
                operation_id: 1,
                event_type: "advance_payment",
                stage: "advance",
                cash: i64::MAX,
                card: 0,
                card_reference: None,
                reason: None,
            },
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();

        let err = db
            .quote_repair_settlement(&RepairSettlementQuoteRequest {
                repair_id: repair.row.id,
                final_cash_amount_minor: Some(1),
                final_card_amount_minor: None,
                credit_due_minor: None,
            })
            .await
            .expect_err("overflow should return validation error");

        assert_eq!(err.code, "validation_error");
    }
}
