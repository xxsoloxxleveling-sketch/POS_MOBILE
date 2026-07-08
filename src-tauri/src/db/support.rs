//! Shared helpers for backend inventory data access.
//!
//! These utilities are used by the reference-data and item modules: request
//! normalization, LIKE-pattern escaping, pagination clamping, the generic
//! paged-response envelope, and safe mapping of SQLite constraint failures to
//! frontend-safe errors. Nothing here leaks database detail to the UI.

use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// Largest page a caller may request. Protects against unbounded scans.
pub const MAX_PAGE_SIZE: i64 = 200;

/// Default page size when a caller does not specify a limit.
pub const DEFAULT_PAGE_SIZE: i64 = 50;

/// Normalize a user-facing name authoritatively in Rust: trim, collapse internal
/// whitespace to single spaces, and lowercase. The frontend value is never
/// trusted; this is the value compared for uniqueness.
pub fn normalize_name(value: &str) -> String {
    value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// Trim a string and return `None` when the result is empty. Used for optional
/// contact/detail fields so blank input is stored as SQL NULL, not "".
pub fn trimmed_optional(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

/// Build a case-insensitive `LIKE` pattern (`%term%`) with `%`, `_`, and `\`
/// escaped. Callers must pair this with `ESCAPE '\'` in the SQL.
pub fn like_pattern(term: &str) -> String {
    let escaped = term
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}

/// Optional search/filter/pagination controls shared by list endpoints.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListParams {
    /// Free-text search term; matched against normalized columns.
    pub search: Option<String>,
    /// When true, only active (non-deactivated) records are returned.
    #[serde(default)]
    pub active_only: bool,
    /// Requested page size; clamped to `[1, MAX_PAGE_SIZE]`.
    pub limit: Option<i64>,
    /// Row offset; negatives are treated as zero.
    pub offset: Option<i64>,
}

impl ListParams {
    /// Effective, clamped page size.
    pub fn effective_limit(&self) -> i64 {
        self.limit
            .unwrap_or(DEFAULT_PAGE_SIZE)
            .clamp(1, MAX_PAGE_SIZE)
    }

    /// Effective, non-negative offset.
    pub fn effective_offset(&self) -> i64 {
        self.offset.unwrap_or(0).max(0)
    }

    /// Normalized, escaped `LIKE` pattern when a non-blank search was supplied.
    pub fn search_pattern(&self) -> Option<String> {
        self.search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| like_pattern(&normalize_name(s)))
    }
}

/// A single page of results plus the total matching count and the clamped
/// window that produced it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

/// Map a SQLite write failure to a frontend-safe error. Unique violations become
/// `conflict`; foreign-key violations become `validation_error`; anything else
/// is logged (debug builds only) and reported as a generic internal error so no
/// SQL, path, or row detail reaches the UI.
pub fn map_write_error(context: &str, error: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(db) = &error {
        match db.kind() {
            sqlx::error::ErrorKind::UniqueViolation => return AppError::conflict(),
            sqlx::error::ErrorKind::ForeignKeyViolation => return AppError::validation(),
            _ => {}
        }
    }
    super::dev_log(format_args!("{context} write failed: {error}"));
    AppError::internal()
}

/// Map a SQLite read failure to a generic internal error, logging detail only in
/// debug builds.
pub fn map_read_error(context: &str, error: sqlx::Error) -> AppError {
    super::dev_log(format_args!("{context} read failed: {error}"));
    AppError::internal()
}
