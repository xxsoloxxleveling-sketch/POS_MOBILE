//! Typed store-settings access for the singleton `store_settings` row.
//!
//! The backend owns validation: requests are normalized and checked in Rust
//! before any write, and the confirmed persisted row is returned after commit.
//! Money-related fields stay integer minor units; no floating point is stored.

use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use super::Database;
use crate::error::{AppError, AppResult};

/// The singleton row always has id 1 (enforced by a schema CHECK).
const SINGLETON_ID: i64 = 1;

/// Highest permitted tax rate, in basis points (100.00%).
const MAX_TAX_RATE_BASIS_POINTS: i64 = 10_000;

/// Columns of the singleton row, in a stable order shared by every query.
const SELECT_STORE_SETTINGS: &str = "SELECT store_name, currency_code, locale, timezone, \
     tax_enabled, default_tax_rate_basis_points, daily_sales_target_minor, \
     receipt_footer, created_at, updated_at \
     FROM store_settings WHERE id = 1";

/// Persisted store settings returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct StoreSettings {
    pub store_name: String,
    pub currency_code: String,
    pub locale: String,
    pub timezone: String,
    pub tax_enabled: bool,
    pub default_tax_rate_basis_points: i64,
    pub daily_sales_target_minor: i64,
    pub receipt_footer: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Incoming update from the frontend. All fields are replaced wholesale.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStoreSettingsRequest {
    pub store_name: String,
    pub currency_code: String,
    pub locale: String,
    pub timezone: String,
    pub tax_enabled: bool,
    pub default_tax_rate_basis_points: i64,
    pub daily_sales_target_minor: i64,
    pub receipt_footer: Option<String>,
}

/// Normalized, validated settings ready to persist.
struct ValidatedSettings {
    store_name: String,
    currency_code: String,
    locale: String,
    timezone: String,
    tax_enabled: bool,
    default_tax_rate_basis_points: i64,
    daily_sales_target_minor: i64,
    receipt_footer: Option<String>,
}

impl UpdateStoreSettingsRequest {
    /// Authoritative Rust-side validation. Trims user-facing strings, uppercases
    /// the currency, and rejects out-of-range values with a generic error so no
    /// database detail leaks. Returns owned, ready-to-bind values.
    fn validate(&self) -> AppResult<ValidatedSettings> {
        let store_name = self.store_name.trim().to_string();
        if store_name.is_empty() {
            return Err(AppError::validation());
        }

        let currency_code = self.currency_code.trim().to_ascii_uppercase();
        if currency_code.len() != 3 || !currency_code.chars().all(|c| c.is_ascii_alphabetic()) {
            return Err(AppError::validation());
        }

        let locale = self.locale.trim().to_string();
        if locale.is_empty() {
            return Err(AppError::validation());
        }

        let timezone = self.timezone.trim().to_string();
        if timezone.is_empty() {
            return Err(AppError::validation());
        }

        if !(0..=MAX_TAX_RATE_BASIS_POINTS).contains(&self.default_tax_rate_basis_points) {
            return Err(AppError::validation());
        }

        if self.daily_sales_target_minor < 0 {
            return Err(AppError::validation());
        }

        // A null or blank footer is permitted; trim any provided text.
        let receipt_footer = self.receipt_footer.as_ref().map(|f| f.trim().to_string());

        Ok(ValidatedSettings {
            store_name,
            currency_code,
            locale,
            timezone,
            tax_enabled: self.tax_enabled,
            default_tax_rate_basis_points: self.default_tax_rate_basis_points,
            daily_sales_target_minor: self.daily_sales_target_minor,
            receipt_footer,
        })
    }
}

impl Database {
    /// Read the singleton store settings row.
    pub async fn get_store_settings(&self) -> AppResult<StoreSettings> {
        let settings = sqlx::query_as::<_, StoreSettings>(SELECT_STORE_SETTINGS)
            .fetch_optional(self.pool())
            .await
            .map_err(|error| {
                super::dev_log(format_args!("get_store_settings query failed: {error}"));
                AppError::internal()
            })?;
        settings.ok_or_else(AppError::not_found)
    }

