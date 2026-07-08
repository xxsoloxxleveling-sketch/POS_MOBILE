//! Reference-data access: brands, categories, part types, device models, and
//! suppliers.
//!
//! Rust owns validation and normalization for every write. Names are trimmed,
//! rejected when blank, normalized authoritatively here, and checked for
//! normalized-name conflicts (globally, or per-brand for device models).
//! Records are never hard-deleted: deactivate/reactivate toggle `is_active` so
//! history stays queryable. Timestamps are stamped in UTC by SQLite so no host
//! clock or floating point enters the SQL layer.

use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use super::support::{map_read_error, map_write_error, ListParams, Page};
use super::Database;
use crate::error::{AppError, AppResult};

/// UTC ISO-8601 timestamp expression, seconds precision, shared by every write.
const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

/// A simple name-only reference record (brand, category, or part type).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceRecord {
    pub id: i64,
    pub name: String,
    pub normalized_name: String,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// Create/update payload for a simple name-only reference record.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceNameRequest {
    pub name: String,
}

impl ReferenceNameRequest {
    /// Trim, reject blank, and return `(name, normalized_name)`.
    fn validate(&self) -> AppResult<(String, String)> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation());
        }
        let normalized = super::support::normalize_name(&name);
        if normalized.is_empty() {
            return Err(AppError::validation());
        }
        Ok((name, normalized))
    }
}

/// Column list shared by every simple-reference query.
const REF_COLUMNS: &str = "id, name, normalized_name, is_active, created_at, updated_at";

/// The simple reference tables handled by the shared helpers. The value is a
/// hardcoded identifier, never user input, so interpolating it is injection-safe.
#[derive(Debug, Clone, Copy)]
enum RefTable {
    Brands,
    Categories,
    PartTypes,
}

impl RefTable {
    fn name(self) -> &'static str {
        match self {
            RefTable::Brands => "brands",
            RefTable::Categories => "categories",
            RefTable::PartTypes => "part_types",
        }
    }
}

impl Database {
    // ---- Shared simple-reference operations (brands, categories, part types) --

    async fn list_reference(
        &self,
        table: RefTable,
        params: &ListParams,
    ) -> AppResult<Page<ReferenceRecord>> {
        let ctx = table.name();
        let limit = params.effective_limit();
        let offset = params.effective_offset();
        let pattern = params.search_pattern();
        let active_only = i64::from(params.active_only);

        let where_clause = "WHERE (? = 0 OR is_active = 1) \
             AND (? IS NULL OR normalized_name LIKE ? ESCAPE '\\')";

        let list_sql = format!(
            "SELECT {REF_COLUMNS} FROM {table} {where_clause} \
             ORDER BY normalized_name ASC, id ASC LIMIT ? OFFSET ?",
            table = ctx,
        );
        let items = sqlx::query_as::<_, ReferenceRecord>(&list_sql)
            .bind(active_only)
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .bind(limit)
            .bind(offset)
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error(ctx, e))?;

