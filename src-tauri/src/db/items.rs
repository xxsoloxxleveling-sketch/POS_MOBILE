//! Inventory item access: item master data, compatibility mappings, manual
//! stock adjustments, movement history, and inventory summary metrics.
//!
//! Rust owns every authoritative write. Item creation and updates run inside a
//! single transaction so an item and its compatibility rows are always
//! consistent. Stock never changes through the ordinary update path: only
//! `adjust_item_stock` (and, later, purchasing/sales) may move stock, and every
//! move both updates `items.on_hand_quantity` and appends a `stock_movements`
//! row in the same transaction. Money stays in integer minor units throughout.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use sqlx::{FromRow, QueryBuilder, Sqlite};

use super::support::{map_read_error, map_write_error};
use super::Database;
use crate::error::{AppError, AppResult};

/// UTC ISO-8601 timestamp expression, seconds precision, shared by every write.
const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

/// Full item column list, in a stable order shared by item reads.
const ITEM_COLUMNS: &str = "id, sku, barcode, name, normalized_name, brand_id, category_id, \
     part_type_id, primary_supplier_id, description, image_path, sale_price_minor, \
     average_cost_minor, on_hand_quantity, reorder_threshold, track_stock, is_service, \
     is_active, created_at, updated_at, archived_at";

/// Stock-movement column list, in a stable order shared by movement reads.
const MOVEMENT_COLUMNS: &str = "id, item_id, quantity_delta, movement_type, source_type, \
     source_id, unit_cost_minor, note, actor_id, created_at";

/// SQL `CASE` mapping an item to its stock status label.
const STOCK_STATUS_EXPR: &str = "CASE \
     WHEN i.is_service = 1 OR i.track_stock = 0 THEN 'non_stock' \
     WHEN i.on_hand_quantity <= 0 THEN 'out_of_stock' \
     WHEN i.on_hand_quantity <= i.reorder_threshold THEN 'low' \
     ELSE 'healthy' END";

/// Persisted item master record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: i64,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub normalized_name: String,
    pub brand_id: Option<i64>,
    pub category_id: i64,
    pub part_type_id: Option<i64>,
    pub primary_supplier_id: Option<i64>,
    pub description: Option<String>,
    pub image_path: Option<String>,
    pub sale_price_minor: i64,
    pub average_cost_minor: i64,
    pub on_hand_quantity: i64,
    pub reorder_threshold: i64,
    pub track_stock: bool,
    pub is_service: bool,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
}

/// An item plus its compatible device-model ids.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDetail {
    #[serde(flatten)]
    pub item: Item,
    pub compatible_device_model_ids: Vec<i64>,
}

/// A row in the inventory list: item essentials plus resolved reference names
/// and a computed stock status.
#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ItemListRow {
    pub id: i64,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub brand_id: Option<i64>,
    pub brand_name: Option<String>,
    pub category_id: i64,
    pub category_name: String,
    pub part_type_id: Option<i64>,
    pub part_type_name: Option<String>,
    pub primary_supplier_id: Option<i64>,
    pub sale_price_minor: i64,
    pub average_cost_minor: i64,
    pub on_hand_quantity: i64,
    pub reorder_threshold: i64,
    pub track_stock: bool,
    pub is_service: bool,
    pub is_active: bool,
    pub archived_at: Option<String>,
    pub stock_status: String,
}

/// An auditable stock movement ledger row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: i64,
    pub item_id: i64,
    pub quantity_delta: i64,
    pub movement_type: String,
    pub source_type: Option<String>,
    pub source_id: Option<i64>,
    pub unit_cost_minor: Option<i64>,
    pub note: Option<String>,
    pub actor_id: Option<i64>,
    pub created_at: String,
}

/// Result of a manual stock adjustment: confirmed balance plus the ledger row.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockAdjustmentResult {
    pub item_id: i64,
    pub on_hand_quantity: i64,
    pub movement: StockMovement,
}

/// Inventory summary metrics, all monetary fields in integer minor units.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct InventorySummary {
    pub total_skus: i64,
    pub active_skus: i64,
    pub archived_skus: i64,
    pub total_tracked_units: i64,
    pub inventory_value_cost_minor: i64,
    pub inventory_value_sale_minor: i64,
    pub low_stock_count: i64,
    pub out_of_stock_count: i64,
}

/// A page of inventory list rows plus the total matching count.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemPage {
    pub items: Vec<ItemListRow>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

/// Create payload for an item, including opening stock and compatibility.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateItemRequest {
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub brand_id: Option<i64>,
    pub category_id: i64,
    pub part_type_id: Option<i64>,
    pub primary_supplier_id: Option<i64>,
    pub description: Option<String>,
    pub image_path: Option<String>,
    pub sale_price_minor: i64,
    pub average_cost_minor: i64,
    pub reorder_threshold: i64,
    #[serde(default = "default_true")]
    pub track_stock: bool,
    #[serde(default)]
    pub is_service: bool,
    #[serde(default)]
    pub opening_stock: i64,
    #[serde(default)]
    pub compatible_device_model_ids: Vec<i64>,
}

/// Update payload for an item. Stock is intentionally absent: it may only change
/// through `adjust_item_stock`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateItemRequest {
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub brand_id: Option<i64>,
    pub category_id: i64,
    pub part_type_id: Option<i64>,
    pub primary_supplier_id: Option<i64>,
    pub description: Option<String>,
    pub image_path: Option<String>,
    pub sale_price_minor: i64,
    pub average_cost_minor: i64,
    pub reorder_threshold: i64,
    #[serde(default = "default_true")]
    pub track_stock: bool,
    #[serde(default)]
    pub is_service: bool,
    #[serde(default)]
    pub compatible_device_model_ids: Vec<i64>,
}

fn default_true() -> bool {
    true
}

/// Which archive state to include in an inventory list.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemStatusFilter {
    Active,
    Archived,
    All,
}

/// Stock-status filter for an inventory list.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StockStatusFilter {
    Healthy,
    Low,
    OutOfStock,
}

/// Search, filter, and pagination controls for the inventory list.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemListParams {
    pub search: Option<String>,
    pub brand_id: Option<i64>,
    pub category_id: Option<i64>,
    pub part_type_id: Option<i64>,
    pub supplier_id: Option<i64>,
    pub status: Option<ItemStatusFilter>,
    pub stock_status: Option<StockStatusFilter>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

impl ItemListParams {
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
            .map(|s| super::support::like_pattern(&super::support::normalize_name(s)))
    }
}

/// Filter/pagination for stock-movement history.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovementHistoryParams {
    pub movement_type: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// A page of stock-movement rows plus the total matching count.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovementPage {
    pub items: Vec<StockMovement>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

