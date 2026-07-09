use serde::Serialize;

use crate::db::DatabaseError;

pub type AppResult<T> = Result<T, AppError>;

/// Frontend-safe error. Carries only a stable code and a generic message so
/// that database detail (paths, SQL, row data) never leaks to the UI.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: &'static str,
    pub message: &'static str,
}

impl AppError {
    pub fn internal() -> Self {
        Self {
            code: "internal_error",
            message: "The application could not complete the request.",
        }
    }

    pub fn database_connection() -> Self {
        Self {
            code: "database_connection_error",
            message: "The database is unavailable.",
        }
    }

    pub fn migration() -> Self {
        Self {
            code: "migration_error",
            message: "The database could not be prepared.",
        }
    }

    pub fn initialization() -> Self {
        Self {
            code: "initialization_error",
            message: "The database could not be initialized.",
        }
    }

    pub fn validation() -> Self {
        Self {
            code: "validation_error",
            message: "The request was not valid.",
        }
    }

    pub fn not_found() -> Self {
        Self {
            code: "not_found",
            message: "The requested record was not found.",
        }
    }

    pub fn conflict() -> Self {
        Self {
            code: "conflict",
            message: "The request conflicts with an existing record.",
        }
    }

    pub fn checkout_key_conflict() -> Self {
        Self {
            code: "conflict",
            message: "This checkout key was already used for a different sale.",
        }
    }

    pub fn return_key_conflict() -> Self {
        Self {
            code: "conflict",
            message: "This return key was already used for a different return.",
        }
    }

    pub fn invalid_state() -> Self {
        Self {
            code: "invalid_state",
            message: "The record is not in a valid state for this action.",
        }
    }

    pub fn insufficient_stock() -> Self {
        Self {
            code: "insufficient_stock",
            message: "There is not enough stock to complete the request.",
        }
    }

    pub fn payment_mismatch() -> Self {
        Self {
            code: "payment_mismatch",
            message: "The payment amounts do not reconcile with the total.",
        }
    }
}

impl From<DatabaseError> for AppError {
    fn from(error: DatabaseError) -> Self {
        match error {
            DatabaseError::Connection => Self::database_connection(),
            DatabaseError::Migration => Self::migration(),
            DatabaseError::Query => Self::internal(),
        }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}