        let count_sql = format!("SELECT COUNT(*) FROM {ctx} {where_clause}");
        let total: i64 = sqlx::query_scalar(&count_sql)
            .bind(active_only)
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error(ctx, e))?;

        Ok(Page {
            items,
            total,
            limit,
            offset,
        })
    }

    async fn get_reference(&self, table: RefTable, id: i64) -> AppResult<ReferenceRecord> {
        let ctx = table.name();
        let sql = format!("SELECT {REF_COLUMNS} FROM {ctx} WHERE id = ?");
        sqlx::query_as::<_, ReferenceRecord>(&sql)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_read_error(ctx, e))?
            .ok_or_else(AppError::not_found)
    }

    async fn create_reference(
        &self,
        table: RefTable,
        request: &ReferenceNameRequest,
    ) -> AppResult<ReferenceRecord> {
        let ctx = table.name();
        let (name, normalized) = request.validate()?;
        let sql = format!(
            "INSERT INTO {ctx} (name, normalized_name, is_active, created_at, updated_at) \
             VALUES (?, ?, 1, {NOW}, {NOW}) RETURNING {REF_COLUMNS}",
        );
        sqlx::query_as::<_, ReferenceRecord>(&sql)
            .bind(&name)
            .bind(&normalized)
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_write_error(ctx, e))
    }

    async fn update_reference(
        &self,
        table: RefTable,
        id: i64,
        request: &ReferenceNameRequest,
    ) -> AppResult<ReferenceRecord> {
        let ctx = table.name();
        let (name, normalized) = request.validate()?;
        let sql = format!(
            "UPDATE {ctx} SET name = ?, normalized_name = ?, updated_at = {NOW} \
             WHERE id = ? RETURNING {REF_COLUMNS}",
        );
        sqlx::query_as::<_, ReferenceRecord>(&sql)
            .bind(&name)
            .bind(&normalized)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error(ctx, e))?
            .ok_or_else(AppError::not_found)
    }

    async fn set_reference_active(
        &self,
        table: RefTable,
        id: i64,
        active: bool,
    ) -> AppResult<ReferenceRecord> {
        let ctx = table.name();
        let sql = format!(
            "UPDATE {ctx} SET is_active = ?, updated_at = {NOW} \
             WHERE id = ? RETURNING {REF_COLUMNS}",
        );
        sqlx::query_as::<_, ReferenceRecord>(&sql)
            .bind(i64::from(active))
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error(ctx, e))?
            .ok_or_else(AppError::not_found)
    }

    // ---- Brands -----------------------------------------------------------

    pub async fn list_brands(&self, params: &ListParams) -> AppResult<Page<ReferenceRecord>> {
        self.list_reference(RefTable::Brands, params).await
    }
    pub async fn get_brand(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.get_reference(RefTable::Brands, id).await
    }
    pub async fn create_brand(&self, r: &ReferenceNameRequest) -> AppResult<ReferenceRecord> {
        self.create_reference(RefTable::Brands, r).await
    }
    pub async fn update_brand(
        &self,
        id: i64,
        r: &ReferenceNameRequest,
    ) -> AppResult<ReferenceRecord> {
        self.update_reference(RefTable::Brands, id, r).await
    }
    pub async fn deactivate_brand(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.set_reference_active(RefTable::Brands, id, false).await
    }
    pub async fn reactivate_brand(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.set_reference_active(RefTable::Brands, id, true).await
    }

    // ---- Categories -------------------------------------------------------

    pub async fn list_categories(&self, params: &ListParams) -> AppResult<Page<ReferenceRecord>> {
        self.list_reference(RefTable::Categories, params).await
    }
    pub async fn get_category(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.get_reference(RefTable::Categories, id).await
    }
    pub async fn create_category(&self, r: &ReferenceNameRequest) -> AppResult<ReferenceRecord> {
        self.create_reference(RefTable::Categories, r).await
    }
    pub async fn update_category(
        &self,
        id: i64,
        r: &ReferenceNameRequest,
    ) -> AppResult<ReferenceRecord> {
        self.update_reference(RefTable::Categories, id, r).await
    }
    pub async fn deactivate_category(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.set_reference_active(RefTable::Categories, id, false)
            .await
    }
    pub async fn reactivate_category(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.set_reference_active(RefTable::Categories, id, true)
            .await
    }

    // ---- Part types -------------------------------------------------------

    pub async fn list_part_types(&self, params: &ListParams) -> AppResult<Page<ReferenceRecord>> {
        self.list_reference(RefTable::PartTypes, params).await
    }
    pub async fn get_part_type(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.get_reference(RefTable::PartTypes, id).await
    }
    pub async fn create_part_type(&self, r: &ReferenceNameRequest) -> AppResult<ReferenceRecord> {
        self.create_reference(RefTable::PartTypes, r).await
    }
    pub async fn update_part_type(
        &self,
        id: i64,
        r: &ReferenceNameRequest,
    ) -> AppResult<ReferenceRecord> {
        self.update_reference(RefTable::PartTypes, id, r).await
    }
    pub async fn deactivate_part_type(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.set_reference_active(RefTable::PartTypes, id, false)
            .await
    }
    pub async fn reactivate_part_type(&self, id: i64) -> AppResult<ReferenceRecord> {
        self.set_reference_active(RefTable::PartTypes, id, true)
            .await
    }
}