/// Allowed manual stock-adjustment reasons; each maps to a movement type and
/// constrains the sign of the delta.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdjustmentReason {
    ManualIncrease,
    ManualDecrease,
    Correction,
    Damage,
    InternalUse,
}

impl AdjustmentReason {
    fn movement_type(self) -> &'static str {
        match self {
            AdjustmentReason::ManualIncrease => "manual_increase",
            AdjustmentReason::ManualDecrease => "manual_decrease",
            AdjustmentReason::Correction => "correction",
            AdjustmentReason::Damage => "damage",
            AdjustmentReason::InternalUse => "internal_use",
        }
    }

    /// Reject a delta whose sign does not match the reason. A zero delta is
    /// rejected earlier for every reason.
    fn validate_delta(self, delta: i64) -> AppResult<()> {
        let ok = match self {
            AdjustmentReason::ManualIncrease => delta > 0,
            AdjustmentReason::ManualDecrease
            | AdjustmentReason::Damage
            | AdjustmentReason::InternalUse => delta < 0,
            AdjustmentReason::Correction => delta != 0,
        };
        if ok {
            Ok(())
        } else {
            Err(AppError::validation())
        }
    }
}

/// Request to adjust a single item's stock.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustStockRequest {
    pub item_id: i64,
    pub quantity_delta: i64,
    pub reason: AdjustmentReason,
    pub note: Option<String>,
}

/// Normalized, validated item master fields ready to bind.
struct ValidatedItem {
    sku: String,
    barcode: Option<String>,
    name: String,
    normalized_name: String,
    brand_id: Option<i64>,
    category_id: i64,
    part_type_id: Option<i64>,
    primary_supplier_id: Option<i64>,
    description: Option<String>,
    image_path: Option<String>,
    sale_price_minor: i64,
    average_cost_minor: i64,
    reorder_threshold: i64,
    track_stock: bool,
    is_service: bool,
    compatible_device_model_ids: Vec<i64>,
}

/// Shared field-level validation for create and update payloads.
#[allow(clippy::too_many_arguments)]
fn validate_item_fields(
    sku: &str,
    barcode: Option<&str>,
    name: &str,
    brand_id: Option<i64>,
    category_id: i64,
    part_type_id: Option<i64>,
    primary_supplier_id: Option<i64>,
    description: Option<&str>,
    image_path: Option<&str>,
    sale_price_minor: i64,
    average_cost_minor: i64,
    reorder_threshold: i64,
    track_stock: bool,
    is_service: bool,
    compatible_device_model_ids: &[i64],
) -> AppResult<ValidatedItem> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation());
    }
    let normalized_name = super::support::normalize_name(&name);
    if normalized_name.is_empty() {
        return Err(AppError::validation());
    }

    let sku = sku.trim().to_string();
    if sku.is_empty() {
        return Err(AppError::validation());
    }

    if sale_price_minor < 0 || average_cost_minor < 0 || reorder_threshold < 0 {
        return Err(AppError::validation());
    }

    // Reject duplicate compatibility ids before touching the database.
    let mut seen = HashSet::new();
    for id in compatible_device_model_ids {
        if !seen.insert(*id) {
            return Err(AppError::validation());
        }
    }

    Ok(ValidatedItem {
        sku,
        barcode: super::support::trimmed_optional(barcode),
        name,
        normalized_name,
        brand_id,
        category_id,
        part_type_id,
        primary_supplier_id,
        description: super::support::trimmed_optional(description),
        image_path: super::support::trimmed_optional(image_path),
        sale_price_minor,
        average_cost_minor,
        reorder_threshold,
        track_stock,
        is_service,
        compatible_device_model_ids: compatible_device_model_ids.to_vec(),
    })
}

/// Confirm a referenced row exists, mapping a missing row to `not_found`. The
/// table name is always a hardcoded identifier, never user input.
async fn require_exists<'e, E>(executor: E, table: &'static str, id: i64) -> AppResult<()>
where
    E: sqlx::Executor<'e, Database = Sqlite>,
{
    let sql = format!("SELECT 1 FROM {table} WHERE id = ?");
    let found: Option<i64> = sqlx::query_scalar(&sql)
        .bind(id)
        .fetch_optional(executor)
        .await
        .map_err(|e| map_read_error(table, e))?;
    found.map(|_| ()).ok_or_else(AppError::not_found)
}

impl Database {
    /// Validate every reference on a validated item within the given transaction.
    async fn validate_item_references(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        v: &ValidatedItem,
    ) -> AppResult<()> {
        require_exists(&mut **tx, "categories", v.category_id).await?;
        if let Some(id) = v.brand_id {
            require_exists(&mut **tx, "brands", id).await?;
        }
        if let Some(id) = v.part_type_id {
            require_exists(&mut **tx, "part_types", id).await?;
        }
        if let Some(id) = v.primary_supplier_id {
            require_exists(&mut **tx, "suppliers", id).await?;
        }
        for id in &v.compatible_device_model_ids {
            require_exists(&mut **tx, "device_models", *id).await?;
        }
        Ok(())
    }

    /// Insert compatibility rows for an item within the transaction.
    async fn insert_compatibility(
        &self,
        tx: &mut sqlx::Transaction<'_, Sqlite>,
        item_id: i64,
        device_model_ids: &[i64],
    ) -> AppResult<()> {
        for device_model_id in device_model_ids {
            sqlx::query(&format!(
                "INSERT INTO item_compatibility (item_id, device_model_id, created_at) \
                 VALUES (?, ?, {NOW})",
            ))
            .bind(item_id)
            .bind(device_model_id)
            .execute(&mut **tx)
            .await
            .map_err(|e| map_write_error("item_compatibility", e))?;
        }
        Ok(())
    }

    /// Read the compatible device-model ids for an item, newest binding last.
    async fn compatibility_ids<'e, E>(&self, executor: E, item_id: i64) -> AppResult<Vec<i64>>
    where
        E: sqlx::Executor<'e, Database = Sqlite>,
    {
        sqlx::query_scalar(
            "SELECT device_model_id FROM item_compatibility \
             WHERE item_id = ? ORDER BY device_model_id ASC",
        )
        .bind(item_id)
        .fetch_all(executor)
        .await
        .map_err(|e| map_read_error("item_compatibility", e))
    }