    /// Validate and persist store settings, then return the committed row.
    ///
    /// Validation happens before the transaction opens, so a rejected request
    /// never touches the row. The update runs inside a single transaction and
    /// `updated_at` is stamped in UTC by SQLite (no float, no host clock in the
    /// SQL layer). The confirmed row is re-read after commit.
    pub async fn update_store_settings(
        &self,
        request: &UpdateStoreSettingsRequest,
    ) -> AppResult<StoreSettings> {
        let valid = request.validate()?;

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|_| AppError::internal())?;

        let existing: Option<i64> =
            sqlx::query_scalar("SELECT id FROM store_settings WHERE id = ?")
                .bind(SINGLETON_ID)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| AppError::internal())?;
        if existing.is_none() {
            return Err(AppError::not_found());
        }

        sqlx::query(
            "UPDATE store_settings SET \
             store_name = ?, currency_code = ?, locale = ?, timezone = ?, \
             tax_enabled = ?, default_tax_rate_basis_points = ?, \
             daily_sales_target_minor = ?, receipt_footer = ?, \
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
             WHERE id = ?",
        )
        .bind(&valid.store_name)
        .bind(&valid.currency_code)
        .bind(&valid.locale)
        .bind(&valid.timezone)
        .bind(valid.tax_enabled)
        .bind(valid.default_tax_rate_basis_points)
        .bind(valid.daily_sales_target_minor)
        .bind(&valid.receipt_footer)
        .bind(SINGLETON_ID)
        .execute(&mut *tx)
        .await
        .map_err(|_| AppError::internal())?;

        tx.commit().await.map_err(|_| AppError::internal())?;

        self.get_store_settings().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// Open a fresh, migrated database in an isolated temp directory.
    async fn fresh_db() -> (TempDir, Database) {
        let dir = TempDir::new().expect("temp dir");
        let path = dir.path().join("test.db");
        let db = Database::connect_at(&path).await.expect("connect");
        db.migrate().await.expect("migrate");
        (dir, db)
    }

    /// A fully valid update request used as a baseline in tests.
    fn valid_request() -> UpdateStoreSettingsRequest {
        UpdateStoreSettingsRequest {
            store_name: "Downtown Mobile".to_string(),
            currency_code: "USD".to_string(),
            locale: "en-US".to_string(),
            timezone: "America/New_York".to_string(),
            tax_enabled: true,
            default_tax_rate_basis_points: 750,
            daily_sales_target_minor: 500_000,
            receipt_footer: Some("Thank you".to_string()),
        }
    }

    #[tokio::test]
    async fn reads_default_settings() {
        let (_dir, db) = fresh_db().await;
        let settings = db.get_store_settings().await.expect("default settings");
        assert_eq!(settings.store_name, "");
        assert_eq!(settings.currency_code, "PKR");
        assert_eq!(settings.locale, "en-PK");
        assert_eq!(settings.timezone, "Asia/Karachi");
        assert!(!settings.tax_enabled);
        assert_eq!(settings.default_tax_rate_basis_points, 0);
        assert_eq!(settings.daily_sales_target_minor, 0);
        assert_eq!(settings.receipt_footer, None);
    }

    #[tokio::test]
    async fn valid_update_returns_persisted_row() {
        let (_dir, db) = fresh_db().await;
        let settings = db
            .update_store_settings(&valid_request())
            .await
            .expect("valid update");
        assert_eq!(settings.store_name, "Downtown Mobile");
        assert_eq!(settings.currency_code, "USD");
        assert_eq!(settings.locale, "en-US");
        assert_eq!(settings.timezone, "America/New_York");
        assert!(settings.tax_enabled);
        assert_eq!(settings.default_tax_rate_basis_points, 750);
        assert_eq!(settings.daily_sales_target_minor, 500_000);
        assert_eq!(settings.receipt_footer.as_deref(), Some("Thank you"));
    }

    #[tokio::test]
    async fn update_persists_after_requery() {
        let (_dir, db) = fresh_db().await;
        db.update_store_settings(&valid_request())
            .await
            .expect("valid update");
        let settings = db.get_store_settings().await.expect("re-query");
        assert_eq!(settings.store_name, "Downtown Mobile");
        assert_eq!(settings.currency_code, "USD");
        assert_eq!(settings.daily_sales_target_minor, 500_000);
    }

    #[tokio::test]
    async fn blank_store_name_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.store_name = "   ".to_string();
        let error = db
            .update_store_settings(&request)
            .await
            .expect_err("reject");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn invalid_currency_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.currency_code = "US".to_string();
        let error = db
            .update_store_settings(&request)
            .await
            .expect_err("reject");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn lowercase_currency_is_normalized() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.currency_code = "usd".to_string();
        let settings = db.update_store_settings(&request).await.expect("normalize");
        assert_eq!(settings.currency_code, "USD");
    }

    #[tokio::test]
    async fn blank_locale_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.locale = "  ".to_string();
        let error = db
            .update_store_settings(&request)
            .await
            .expect_err("reject");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn blank_timezone_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.timezone = "".to_string();
        let error = db
            .update_store_settings(&request)
            .await
            .expect_err("reject");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn negative_daily_target_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.daily_sales_target_minor = -1;
        let error = db
            .update_store_settings(&request)
            .await
            .expect_err("reject");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn tax_rate_below_zero_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.default_tax_rate_basis_points = -1;
        let error = db
            .update_store_settings(&request)
            .await
            .expect_err("reject");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn tax_rate_above_maximum_is_rejected() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.default_tax_rate_basis_points = 10_001;
        let error = db
            .update_store_settings(&request)
            .await
            .expect_err("reject");
        assert_eq!(error.code, "validation_error");
    }

    #[tokio::test]
    async fn null_receipt_footer_is_persisted() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.receipt_footer = None;
        let settings = db.update_store_settings(&request).await.expect("update");
        assert_eq!(settings.receipt_footer, None);
    }

    #[tokio::test]
    async fn text_receipt_footer_is_persisted() {
        let (_dir, db) = fresh_db().await;
        let mut request = valid_request();
        request.receipt_footer = Some("Visit again".to_string());
        let settings = db.update_store_settings(&request).await.expect("update");
        assert_eq!(settings.receipt_footer.as_deref(), Some("Visit again"));
    }

    #[tokio::test]
    async fn failed_validation_leaves_row_unchanged() {
        let (_dir, db) = fresh_db().await;
        let before = db.get_store_settings().await.expect("before");
        let mut request = valid_request();
        request.store_name = "".to_string();
        db.update_store_settings(&request)
            .await
            .expect_err("reject");
        let after = db.get_store_settings().await.expect("after");
        assert_eq!(before, after, "rejected update must not change the row");
    }

    #[tokio::test]
    async fn updated_at_changes_after_update() {
        let (_dir, db) = fresh_db().await;
        let before = db.get_store_settings().await.expect("before");
        let after = db
            .update_store_settings(&valid_request())
            .await
            .expect("update");
        assert_ne!(
            before.updated_at, after.updated_at,
            "updated_at must advance on a successful update"
        );
        assert_eq!(
            before.created_at, after.created_at,
            "created_at must be preserved"
        );
    }

    #[tokio::test]
    async fn missing_singleton_returns_not_found() {
        let (_dir, db) = fresh_db().await;
        sqlx::query("DELETE FROM store_settings WHERE id = 1")
            .execute(db.pool())
            .await
            .expect("delete singleton");
        let update_error = db
            .update_store_settings(&valid_request())
            .await
            .expect_err("update not_found");
        assert_eq!(update_error.code, "not_found");
        let read_error = db.get_store_settings().await.expect_err("read not_found");
        assert_eq!(read_error.code, "not_found");
    }
}