// ---- Device models --------------------------------------------------------

/// A device model belonging to a brand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DeviceModel {
    pub id: i64,
    pub brand_id: i64,
    pub name: String,
    pub normalized_name: String,
    pub model_code: Option<String>,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

const DEVICE_MODEL_COLUMNS: &str =
    "id, brand_id, name, normalized_name, model_code, is_active, created_at, updated_at";

/// List filter/pagination for device models, optionally scoped to one brand.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceModelListParams {
    #[serde(flatten)]
    pub list: ListParams,
    pub brand_id: Option<i64>,
}

/// Create payload for a device model.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDeviceModelRequest {
    pub brand_id: i64,
    pub name: String,
    pub model_code: Option<String>,
}

/// Update payload for a device model.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDeviceModelRequest {
    pub brand_id: i64,
    pub name: String,
    pub model_code: Option<String>,
}

impl Database {
    /// Confirm a brand row exists, mapping a missing brand to `not_found`.
    async fn ensure_brand_exists(
        &self,
        executor: impl sqlx::Executor<'_, Database = sqlx::Sqlite>,
        brand_id: i64,
    ) -> AppResult<()> {
        let found: Option<i64> = sqlx::query_scalar("SELECT id FROM brands WHERE id = ?")
            .bind(brand_id)
            .fetch_optional(executor)
            .await
            .map_err(|e| map_read_error("device_models", e))?;
        found.map(|_| ()).ok_or_else(AppError::not_found)
    }

    pub async fn list_device_models(
        &self,
        params: &DeviceModelListParams,
    ) -> AppResult<Page<DeviceModel>> {
        let limit = params.list.effective_limit();
        let offset = params.list.effective_offset();
        let pattern = params.list.search_pattern();
        let active_only = i64::from(params.list.active_only);

        let where_clause = "WHERE (? = 0 OR is_active = 1) \
             AND (? IS NULL OR brand_id = ?) \
             AND (? IS NULL OR normalized_name LIKE ? ESCAPE '\\')";

        let list_sql = format!(
            "SELECT {DEVICE_MODEL_COLUMNS} FROM device_models {where_clause} \
             ORDER BY normalized_name ASC, id ASC LIMIT ? OFFSET ?",
        );
        let items = sqlx::query_as::<_, DeviceModel>(&list_sql)
            .bind(active_only)
            .bind(params.brand_id)
            .bind(params.brand_id)
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .bind(limit)
            .bind(offset)
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("device_models", e))?;