    /// Fetch a single item master row, or `not_found`.
    async fn fetch_item(&self, id: i64) -> AppResult<Item> {
        let sql = format!("SELECT {ITEM_COLUMNS} FROM items WHERE id = ?");
        sqlx::query_as::<_, Item>(&sql)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_read_error("items", e))?
            .ok_or_else(AppError::not_found)
    }

    /// Fetch an item together with its compatibility mappings.
    pub async fn get_item(&self, id: i64) -> AppResult<ItemDetail> {
        let item = self.fetch_item(id).await?;
        let compatible_device_model_ids = self.compatibility_ids(self.pool(), id).await?;
        Ok(ItemDetail {
            item,
            compatible_device_model_ids,
        })
    }

    /// Create an item and its compatibility and opening-stock records atomically.
    pub async fn create_item(&self, request: &CreateItemRequest) -> AppResult<ItemDetail> {
        let v = validate_item_fields(
            &request.sku,
            request.barcode.as_deref(),
            &request.name,
            request.brand_id,
            request.category_id,
            request.part_type_id,
            request.primary_supplier_id,
            request.description.as_deref(),
            request.image_path.as_deref(),
            request.sale_price_minor,
            request.average_cost_minor,
            request.reorder_threshold,
            request.track_stock,
            request.is_service,
            &request.compatible_device_model_ids,
        )?;

        // Opening stock only applies to tracked, non-service items and cannot be
        // negative; a nonzero opening on an untracked/service item is invalid.
        let opening = request.opening_stock;
        if opening < 0 {
            return Err(AppError::validation());
        }
        if opening != 0 && (v.is_service || !v.track_stock) {
            return Err(AppError::validation());
        }

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;

        self.validate_item_references(&mut tx, &v).await?;

        let insert_sql = format!(
            "INSERT INTO items \
             (sku, barcode, name, normalized_name, brand_id, category_id, part_type_id, \
              primary_supplier_id, description, image_path, sale_price_minor, average_cost_minor, \
              on_hand_quantity, reorder_threshold, track_stock, is_service, is_active, \
              created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, {NOW}, {NOW}) \
             RETURNING id",
        );
        let item_id: i64 = sqlx::query_scalar(&insert_sql)
            .bind(&v.sku)
            .bind(&v.barcode)
            .bind(&v.name)
            .bind(&v.normalized_name)
            .bind(v.brand_id)
            .bind(v.category_id)
            .bind(v.part_type_id)
            .bind(v.primary_supplier_id)
            .bind(&v.description)
            .bind(&v.image_path)
            .bind(v.sale_price_minor)
            .bind(v.average_cost_minor)
            .bind(opening)
            .bind(v.reorder_threshold)
            .bind(i64::from(v.track_stock))
            .bind(i64::from(v.is_service))
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_write_error("items", e))?;

        self.insert_compatibility(&mut tx, item_id, &v.compatible_device_model_ids)
            .await?;

        // Record the opening balance in the ledger so on_hand and history agree.
        if opening != 0 {
            sqlx::query(&format!(
                "INSERT INTO stock_movements \
                 (item_id, quantity_delta, movement_type, unit_cost_minor, note, created_at) \
                 VALUES (?, ?, 'opening_balance', ?, ?, {NOW})",
            ))
            .bind(item_id)
            .bind(opening)
            .bind(v.average_cost_minor)
            .bind(Option::<String>::None)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("stock_movements", e))?;
        }

        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_item(item_id).await
    }

    /// Update item master data and replace compatibility mappings atomically.
    /// Stock is never touched here.
    pub async fn update_item(&self, id: i64, request: &UpdateItemRequest) -> AppResult<ItemDetail> {
        let v = validate_item_fields(
            &request.sku,
            request.barcode.as_deref(),
            &request.name,
            request.brand_id,
            request.category_id,
            request.part_type_id,
            request.primary_supplier_id,
            request.description.as_deref(),
            request.image_path.as_deref(),
            request.sale_price_minor,
            request.average_cost_minor,
            request.reorder_threshold,
            request.track_stock,
            request.is_service,
            &request.compatible_device_model_ids,
        )?;

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;

        require_exists(&mut *tx, "items", id).await?;
        self.validate_item_references(&mut tx, &v).await?;

        let update_sql = format!(
            "UPDATE items SET sku = ?, barcode = ?, name = ?, normalized_name = ?, \
             brand_id = ?, category_id = ?, part_type_id = ?, primary_supplier_id = ?, \
             description = ?, image_path = ?, sale_price_minor = ?, average_cost_minor = ?, \
             reorder_threshold = ?, track_stock = ?, is_service = ?, updated_at = {NOW} \
             WHERE id = ?",
        );
        sqlx::query(&update_sql)
            .bind(&v.sku)
            .bind(&v.barcode)
            .bind(&v.name)
            .bind(&v.normalized_name)
            .bind(v.brand_id)
            .bind(v.category_id)
            .bind(v.part_type_id)
            .bind(v.primary_supplier_id)
            .bind(&v.description)
            .bind(&v.image_path)
            .bind(v.sale_price_minor)
            .bind(v.average_cost_minor)
            .bind(v.reorder_threshold)
            .bind(i64::from(v.track_stock))
            .bind(i64::from(v.is_service))
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("items", e))?;

        // Replace compatibility mappings wholesale within the same transaction.
        sqlx::query("DELETE FROM item_compatibility WHERE item_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("item_compatibility", e))?;
        self.insert_compatibility(&mut tx, id, &v.compatible_device_model_ids)
            .await?;

        tx.commit().await.map_err(|_| AppError::internal())?;
        self.get_item(id).await
    }

    /// Archive an item: keep stock and history, hide it from active use.
    pub async fn archive_item(&self, id: i64) -> AppResult<ItemDetail> {
        let sql = format!(
            "UPDATE items SET is_active = 0, archived_at = {NOW}, updated_at = {NOW} \
             WHERE id = ? RETURNING id",
        );
        let updated: Option<i64> = sqlx::query_scalar(&sql)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error("items", e))?;
        updated.ok_or_else(AppError::not_found)?;
        self.get_item(id).await
    }

    /// Reactivate an archived item. Global SKU/barcode uniqueness continues to
    /// hold, so reactivation cannot introduce a duplicate.
    pub async fn reactivate_item(&self, id: i64) -> AppResult<ItemDetail> {
        let sql = format!(
            "UPDATE items SET is_active = 1, archived_at = NULL, updated_at = {NOW} \
             WHERE id = ? RETURNING id",
        );
        let updated: Option<i64> = sqlx::query_scalar(&sql)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error("items", e))?;
        updated.ok_or_else(AppError::not_found)?;
        self.get_item(id).await
    }

    /// Apply a manual stock adjustment: validate sign, re-read the item, update
    /// the balance, and append a movement — all in one transaction.
    pub async fn adjust_item_stock(
        &self,
        request: &AdjustStockRequest,
    ) -> AppResult<StockAdjustmentResult> {
        if request.quantity_delta == 0 {
            return Err(AppError::validation());
        }
        request.reason.validate_delta(request.quantity_delta)?;
        let note = super::support::trimmed_optional(request.note.as_deref());

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;

        // Re-read the item inside the transaction so the balance is current.
        let row: Option<(i64, i64, i64)> = sqlx::query_as(
            "SELECT on_hand_quantity, track_stock, is_service FROM items WHERE id = ?",
        )
        .bind(request.item_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_read_error("items", e))?;
        let (on_hand, track_stock, is_service) = row.ok_or_else(AppError::not_found)?;

        // Manual adjustments only apply to tracked, non-service items.
        if is_service == 1 || track_stock == 0 {
            return Err(AppError::validation());
        }

        let new_quantity = on_hand + request.quantity_delta;
        if new_quantity < 0 {
            return Err(AppError::validation());
        }

        sqlx::query(&format!(
            "UPDATE items SET on_hand_quantity = ?, updated_at = {NOW} WHERE id = ?",
        ))
        .bind(new_quantity)
        .bind(request.item_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("items", e))?;

        let movement_sql = format!(
            "INSERT INTO stock_movements \
             (item_id, quantity_delta, movement_type, note, created_at) \
             VALUES (?, ?, ?, ?, {NOW}) RETURNING {MOVEMENT_COLUMNS}",
        );
        let movement = sqlx::query_as::<_, StockMovement>(&movement_sql)
            .bind(request.item_id)
            .bind(request.quantity_delta)
            .bind(request.reason.movement_type())
            .bind(&note)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_write_error("stock_movements", e))?;

        tx.commit().await.map_err(|_| AppError::internal())?;

        Ok(StockAdjustmentResult {
            item_id: request.item_id,
            on_hand_quantity: new_quantity,
            movement,
        })
    }

    /// List an item's stock movements, newest first, with an optional type filter.
    pub async fn list_item_stock_movements(
        &self,
        item_id: Option<i64>,
        params: &MovementHistoryParams,
    ) -> AppResult<MovementPage> {
        let limit = params
            .limit
            .unwrap_or(super::support::DEFAULT_PAGE_SIZE)
            .clamp(1, super::support::MAX_PAGE_SIZE);
        let offset = params.offset.unwrap_or(0).max(0);

        let mut qb_items = sqlx::QueryBuilder::<'_, Sqlite>::new(format!(
            "SELECT {MOVEMENT_COLUMNS} FROM stock_movements"
        ));
        let mut qb_count =
            sqlx::QueryBuilder::<'_, Sqlite>::new("SELECT COUNT(*) FROM stock_movements");

        let mut has_clause = false;

        if let Some(id) = item_id {
            qb_items.push(" WHERE item_id = ").push_bind(id);
            qb_count.push(" WHERE item_id = ").push_bind(id);
            has_clause = true;
        }

        if let Some(movement_type) = params
            .movement_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let prefix = if has_clause { " AND " } else { " WHERE " };
            qb_items
                .push(prefix)
                .push("movement_type = ")
                .push_bind(movement_type);
            qb_count
                .push(prefix)
                .push("movement_type = ")
                .push_bind(movement_type);
            has_clause = true;
        }

        if let Some(ref date_from) = params.date_from {
            let prefix = if has_clause { " AND " } else { " WHERE " };
            let from_ts = format!("{}T00:00:00Z", date_from);
            qb_items
                .push(prefix)
                .push("created_at >= ")
                .push_bind(from_ts.clone());
            qb_count
                .push(prefix)
                .push("created_at >= ")
                .push_bind(from_ts);
            has_clause = true;
        }

        if let Some(ref date_to) = params.date_to {
            let prefix = if has_clause { " AND " } else { " WHERE " };
            let to_ts = format!("{}T23:59:59Z", date_to);
            qb_items
                .push(prefix)
                .push("created_at <= ")
                .push_bind(to_ts.clone());
            qb_count
                .push(prefix)
                .push("created_at <= ")
                .push_bind(to_ts);
        }

        qb_items
            .push(" ORDER BY created_at DESC, id DESC LIMIT ")
            .push_bind(limit);
        qb_items.push(" OFFSET ").push_bind(offset);

        let items = qb_items
            .build_query_as::<StockMovement>()
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("stock_movements", e))?;

        let total: i64 = qb_count
            .build_query_scalar()
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("stock_movements", e))?;

        Ok(MovementPage {
            items,
            total,
            limit,
            offset,
        })
    }

    /// List inventory rows with search, filters, sorting, and pagination.
    pub async fn list_items(&self, params: &ItemListParams) -> AppResult<ItemPage> {
        let limit = params.effective_limit();
        let offset = params.effective_offset();
        let pattern = params.search_pattern();

        let mut list = QueryBuilder::<Sqlite>::new(format!(
            "SELECT i.id, i.sku, i.barcode, i.name, i.brand_id, b.name AS brand_name, \
             i.category_id, c.name AS category_name, i.part_type_id, p.name AS part_type_name, \
             i.primary_supplier_id, i.sale_price_minor, i.average_cost_minor, \
             i.on_hand_quantity, i.reorder_threshold, i.track_stock, i.is_service, i.is_active, \
             i.archived_at, {STOCK_STATUS_EXPR} AS stock_status \
             FROM items i \
             LEFT JOIN brands b ON b.id = i.brand_id \
             JOIN categories c ON c.id = i.category_id \
             LEFT JOIN part_types p ON p.id = i.part_type_id",
        ));
        push_item_where(&mut list, params, pattern.as_deref());
        list.push(" ORDER BY i.normalized_name ASC, i.id ASC LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset);
        let items = list
            .build_query_as::<ItemListRow>()
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("items", e))?;

        let mut count = QueryBuilder::<Sqlite>::new(
            "SELECT COUNT(*) FROM items i \
             LEFT JOIN brands b ON b.id = i.brand_id \
             JOIN categories c ON c.id = i.category_id \
             LEFT JOIN part_types p ON p.id = i.part_type_id",
        );
        push_item_where(&mut count, params, pattern.as_deref());
        let total: i64 = count
            .build_query_scalar()
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("items", e))?;

        Ok(ItemPage {
            items,
            total,
            limit,
            offset,
        })
    }

    /// Compute inventory summary metrics with authoritative SQL aggregation.
    /// Value/unit/low/out figures cover active items; SKU counts cover all rows.
    pub async fn get_inventory_summary(&self) -> AppResult<InventorySummary> {
        let sql = "SELECT \
             COUNT(*) AS total_skus, \
             COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active_skus, \
             COALESCE(SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END), 0) AS archived_skus, \
             COALESCE(SUM(CASE WHEN is_active = 1 AND is_service = 0 AND track_stock = 1 \
                 THEN on_hand_quantity ELSE 0 END), 0) AS total_tracked_units, \
             COALESCE(SUM(CASE WHEN is_active = 1 AND is_service = 0 AND track_stock = 1 \
                 THEN on_hand_quantity * average_cost_minor ELSE 0 END), 0) \
                 AS inventory_value_cost_minor, \
             COALESCE(SUM(CASE WHEN is_active = 1 AND is_service = 0 AND track_stock = 1 \
                 THEN on_hand_quantity * sale_price_minor ELSE 0 END), 0) \
                 AS inventory_value_sale_minor, \
             COALESCE(SUM(CASE WHEN is_active = 1 AND is_service = 0 AND track_stock = 1 \
                 AND on_hand_quantity > 0 AND on_hand_quantity <= reorder_threshold \
                 THEN 1 ELSE 0 END), 0) AS low_stock_count, \
             COALESCE(SUM(CASE WHEN is_active = 1 AND is_service = 0 AND track_stock = 1 \
                 AND on_hand_quantity <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count \
             FROM items";
        sqlx::query_as::<_, InventorySummary>(sql)
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("items", e))
    }
}