        let count_sql = format!("SELECT COUNT(*) FROM device_models {where_clause}");
        let total: i64 = sqlx::query_scalar(&count_sql)
            .bind(active_only)
            .bind(params.brand_id)
            .bind(params.brand_id)
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("device_models", e))?;

        Ok(Page {
            items,
            total,
            limit,
            offset,
        })
    }

    pub async fn get_device_model(&self, id: i64) -> AppResult<DeviceModel> {
        let sql = format!("SELECT {DEVICE_MODEL_COLUMNS} FROM device_models WHERE id = ?");
        sqlx::query_as::<_, DeviceModel>(&sql)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_read_error("device_models", e))?
            .ok_or_else(AppError::not_found)
    }

    pub async fn create_device_model(
        &self,
        request: &CreateDeviceModelRequest,
    ) -> AppResult<DeviceModel> {
        let name = request.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation());
        }
        let normalized = super::support::normalize_name(&name);
        if normalized.is_empty() {
            return Err(AppError::validation());
        }
        let model_code = super::support::trimmed_optional(request.model_code.as_deref());

        self.ensure_brand_exists(self.pool(), request.brand_id)
            .await?;

        let sql = format!(
            "INSERT INTO device_models \
             (brand_id, name, normalized_name, model_code, is_active, created_at, updated_at) \
             VALUES (?, ?, ?, ?, 1, {NOW}, {NOW}) RETURNING {DEVICE_MODEL_COLUMNS}",
        );
        sqlx::query_as::<_, DeviceModel>(&sql)
            .bind(request.brand_id)
            .bind(&name)
            .bind(&normalized)
            .bind(&model_code)
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_write_error("device_models", e))
    }

    pub async fn update_device_model(
        &self,
        id: i64,
        request: &UpdateDeviceModelRequest,
    ) -> AppResult<DeviceModel> {
        let name = request.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation());
        }
        let normalized = super::support::normalize_name(&name);
        if normalized.is_empty() {
            return Err(AppError::validation());
        }
        let model_code = super::support::trimmed_optional(request.model_code.as_deref());

        self.ensure_brand_exists(self.pool(), request.brand_id)
            .await?;

        let sql = format!(
            "UPDATE device_models SET brand_id = ?, name = ?, normalized_name = ?, \
             model_code = ?, updated_at = {NOW} WHERE id = ? RETURNING {DEVICE_MODEL_COLUMNS}",
        );
        sqlx::query_as::<_, DeviceModel>(&sql)
            .bind(request.brand_id)
            .bind(&name)
            .bind(&normalized)
            .bind(&model_code)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error("device_models", e))?
            .ok_or_else(AppError::not_found)
    }

    pub async fn deactivate_device_model(&self, id: i64) -> AppResult<DeviceModel> {
        self.set_device_model_active(id, false).await
    }

    pub async fn reactivate_device_model(&self, id: i64) -> AppResult<DeviceModel> {
        self.set_device_model_active(id, true).await
    }

    async fn set_device_model_active(&self, id: i64, active: bool) -> AppResult<DeviceModel> {
        let sql = format!(
            "UPDATE device_models SET is_active = ?, updated_at = {NOW} \
             WHERE id = ? RETURNING {DEVICE_MODEL_COLUMNS}",
        );
        sqlx::query_as::<_, DeviceModel>(&sql)
            .bind(i64::from(active))
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error("device_models", e))?
            .ok_or_else(AppError::not_found)
    }
}

// ---- Suppliers ------------------------------------------------------------

/// A supplier with foundation contact fields only (no accounting yet).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Supplier {
    pub id: i64,
    pub name: String,
    pub normalized_name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub address: Option<String>,
    pub notes: Option<String>,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

const SUPPLIER_COLUMNS: &str = "id, name, normalized_name, phone, email, address, notes, \
     is_active, created_at, updated_at";

/// Create/update payload for a supplier.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupplierRequest {
    pub name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub address: Option<String>,
    pub notes: Option<String>,
}

/// Normalized, ready-to-bind supplier fields.
struct ValidatedSupplier {
    name: String,
    normalized_name: String,
    phone: Option<String>,
    email: Option<String>,
    address: Option<String>,
    notes: Option<String>,
}

impl SupplierRequest {
    fn validate(&self) -> AppResult<ValidatedSupplier> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation());
        }
        let normalized_name = super::support::normalize_name(&name);
        if normalized_name.is_empty() {
            return Err(AppError::validation());
        }
        Ok(ValidatedSupplier {
            name,
            normalized_name,
            phone: super::support::trimmed_optional(self.phone.as_deref()),
            email: super::support::trimmed_optional(self.email.as_deref()),
            address: super::support::trimmed_optional(self.address.as_deref()),
            notes: super::support::trimmed_optional(self.notes.as_deref()),
        })
    }
}

impl Database {
    pub async fn list_suppliers(&self, params: &ListParams) -> AppResult<Page<Supplier>> {
        let limit = params.effective_limit();
        let offset = params.effective_offset();
        let pattern = params.search_pattern();
        let active_only = i64::from(params.active_only);

        let where_clause = "WHERE (? = 0 OR is_active = 1) \
             AND (? IS NULL OR normalized_name LIKE ? ESCAPE '\\' \
                  OR IFNULL(phone, '') LIKE ? ESCAPE '\\')";

        let list_sql = format!(
            "SELECT {SUPPLIER_COLUMNS} FROM suppliers {where_clause} \
             ORDER BY normalized_name ASC, id ASC LIMIT ? OFFSET ?",
        );
        let items = sqlx::query_as::<_, Supplier>(&list_sql)
            .bind(active_only)
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .bind(limit)
            .bind(offset)
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("suppliers", e))?;