/// Append the shared inventory-list WHERE clause to a query builder. Used by
/// both the row query and the count query so they always match. Every dynamic
/// value is bound; only hardcoded SQL fragments are pushed as text.
fn push_item_where(qb: &mut QueryBuilder<'_, Sqlite>, p: &ItemListParams, pattern: Option<&str>) {
    qb.push(" WHERE 1 = 1");

    match p.status.unwrap_or(ItemStatusFilter::Active) {
        ItemStatusFilter::Active => {
            qb.push(" AND i.is_active = 1");
        }
        ItemStatusFilter::Archived => {
            qb.push(" AND i.is_active = 0");
        }
        ItemStatusFilter::All => {}
    }

    if let Some(brand_id) = p.brand_id {
        qb.push(" AND i.brand_id = ").push_bind(brand_id);
    }
    if let Some(category_id) = p.category_id {
        qb.push(" AND i.category_id = ").push_bind(category_id);
    }
    if let Some(part_type_id) = p.part_type_id {
        qb.push(" AND i.part_type_id = ").push_bind(part_type_id);
    }
    if let Some(supplier_id) = p.supplier_id {
        qb.push(" AND i.primary_supplier_id = ")
            .push_bind(supplier_id);
    }

    if let Some(stock_status) = p.stock_status {
        match stock_status {
            StockStatusFilter::OutOfStock => {
                qb.push(" AND i.is_service = 0 AND i.track_stock = 1 AND i.on_hand_quantity <= 0");
            }
            StockStatusFilter::Low => {
                qb.push(
                    " AND i.is_service = 0 AND i.track_stock = 1 \
                     AND i.on_hand_quantity > 0 AND i.on_hand_quantity <= i.reorder_threshold",
                );
            }
            StockStatusFilter::Healthy => {
                qb.push(
                    " AND i.is_service = 0 AND i.track_stock = 1 \
                     AND i.on_hand_quantity > i.reorder_threshold",
                );
            }
        }
    }

    if let Some(pat) = pattern {
        qb.push(" AND (i.normalized_name LIKE ")
            .push_bind(pat.to_string())
            .push(" ESCAPE '\\'");
        qb.push(" OR LOWER(i.sku) LIKE ")
            .push_bind(pat.to_string())
            .push(" ESCAPE '\\'");
        qb.push(" OR LOWER(IFNULL(i.barcode, '')) LIKE ")
            .push_bind(pat.to_string())
            .push(" ESCAPE '\\'");
        qb.push(" OR IFNULL(b.normalized_name, '') LIKE ")
            .push_bind(pat.to_string())
            .push(" ESCAPE '\\'");
        qb.push(" OR c.normalized_name LIKE ")
            .push_bind(pat.to_string())
            .push(" ESCAPE '\\'");
        qb.push(" OR IFNULL(p.normalized_name, '') LIKE ")
            .push_bind(pat.to_string())
            .push(" ESCAPE '\\'");
        qb.push(
            " OR EXISTS (SELECT 1 FROM item_compatibility ic \
             JOIN device_models dm ON dm.id = ic.device_model_id \
             WHERE ic.item_id = i.id AND dm.normalized_name LIKE ",
        )
        .push_bind(pat.to_string())
        .push(" ESCAPE '\\')");
        qb.push(")");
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

    /// A brand id and category id, the minimum references an item needs.
    async fn seed_refs(db: &Database) -> (i64, i64) {
        use crate::db::reference_data::ReferenceNameRequest;
        let brand = db
            .create_brand(&ReferenceNameRequest {
                name: "Samsung".to_string(),
            })
            .await
            .unwrap();
        let category = db
            .create_category(&ReferenceNameRequest {
                name: "Chargers".to_string(),
            })
            .await
            .unwrap();
        (brand.id, category.id)
    }

    fn base_create(sku: &str, category_id: i64) -> CreateItemRequest {
        CreateItemRequest {
            sku: sku.to_string(),
            barcode: None,
            name: "USB-C Cable".to_string(),
            brand_id: None,
            category_id,
            part_type_id: None,
            primary_supplier_id: None,
            description: None,
            image_path: None,
            sale_price_minor: 1500,
            average_cost_minor: 800,
            reorder_threshold: 5,
            track_stock: true,
            is_service: false,
            opening_stock: 0,
            compatible_device_model_ids: Vec::new(),
        }
    }

    fn base_update(sku: &str, category_id: i64) -> UpdateItemRequest {
        UpdateItemRequest {
            sku: sku.to_string(),
            barcode: None,
            name: "USB-C Cable".to_string(),
            brand_id: None,
            category_id,
            part_type_id: None,
            primary_supplier_id: None,
            description: None,
            image_path: None,
            sale_price_minor: 1500,
            average_cost_minor: 800,
            reorder_threshold: 5,
            track_stock: true,
            is_service: false,
            compatible_device_model_ids: Vec::new(),
        }
    }

    async fn make_device_model(db: &Database, brand_id: i64, name: &str) -> i64 {
        use crate::db::reference_data::CreateDeviceModelRequest;
        db.create_device_model(&CreateDeviceModelRequest {
            brand_id,
            name: name.to_string(),
            model_code: None,
        })
        .await
        .unwrap()
        .id
    }

    // ---- Create -----------------------------------------------------------

    #[tokio::test]
    async fn create_basic_item() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let detail = db
            .create_item(&base_create("SKU-1", cat))
            .await
            .expect("create");
        assert_eq!(detail.item.sku, "SKU-1");
        assert_eq!(detail.item.normalized_name, "usb-c cable");
        assert_eq!(detail.item.on_hand_quantity, 0);
        assert!(detail.item.is_active);
        assert!(detail.compatible_device_model_ids.is_empty());
    }

    #[tokio::test]
    async fn create_with_compatibility() {
        let (_d, db) = fresh_db().await;
        let (brand, cat) = seed_refs(&db).await;
        let dm1 = make_device_model(&db, brand, "Galaxy A10").await;
        let dm2 = make_device_model(&db, brand, "Galaxy A20").await;
        let mut req = base_create("SKU-1", cat);
        req.compatible_device_model_ids = vec![dm1, dm2];
        let detail = db.create_item(&req).await.expect("create");
        assert_eq!(detail.compatible_device_model_ids, vec![dm1, dm2]);
    }

    #[tokio::test]
    async fn create_zero_opening_creates_no_movement() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let detail = db.create_item(&base_create("SKU-1", cat)).await.unwrap();
        let page = db
            .list_item_stock_movements(Some(detail.item.id), &MovementHistoryParams::default())
            .await
            .unwrap();
        assert_eq!(page.total, 0);
    }

    #[tokio::test]
    async fn create_nonzero_opening_records_opening_balance() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut req = base_create("SKU-1", cat);
        req.opening_stock = 12;
        let detail = db.create_item(&req).await.expect("create");
        assert_eq!(detail.item.on_hand_quantity, 12);
        let page = db
            .list_item_stock_movements(Some(detail.item.id), &MovementHistoryParams::default())
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].movement_type, "opening_balance");
        assert_eq!(page.items[0].quantity_delta, 12);
    }

    #[tokio::test]
    async fn create_opening_stock_on_service_item_is_rejected() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut req = base_create("SKU-1", cat);
        req.is_service = true;
        req.track_stock = false;
        req.opening_stock = 5;
        let err = db.create_item(&req).await.expect_err("reject");
        assert_eq!(err.code, "validation_error");
    }

    #[tokio::test]
    async fn create_with_invalid_reference_is_not_found_and_rolls_back() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut req = base_create("SKU-1", cat);
        req.brand_id = Some(999);
        let err = db.create_item(&req).await.expect_err("bad brand");
        assert_eq!(err.code, "not_found");
        // Nothing persisted.
        let page = db.list_items(&ItemListParams::default()).await.unwrap();
        assert_eq!(page.total, 0);
    }

    #[tokio::test]
    async fn create_with_invalid_device_model_rolls_back_item() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut req = base_create("SKU-1", cat);
        req.compatible_device_model_ids = vec![999];
        let err = db.create_item(&req).await.expect_err("bad device model");
        assert_eq!(err.code, "not_found");
        let page = db.list_items(&ItemListParams::default()).await.unwrap();
        assert_eq!(page.total, 0, "item must not remain after compat failure");
    }

    #[tokio::test]
    async fn create_with_duplicate_compat_ids_rejected() {
        let (_d, db) = fresh_db().await;
        let (brand, cat) = seed_refs(&db).await;
        let dm = make_device_model(&db, brand, "Galaxy").await;
        let mut req = base_create("SKU-1", cat);
        req.compatible_device_model_ids = vec![dm, dm];
        let err = db.create_item(&req).await.expect_err("dup compat");
        assert_eq!(err.code, "validation_error");
    }

    #[tokio::test]
    async fn create_blank_sku_and_name_rejected() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut blank_sku = base_create("   ", cat);
        blank_sku.sku = "  ".to_string();
        assert_eq!(
            db.create_item(&blank_sku).await.expect_err("sku").code,
            "validation_error"
        );
        let mut blank_name = base_create("SKU-1", cat);
        blank_name.name = "   ".to_string();
        assert_eq!(
            db.create_item(&blank_name).await.expect_err("name").code,
            "validation_error"
        );
    }

    #[tokio::test]
    async fn create_negative_money_rejected() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut req = base_create("SKU-1", cat);
        req.sale_price_minor = -1;
        assert_eq!(
            db.create_item(&req).await.expect_err("neg").code,
            "validation_error"
        );
    }

    // ---- Uniqueness -------------------------------------------------------

    #[tokio::test]
    async fn duplicate_sku_conflicts() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        db.create_item(&base_create("SKU-1", cat)).await.unwrap();
        let err = db
            .create_item(&base_create("SKU-1", cat))
            .await
            .expect_err("dup");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn duplicate_barcode_conflicts() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut a = base_create("SKU-1", cat);
        a.barcode = Some("BAR-1".to_string());
        db.create_item(&a).await.unwrap();
        let mut b = base_create("SKU-2", cat);
        b.barcode = Some("BAR-1".to_string());
        let err = db.create_item(&b).await.expect_err("dup");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn multiple_blank_barcodes_allowed() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut a = base_create("SKU-1", cat);
        a.barcode = Some("   ".to_string());
        db.create_item(&a).await.expect("first blank barcode");
        let mut b = base_create("SKU-2", cat);
        b.barcode = None;
        db.create_item(&b).await.expect("second null barcode");
    }

    // ---- Get / update -----------------------------------------------------

    #[tokio::test]
    async fn get_item_details() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let created = db.create_item(&base_create("SKU-1", cat)).await.unwrap();
        let fetched = db.get_item(created.item.id).await.expect("get");
        assert_eq!(fetched.item.sku, "SKU-1");
    }

    #[tokio::test]
    async fn get_missing_item_not_found() {
        let (_d, db) = fresh_db().await;
        assert_eq!(
            db.get_item(999).await.expect_err("missing").code,
            "not_found"
        );
    }

    #[tokio::test]
    async fn update_item_master_data() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let created = db.create_item(&base_create("SKU-1", cat)).await.unwrap();
        let mut upd = base_update("SKU-1", cat);
        upd.name = "Braided Cable".to_string();
        upd.sale_price_minor = 2000;
        let detail = db.update_item(created.item.id, &upd).await.expect("update");
        assert_eq!(detail.item.name, "Braided Cable");
        assert_eq!(detail.item.sale_price_minor, 2000);
    }

    #[tokio::test]
    async fn update_does_not_change_stock() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut req = base_create("SKU-1", cat);
        req.opening_stock = 7;
        let created = db.create_item(&req).await.unwrap();
        let detail = db
            .update_item(created.item.id, &base_update("SKU-1", cat))
            .await
            .unwrap();
        assert_eq!(
            detail.item.on_hand_quantity, 7,
            "update must preserve stock"
        );
    }

    #[tokio::test]
    async fn update_replaces_compatibility() {
        let (_d, db) = fresh_db().await;
        let (brand, cat) = seed_refs(&db).await;
        let dm1 = make_device_model(&db, brand, "Galaxy A10").await;
        let dm2 = make_device_model(&db, brand, "Galaxy A20").await;
        let dm3 = make_device_model(&db, brand, "Galaxy A30").await;
        let mut create = base_create("SKU-1", cat);
        create.compatible_device_model_ids = vec![dm1, dm2];
        let created = db.create_item(&create).await.unwrap();
        let mut upd = base_update("SKU-1", cat);
        upd.compatible_device_model_ids = vec![dm3];
        let detail = db.update_item(created.item.id, &upd).await.unwrap();
        assert_eq!(detail.compatible_device_model_ids, vec![dm3]);
    }

    #[tokio::test]
    async fn update_missing_item_not_found() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let err = db
            .update_item(999, &base_update("SKU-1", cat))
            .await
            .expect_err("missing");
        assert_eq!(err.code, "not_found");
    }

    // ---- Archive / reactivate ---------------------------------------------

    #[tokio::test]
    async fn archive_and_reactivate_preserve_stock() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut req = base_create("SKU-1", cat);
        req.opening_stock = 9;
        let created = db.create_item(&req).await.unwrap();
        let archived = db.archive_item(created.item.id).await.expect("archive");
        assert!(!archived.item.is_active);
        assert!(archived.item.archived_at.is_some());
        assert_eq!(archived.item.on_hand_quantity, 9);
        let reactivated = db
            .reactivate_item(created.item.id)
            .await
            .expect("reactivate");
        assert!(reactivated.item.is_active);
        assert!(reactivated.item.archived_at.is_none());
        assert_eq!(reactivated.item.on_hand_quantity, 9);
    }

    #[tokio::test]
    async fn archive_missing_item_not_found() {
        let (_d, db) = fresh_db().await;
        assert_eq!(
            db.archive_item(999).await.expect_err("missing").code,
            "not_found"
        );
    }

    // ---- Inventory list ---------------------------------------------------

    #[tokio::test]
    async fn list_search_matches_sku_and_compat() {
        let (_d, db) = fresh_db().await;
        let (brand, cat) = seed_refs(&db).await;
        let dm = make_device_model(&db, brand, "Galaxy A10").await;
        let mut req = base_create("ABC-123", cat);
        req.compatible_device_model_ids = vec![dm];
        db.create_item(&req).await.unwrap();
        db.create_item(&base_create("XYZ-999", cat)).await.unwrap();

        let by_sku = ItemListParams {
            search: Some("abc".to_string()),
            ..Default::default()
        };
        assert_eq!(db.list_items(&by_sku).await.unwrap().total, 1);

        let by_compat = ItemListParams {
            search: Some("galaxy".to_string()),
            ..Default::default()
        };
        let page = db.list_items(&by_compat).await.unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].sku, "ABC-123");
    }

    #[tokio::test]
    async fn list_filters_by_reference_and_status() {
        let (_d, db) = fresh_db().await;
        let (brand, cat) = seed_refs(&db).await;
        let mut branded = base_create("SKU-1", cat);
        branded.brand_id = Some(brand);
        db.create_item(&branded).await.unwrap();
        db.create_item(&base_create("SKU-2", cat)).await.unwrap();

        let by_brand = ItemListParams {
            brand_id: Some(brand),
            ..Default::default()
        };
        assert_eq!(db.list_items(&by_brand).await.unwrap().total, 1);

        // Archive one and check status filters.
        let archived = db.create_item(&base_create("SKU-3", cat)).await.unwrap();
        db.archive_item(archived.item.id).await.unwrap();
        let only_archived = ItemListParams {
            status: Some(ItemStatusFilter::Archived),
            ..Default::default()
        };
        assert_eq!(db.list_items(&only_archived).await.unwrap().total, 1);
        let all = ItemListParams {
            status: Some(ItemStatusFilter::All),
            ..Default::default()
        };
        assert_eq!(db.list_items(&all).await.unwrap().total, 3);
    }

    #[tokio::test]
    async fn list_filters_by_stock_status() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        // Out of stock (threshold 5, qty 0).
        db.create_item(&base_create("OUT", cat)).await.unwrap();
        // Low (qty 3 <= threshold 5).
        let mut low = base_create("LOW", cat);
        low.opening_stock = 3;
        db.create_item(&low).await.unwrap();
        // Healthy (qty 20 > threshold 5).
        let mut healthy = base_create("HEALTHY", cat);
        healthy.opening_stock = 20;
        db.create_item(&healthy).await.unwrap();

        let status = |s: StockStatusFilter| ItemListParams {
            stock_status: Some(s),
            ..Default::default()
        };
        assert_eq!(
            db.list_items(&status(StockStatusFilter::OutOfStock))
                .await
                .unwrap()
                .items[0]
                .sku,
            "OUT"
        );
        assert_eq!(
            db.list_items(&status(StockStatusFilter::Low))
                .await
                .unwrap()
                .items[0]
                .sku,
            "LOW"
        );
        assert_eq!(
            db.list_items(&status(StockStatusFilter::Healthy))
                .await
                .unwrap()
                .items[0]
                .sku,
            "HEALTHY"
        );
    }

    #[tokio::test]
    async fn service_item_has_non_stock_status() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut svc = base_create("SVC", cat);
        svc.is_service = true;
        svc.track_stock = false;
        db.create_item(&svc).await.unwrap();
        let page = db.list_items(&ItemListParams::default()).await.unwrap();
        assert_eq!(page.items[0].stock_status, "non_stock");
    }

    #[tokio::test]
    async fn list_sorts_and_paginates() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        for (i, name) in ["Zeta", "Alpha", "Mike"].iter().enumerate() {
            let mut req = base_create(&format!("SKU-{i}"), cat);
            req.name = name.to_string();
            db.create_item(&req).await.unwrap();
        }
        let page = db.list_items(&ItemListParams::default()).await.unwrap();
        let names: Vec<_> = page.items.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(names, ["Alpha", "Mike", "Zeta"]);

        let paged = ItemListParams {
            limit: Some(1),
            offset: Some(1),
            ..Default::default()
        };
        let page2 = db.list_items(&paged).await.unwrap();
        assert_eq!(page2.total, 3);
        assert_eq!(page2.items.len(), 1);
        assert_eq!(page2.items[0].name, "Mike");
    }

    // ---- Inventory summary ------------------------------------------------

    #[tokio::test]
    async fn inventory_summary_aggregates() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        // Healthy: qty 10, cost 800, price 1500.
        let mut healthy = base_create("H", cat);
        healthy.opening_stock = 10;
        db.create_item(&healthy).await.unwrap();
        // Low: qty 2 <= threshold 5.
        let mut low = base_create("L", cat);
        low.opening_stock = 2;
        db.create_item(&low).await.unwrap();
        // Out of stock: qty 0.
        db.create_item(&base_create("O", cat)).await.unwrap();
        // Archived (excluded from value/units).
        let archived = db.create_item(&base_create("A", cat)).await.unwrap();
        db.archive_item(archived.item.id).await.unwrap();

        let summary = db.get_inventory_summary().await.expect("summary");
        assert_eq!(summary.total_skus, 4);
        assert_eq!(summary.active_skus, 3);
        assert_eq!(summary.archived_skus, 1);
        assert_eq!(summary.total_tracked_units, 12);
        assert_eq!(summary.inventory_value_cost_minor, 12 * 800);
        assert_eq!(summary.inventory_value_sale_minor, 12 * 1500);
        assert_eq!(summary.low_stock_count, 1);
        assert_eq!(summary.out_of_stock_count, 1);
    }

    // ---- Stock adjustments ------------------------------------------------

    async fn item_with_stock(db: &Database, cat: i64, qty: i64) -> i64 {
        let mut req = base_create("SKU-1", cat);
        req.opening_stock = qty;
        db.create_item(&req).await.unwrap().item.id
    }

    fn adjust(item_id: i64, delta: i64, reason: AdjustmentReason) -> AdjustStockRequest {
        AdjustStockRequest {
            item_id,
            quantity_delta: delta,
            reason,
            note: None,
        }
    }

    #[tokio::test]
    async fn positive_adjustment_increases_stock() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 5).await;
        let result = db
            .adjust_item_stock(&adjust(id, 3, AdjustmentReason::ManualIncrease))
            .await
            .expect("increase");
        assert_eq!(result.on_hand_quantity, 8);
        assert_eq!(result.movement.movement_type, "manual_increase");
        assert_eq!(db.get_item(id).await.unwrap().item.on_hand_quantity, 8);
    }

    #[tokio::test]
    async fn negative_adjustment_decreases_stock() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 5).await;
        let result = db
            .adjust_item_stock(&adjust(id, -2, AdjustmentReason::Damage))
            .await
            .expect("damage");
        assert_eq!(result.on_hand_quantity, 3);
        assert_eq!(result.movement.movement_type, "damage");
    }

    #[tokio::test]
    async fn correction_allows_either_sign() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 5).await;
        db.adjust_item_stock(&adjust(id, 4, AdjustmentReason::Correction))
            .await
            .expect("up");
        let down = db
            .adjust_item_stock(&adjust(id, -1, AdjustmentReason::Correction))
            .await
            .expect("down");
        assert_eq!(down.on_hand_quantity, 8);
    }

    #[tokio::test]
    async fn zero_adjustment_rejected() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 5).await;
        let err = db
            .adjust_item_stock(&adjust(id, 0, AdjustmentReason::Correction))
            .await
            .expect_err("zero");
        assert_eq!(err.code, "validation_error");
    }

    #[tokio::test]
    async fn wrong_sign_for_reason_rejected() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 5).await;
        assert_eq!(
            db.adjust_item_stock(&adjust(id, -1, AdjustmentReason::ManualIncrease))
                .await
                .expect_err("neg increase")
                .code,
            "validation_error"
        );
        assert_eq!(
            db.adjust_item_stock(&adjust(id, 1, AdjustmentReason::ManualDecrease))
                .await
                .expect_err("pos decrease")
                .code,
            "validation_error"
        );
        assert_eq!(
            db.adjust_item_stock(&adjust(id, 1, AdjustmentReason::InternalUse))
                .await
                .expect_err("pos internal")
                .code,
            "validation_error"
        );
    }

    #[tokio::test]
    async fn resulting_negative_stock_rejected_and_rolls_back() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 3).await;
        let err = db
            .adjust_item_stock(&adjust(id, -5, AdjustmentReason::ManualDecrease))
            .await
            .expect_err("would go negative");
        assert_eq!(err.code, "validation_error");
        // Balance unchanged and no movement recorded (opening balance only).
        assert_eq!(db.get_item(id).await.unwrap().item.on_hand_quantity, 3);
        let movements = db
            .list_item_stock_movements(Some(id), &MovementHistoryParams::default())
            .await
            .unwrap();
        assert_eq!(
            movements.total, 1,
            "only the opening balance movement remains"
        );
    }

    #[tokio::test]
    async fn adjustment_rejected_for_service_item() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut svc = base_create("SVC", cat);
        svc.is_service = true;
        svc.track_stock = false;
        let id = db.create_item(&svc).await.unwrap().item.id;
        let err = db
            .adjust_item_stock(&adjust(id, 1, AdjustmentReason::ManualIncrease))
            .await
            .expect_err("service");
        assert_eq!(err.code, "validation_error");
    }

    #[tokio::test]
    async fn adjustment_rejected_for_untracked_item() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let mut untracked = base_create("UNT", cat);
        untracked.track_stock = false;
        let id = db.create_item(&untracked).await.unwrap().item.id;
        let err = db
            .adjust_item_stock(&adjust(id, 1, AdjustmentReason::ManualIncrease))
            .await
            .expect_err("untracked");
        assert_eq!(err.code, "validation_error");
    }

    #[tokio::test]
    async fn adjustment_on_missing_item_not_found() {
        let (_d, db) = fresh_db().await;
        let err = db
            .adjust_item_stock(&adjust(999, 1, AdjustmentReason::ManualIncrease))
            .await
            .expect_err("missing");
        assert_eq!(err.code, "not_found");
    }

    #[tokio::test]
    async fn movement_history_filters_and_orders_newest_first() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 10).await;
        db.adjust_item_stock(&adjust(id, 2, AdjustmentReason::ManualIncrease))
            .await
            .unwrap();
        db.adjust_item_stock(&adjust(id, -1, AdjustmentReason::Damage))
            .await
            .unwrap();

        let all = db
            .list_item_stock_movements(Some(id), &MovementHistoryParams::default())
            .await
            .unwrap();
        assert_eq!(all.total, 3); // opening + 2 adjustments
                                  // Newest first: last inserted (damage) should appear before the opening.
        assert_eq!(all.items[0].movement_type, "damage");

        let only_damage = MovementHistoryParams {
            movement_type: Some("damage".to_string()),
            ..Default::default()
        };
        let filtered = db
            .list_item_stock_movements(Some(id), &only_damage)
            .await
            .unwrap();
        assert_eq!(filtered.total, 1);
        assert_eq!(filtered.items[0].movement_type, "damage");
    }

    #[tokio::test]
    async fn stock_and_ledger_reconcile() {
        let (_d, db) = fresh_db().await;
        let (_b, cat) = seed_refs(&db).await;
        let id = item_with_stock(&db, cat, 10).await;
        db.adjust_item_stock(&adjust(id, 5, AdjustmentReason::ManualIncrease))
            .await
            .unwrap();
        db.adjust_item_stock(&adjust(id, -3, AdjustmentReason::InternalUse))
            .await
            .unwrap();
        db.adjust_item_stock(&adjust(id, 2, AdjustmentReason::Correction))
            .await
            .unwrap();

        let on_hand = db.get_item(id).await.unwrap().item.on_hand_quantity;
        let ledger_sum: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity_delta), 0) FROM stock_movements WHERE item_id = ?",
        )
        .bind(id)
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert_eq!(on_hand, 14);
        assert_eq!(
            on_hand, ledger_sum,
            "on_hand must equal the sum of all movement deltas"
        );
    }
}