        let count_sql = format!("SELECT COUNT(*) FROM suppliers {where_clause}");
        let total: i64 = sqlx::query_scalar(&count_sql)
            .bind(active_only)
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .bind(pattern.as_deref())
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("suppliers", e))?;

        Ok(Page {
            items,
            total,
            limit,
            offset,
        })
    }

    pub async fn get_supplier(&self, id: i64) -> AppResult<Supplier> {
        let sql = format!("SELECT {SUPPLIER_COLUMNS} FROM suppliers WHERE id = ?");
        sqlx::query_as::<_, Supplier>(&sql)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_read_error("suppliers", e))?
            .ok_or_else(AppError::not_found)
    }

    pub async fn create_supplier(&self, request: &SupplierRequest) -> AppResult<Supplier> {
        let v = request.validate()?;
        let sql = format!(
            "INSERT INTO suppliers \
             (name, normalized_name, phone, email, address, notes, is_active, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, 1, {NOW}, {NOW}) RETURNING {SUPPLIER_COLUMNS}",
        );
        sqlx::query_as::<_, Supplier>(&sql)
            .bind(&v.name)
            .bind(&v.normalized_name)
            .bind(&v.phone)
            .bind(&v.email)
            .bind(&v.address)
            .bind(&v.notes)
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_write_error("suppliers", e))
    }

    pub async fn update_supplier(&self, id: i64, request: &SupplierRequest) -> AppResult<Supplier> {
        let v = request.validate()?;
        let sql = format!(
            "UPDATE suppliers SET name = ?, normalized_name = ?, phone = ?, email = ?, \
             address = ?, notes = ?, updated_at = {NOW} WHERE id = ? RETURNING {SUPPLIER_COLUMNS}",
        );
        sqlx::query_as::<_, Supplier>(&sql)
            .bind(&v.name)
            .bind(&v.normalized_name)
            .bind(&v.phone)
            .bind(&v.email)
            .bind(&v.address)
            .bind(&v.notes)
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error("suppliers", e))?
            .ok_or_else(AppError::not_found)
    }

    pub async fn deactivate_supplier(&self, id: i64) -> AppResult<Supplier> {
        self.set_supplier_active(id, false).await
    }

    pub async fn reactivate_supplier(&self, id: i64) -> AppResult<Supplier> {
        self.set_supplier_active(id, true).await
    }

    async fn set_supplier_active(&self, id: i64, active: bool) -> AppResult<Supplier> {
        let sql = format!(
            "UPDATE suppliers SET is_active = ?, updated_at = {NOW} \
             WHERE id = ? RETURNING {SUPPLIER_COLUMNS}",
        );
        sqlx::query_as::<_, Supplier>(&sql)
            .bind(i64::from(active))
            .bind(id)
            .fetch_optional(self.pool())
            .await
            .map_err(|e| map_write_error("suppliers", e))?
            .ok_or_else(AppError::not_found)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::support::ListParams;
    use tempfile::TempDir;

    async fn fresh_db() -> (TempDir, Database) {
        let dir = TempDir::new().expect("temp dir");
        let path = dir.path().join("test.db");
        let db = Database::connect_at(&path).await.expect("connect");
        db.migrate().await.expect("migrate");
        (dir, db)
    }

    fn name_request(name: &str) -> ReferenceNameRequest {
        ReferenceNameRequest {
            name: name.to_string(),
        }
    }

    fn default_params() -> ListParams {
        ListParams::default()
    }

    // ---- Brands: full simple-reference behavior ---------------------------

    #[tokio::test]
    async fn brand_list_starts_empty() {
        let (_d, db) = fresh_db().await;
        let page = db.list_brands(&default_params()).await.expect("list");
        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
        assert_eq!(page.limit, super::super::support::DEFAULT_PAGE_SIZE);
    }

    #[tokio::test]
    async fn brand_create_and_get() {
        let (_d, db) = fresh_db().await;
        let created = db
            .create_brand(&name_request("  Samsung "))
            .await
            .expect("create");
        assert_eq!(created.name, "Samsung");
        assert_eq!(created.normalized_name, "samsung");
        assert!(created.is_active);
        let fetched = db.get_brand(created.id).await.expect("get");
        assert_eq!(fetched, created);
    }

    #[tokio::test]
    async fn brand_update_changes_name() {
        let (_d, db) = fresh_db().await;
        let created = db
            .create_brand(&name_request("Samsng"))
            .await
            .expect("create");
        let updated = db
            .update_brand(created.id, &name_request("Samsung"))
            .await
            .expect("update");
        assert_eq!(updated.name, "Samsung");
        assert_eq!(updated.normalized_name, "samsung");
        assert_eq!(updated.id, created.id);
    }

    #[tokio::test]
    async fn brand_search_matches_normalized() {
        let (_d, db) = fresh_db().await;
        db.create_brand(&name_request("Samsung")).await.unwrap();
        db.create_brand(&name_request("Apple")).await.unwrap();
        db.create_brand(&name_request("Nokia")).await.unwrap();
        let mut params = default_params();
        params.search = Some("sam".to_string());
        let page = db.list_brands(&params).await.expect("search");
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].name, "Samsung");
    }

    #[tokio::test]
    async fn brand_active_only_filter() {
        let (_d, db) = fresh_db().await;
        let a = db.create_brand(&name_request("Samsung")).await.unwrap();
        db.create_brand(&name_request("Apple")).await.unwrap();
        db.deactivate_brand(a.id).await.expect("deactivate");
        let mut params = default_params();
        params.active_only = true;
        let page = db.list_brands(&params).await.expect("list");
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].name, "Apple");
    }

    #[tokio::test]
    async fn brand_list_is_stably_ordered() {
        let (_d, db) = fresh_db().await;
        for name in ["Nokia", "Apple", "Samsung"] {
            db.create_brand(&name_request(name)).await.unwrap();
        }
        let page = db.list_brands(&default_params()).await.expect("list");
        let names: Vec<_> = page.items.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, ["Apple", "Nokia", "Samsung"]);
    }

    #[tokio::test]
    async fn brand_pagination_windows() {
        let (_d, db) = fresh_db().await;
        for i in 0..5 {
            db.create_brand(&name_request(&format!("Brand {i}")))
                .await
                .unwrap();
        }
        let mut params = default_params();
        params.limit = Some(2);
        params.offset = Some(2);
        let page = db.list_brands(&params).await.expect("list");
        assert_eq!(page.total, 5);
        assert_eq!(page.items.len(), 2);
        assert_eq!(page.limit, 2);
        assert_eq!(page.offset, 2);
    }

    #[tokio::test]
    async fn brand_limit_is_clamped_to_max() {
        let (_d, db) = fresh_db().await;
        let mut params = default_params();
        params.limit = Some(100_000);
        let page = db.list_brands(&params).await.expect("list");
        assert_eq!(page.limit, super::super::support::MAX_PAGE_SIZE);
    }

    #[tokio::test]
    async fn brand_duplicate_create_conflicts() {
        let (_d, db) = fresh_db().await;
        db.create_brand(&name_request("Samsung")).await.unwrap();
        let err = db
            .create_brand(&name_request("SAMSUNG"))
            .await
            .expect_err("dup");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn brand_duplicate_update_conflicts() {
        let (_d, db) = fresh_db().await;
        db.create_brand(&name_request("Samsung")).await.unwrap();
        let apple = db.create_brand(&name_request("Apple")).await.unwrap();
        let err = db
            .update_brand(apple.id, &name_request("samsung"))
            .await
            .expect_err("dup");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn brand_blank_name_rejected() {
        let (_d, db) = fresh_db().await;
        let err = db
            .create_brand(&name_request("   "))
            .await
            .expect_err("blank");
        assert_eq!(err.code, "validation_error");
    }

    #[tokio::test]
    async fn brand_missing_id_not_found() {
        let (_d, db) = fresh_db().await;
        assert_eq!(db.get_brand(999).await.expect_err("get").code, "not_found");
        assert_eq!(
            db.update_brand(999, &name_request("X"))
                .await
                .expect_err("update")
                .code,
            "not_found"
        );
        assert_eq!(
            db.deactivate_brand(999).await.expect_err("deactivate").code,
            "not_found"
        );
    }

    #[tokio::test]
    async fn brand_deactivate_then_reactivate() {
        let (_d, db) = fresh_db().await;
        let b = db.create_brand(&name_request("Samsung")).await.unwrap();
        let off = db.deactivate_brand(b.id).await.expect("deactivate");
        assert!(!off.is_active);
        let on = db.reactivate_brand(b.id).await.expect("reactivate");
        assert!(on.is_active);
    }

    #[tokio::test]
    async fn brand_repeated_deactivate_reactivate_is_stable() {
        let (_d, db) = fresh_db().await;
        let b = db.create_brand(&name_request("Samsung")).await.unwrap();
        db.deactivate_brand(b.id).await.unwrap();
        db.deactivate_brand(b.id).await.unwrap();
        let off = db.get_brand(b.id).await.unwrap();
        assert!(!off.is_active);
        db.reactivate_brand(b.id).await.unwrap();
        db.reactivate_brand(b.id).await.unwrap();
        let on = db.get_brand(b.id).await.unwrap();
        assert!(on.is_active);
    }

    // ---- Categories and part types share the same helpers -----------------

    #[tokio::test]
    async fn category_crud_smoke() {
        let (_d, db) = fresh_db().await;
        let c = db
            .create_category(&name_request("Chargers"))
            .await
            .expect("create");
        assert_eq!(db.get_category(c.id).await.unwrap(), c);
        db.deactivate_category(c.id).await.unwrap();
        assert!(!db.get_category(c.id).await.unwrap().is_active);
        db.reactivate_category(c.id).await.unwrap();
        assert!(db.get_category(c.id).await.unwrap().is_active);
        let dup = db
            .create_category(&name_request("chargers"))
            .await
            .expect_err("dup");
        assert_eq!(dup.code, "conflict");
    }

    #[tokio::test]
    async fn part_type_crud_smoke() {
        let (_d, db) = fresh_db().await;
        let p = db
            .create_part_type(&name_request("Screen"))
            .await
            .expect("create");
        assert_eq!(db.get_part_type(p.id).await.unwrap(), p);
        let updated = db
            .update_part_type(p.id, &name_request("Display"))
            .await
            .unwrap();
        assert_eq!(updated.normalized_name, "display");
    }

    // ---- Device models ----------------------------------------------------

    #[tokio::test]
    async fn device_model_requires_existing_brand() {
        let (_d, db) = fresh_db().await;
        let err = db
            .create_device_model(&CreateDeviceModelRequest {
                brand_id: 999,
                name: "Galaxy A10".to_string(),
                model_code: None,
            })
            .await
            .expect_err("missing brand");
        assert_eq!(err.code, "not_found");
    }

    #[tokio::test]
    async fn device_model_preserves_brand_and_model_code() {
        let (_d, db) = fresh_db().await;
        let brand = db.create_brand(&name_request("Samsung")).await.unwrap();
        let dm = db
            .create_device_model(&CreateDeviceModelRequest {
                brand_id: brand.id,
                name: "Galaxy A10".to_string(),
                model_code: Some(" SM-A105 ".to_string()),
            })
            .await
            .expect("create");
        assert_eq!(dm.brand_id, brand.id);
        assert_eq!(dm.model_code.as_deref(), Some("SM-A105"));
        assert_eq!(dm.normalized_name, "galaxy a10");
    }

    #[tokio::test]
    async fn device_model_duplicate_within_brand_conflicts() {
        let (_d, db) = fresh_db().await;
        let brand = db.create_brand(&name_request("Samsung")).await.unwrap();
        let make = |name: &str| CreateDeviceModelRequest {
            brand_id: brand.id,
            name: name.to_string(),
            model_code: None,
        };
        db.create_device_model(&make("Galaxy A10")).await.unwrap();
        let err = db
            .create_device_model(&make("galaxy a10"))
            .await
            .expect_err("dup");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn device_model_same_name_different_brands_allowed() {
        let (_d, db) = fresh_db().await;
        let samsung = db.create_brand(&name_request("Samsung")).await.unwrap();
        let apple = db.create_brand(&name_request("Apple")).await.unwrap();
        db.create_device_model(&CreateDeviceModelRequest {
            brand_id: samsung.id,
            name: "X".to_string(),
            model_code: None,
        })
        .await
        .unwrap();
        db.create_device_model(&CreateDeviceModelRequest {
            brand_id: apple.id,
            name: "X".to_string(),
            model_code: None,
        })
        .await
        .expect("same name, different brand");
    }

    #[tokio::test]
    async fn device_model_list_filters_by_brand() {
        let (_d, db) = fresh_db().await;
        let samsung = db.create_brand(&name_request("Samsung")).await.unwrap();
        let apple = db.create_brand(&name_request("Apple")).await.unwrap();
        db.create_device_model(&CreateDeviceModelRequest {
            brand_id: samsung.id,
            name: "Galaxy".to_string(),
            model_code: None,
        })
        .await
        .unwrap();
        db.create_device_model(&CreateDeviceModelRequest {
            brand_id: apple.id,
            name: "iPhone".to_string(),
            model_code: None,
        })
        .await
        .unwrap();
        let params = DeviceModelListParams {
            list: default_params(),
            brand_id: Some(samsung.id),
        };
        let page = db.list_device_models(&params).await.expect("list");
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].name, "Galaxy");
    }

    // ---- Suppliers --------------------------------------------------------

    #[tokio::test]
    async fn supplier_crud_and_optional_fields() {
        let (_d, db) = fresh_db().await;
        let created = db
            .create_supplier(&SupplierRequest {
                name: " Acme Parts ".to_string(),
                phone: Some(" 03001234567 ".to_string()),
                email: Some("".to_string()),
                address: None,
                notes: Some("preferred".to_string()),
            })
            .await
            .expect("create");
        assert_eq!(created.name, "Acme Parts");
        assert_eq!(created.phone.as_deref(), Some("03001234567"));
        assert_eq!(created.email, None, "blank email stored as NULL");
        assert_eq!(created.notes.as_deref(), Some("preferred"));

        let updated = db
            .update_supplier(
                created.id,
                &SupplierRequest {
                    name: "Acme Parts".to_string(),
                    phone: None,
                    email: Some("sales@acme.test".to_string()),
                    address: Some("1 Market St".to_string()),
                    notes: None,
                },
            )
            .await
            .expect("update");
        assert_eq!(updated.phone, None);
        assert_eq!(updated.email.as_deref(), Some("sales@acme.test"));

        db.deactivate_supplier(created.id).await.unwrap();
        assert!(!db.get_supplier(created.id).await.unwrap().is_active);
        db.reactivate_supplier(created.id).await.unwrap();
        assert!(db.get_supplier(created.id).await.unwrap().is_active);
    }

    #[tokio::test]
    async fn supplier_duplicate_name_conflicts() {
        let (_d, db) = fresh_db().await;
        let req = |name: &str| SupplierRequest {
            name: name.to_string(),
            phone: None,
            email: None,
            address: None,
            notes: None,
        };
        db.create_supplier(&req("Acme")).await.unwrap();
        let err = db.create_supplier(&req("ACME")).await.expect_err("dup");
        assert_eq!(err.code, "conflict");
    }

    #[tokio::test]
    async fn supplier_search_by_phone() {
        let (_d, db) = fresh_db().await;
        db.create_supplier(&SupplierRequest {
            name: "Acme".to_string(),
            phone: Some("03001234567".to_string()),
            email: None,
            address: None,
            notes: None,
        })
        .await
        .unwrap();
        let mut params = default_params();
        params.search = Some("0300123".to_string());
        let page = db.list_suppliers(&params).await.expect("search");
        assert_eq!(page.total, 1);
    }
}
