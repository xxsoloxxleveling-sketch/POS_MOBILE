use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Sqlite};

use crate::db::support::{map_read_error, map_write_error, trimmed_optional, MAX_PAGE_SIZE};
use crate::db::Database;
use crate::error::{AppError, AppResult};

const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

#[derive(Debug, Clone, Serialize, PartialEq, Eq, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseCategory {
    pub id: i64,
    pub name: String,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseListParams {
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpensePage {
    pub items: Vec<Expense>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Expense {
    pub id: i64,
    pub category_id: i64,
    pub category_name: String,
    pub expense_date: String,
    pub amount_minor: i64,
    pub payment_method: String,
    pub vendor: Option<String>,
    pub notes: Option<String>,
    pub recurring_rule_id: Option<i64>,
    pub idempotency_key: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RecurringExpenseRule {
    pub id: i64,
    pub category_id: i64,
    pub category_name: String,
    pub amount_minor: i64,
    pub payment_method: String,
    pub vendor: Option<String>,
    pub notes: Option<String>,
    pub frequency: String,
    pub start_date: String,
    pub next_due_date: String,
    pub last_generated_date: Option<String>,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateExpenseRequest {
    pub category_id: i64,
    pub expense_date: String,
    pub amount_minor: i64,
    pub payment_method: String,
    pub vendor: Option<String>,
    pub notes: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRecurringExpenseRuleRequest {
    pub category_id: i64,
    pub amount_minor: i64,
    pub payment_method: String,
    pub vendor: Option<String>,
    pub notes: Option<String>,
    pub frequency: String,
    pub start_date: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRecurringExpenseRuleRequest {
    pub category_id: i64,
    pub amount_minor: i64,
    pub payment_method: String,
    pub vendor: Option<String>,
    pub notes: Option<String>,
    pub frequency: String,
    pub start_date: String,
    pub is_active: bool,
}

#[derive(Debug)]
struct ValidatedExpense {
    category_id: i64,
    expense_date: String,
    amount_minor: i64,
    payment_method: String,
    vendor: Option<String>,
    notes: Option<String>,
    idempotency_key: String,
}

fn validate_iso_date(value: &str) -> AppResult<String> {
    let date = value.trim();
    let valid_shape = date.len() == 10
        && date.as_bytes()[4] == b'-'
        && date.as_bytes()[7] == b'-'
        && date
            .bytes()
            .enumerate()
            .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit());
    if !valid_shape {
        return Err(AppError::validation());
    }

    let year: i32 = date[0..4].parse().map_err(|_| AppError::validation())?;
    let month: u32 = date[5..7].parse().map_err(|_| AppError::validation())?;
    let day: u32 = date[8..10].parse().map_err(|_| AppError::validation())?;
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return Err(AppError::validation()),
    };
    if year <= 0 || day == 0 || day > max_day {
        return Err(AppError::validation());
    }
    Ok(date.to_string())
}

fn validate_payment_method(value: &str) -> AppResult<String> {
    let method = value.trim();
    match method {
        "cash" | "card" | "bank_transfer" | "mobile_wallet" => Ok(method.to_string()),
        _ => Err(AppError::validation()),
    }
}

fn validate_frequency(value: &str) -> AppResult<String> {
    let frequency = value.trim();
    match frequency {
        "daily" | "weekly" | "monthly" | "yearly" => Ok(frequency.to_string()),
        _ => Err(AppError::validation()),
    }
}

fn validate_common(
    category_id: i64,
    amount_minor: i64,
    payment_method: &str,
    vendor: Option<&str>,
    notes: Option<&str>,
) -> AppResult<(String, Option<String>, Option<String>)> {
    if category_id <= 0 || amount_minor <= 0 {
        return Err(AppError::validation());
    }
    Ok((
        validate_payment_method(payment_method)?,
        trimmed_optional(vendor),
        trimmed_optional(notes),
    ))
}

impl CreateExpenseRequest {
    fn validate(&self) -> AppResult<ValidatedExpense> {
        let (payment_method, vendor, notes) = validate_common(
            self.category_id,
            self.amount_minor,
            &self.payment_method,
            self.vendor.as_deref(),
            self.notes.as_deref(),
        )?;
        let idempotency_key = self.idempotency_key.trim();
        if idempotency_key.is_empty() || idempotency_key.len() > 128 {
            return Err(AppError::validation());
        }
        Ok(ValidatedExpense {
            category_id: self.category_id,
            expense_date: validate_iso_date(&self.expense_date)?,
            amount_minor: self.amount_minor,
            payment_method,
            vendor,
            notes,
            idempotency_key: idempotency_key.to_string(),
        })
    }
}

impl Database {
    pub async fn get_expense_categories(&self) -> AppResult<Vec<ExpenseCategory>> {
        sqlx::query_as(
            "SELECT id, name, is_active, created_at, updated_at
             FROM expense_categories
             ORDER BY name ASC",
        )
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("expense_categories", e))
    }

    pub async fn list_expenses(&self, params: ExpenseListParams) -> AppResult<ExpensePage> {
        let limit = params.limit.unwrap_or(100).clamp(1, MAX_PAGE_SIZE);
        let offset = params.offset.unwrap_or(0).max(0);

        let mut qb_items = sqlx::QueryBuilder::<'_, Sqlite>::new(
            "SELECT
                e.id, e.category_id, c.name as category_name, e.expense_date, e.amount_minor,
                e.payment_method, e.vendor, e.notes, e.recurring_rule_id, e.idempotency_key,
                e.created_at, e.updated_at
             FROM expenses e
             JOIN expense_categories c ON c.id = e.category_id",
        );
        let mut qb_count =
            sqlx::QueryBuilder::<'_, Sqlite>::new("SELECT COUNT(e.id) FROM expenses e");

        let mut has_clause = false;
        if let Some(ref date_from) = params.date_from {
            qb_items
                .push(" WHERE e.expense_date >= ")
                .push_bind(date_from.clone());
            qb_count
                .push(" WHERE e.expense_date >= ")
                .push_bind(date_from.clone());
            has_clause = true;
        }
        if let Some(ref date_to) = params.date_to {
            let prefix = if has_clause { " AND " } else { " WHERE " };
            qb_items
                .push(prefix)
                .push("e.expense_date <= ")
                .push_bind(date_to.clone());
            qb_count
                .push(prefix)
                .push("e.expense_date <= ")
                .push_bind(date_to.clone());
        }

        qb_items.push(" ORDER BY e.expense_date DESC, e.id DESC");
        qb_items.push(" LIMIT ").push_bind(limit);
        qb_items.push(" OFFSET ").push_bind(offset);

        let items: Vec<Expense> = qb_items
            .build_query_as()
            .fetch_all(self.pool())
            .await
            .map_err(|e| map_read_error("expenses", e))?;

        let total: i64 = qb_count
            .build_query_scalar()
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("expenses count", e))?;

        Ok(ExpensePage {
            items,
            total,
            limit,
            offset,
        })
    }

    pub async fn record_expense(&self, req: CreateExpenseRequest) -> AppResult<Expense> {
        let valid = req.validate()?;
        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|e| map_write_error("expense transaction", e))?;

        let existing: Option<Expense> = sqlx::query_as(
            "SELECT
                e.id, e.category_id, c.name as category_name, e.expense_date, e.amount_minor,
                e.payment_method, e.vendor, e.notes, e.recurring_rule_id, e.idempotency_key,
                e.created_at, e.updated_at
             FROM expenses e
             JOIN expense_categories c ON c.id = e.category_id
             WHERE e.idempotency_key = ?",
        )
        .bind(&valid.idempotency_key)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_read_error("expenses", e))?;

        if let Some(expense) = existing {
            let same_request = expense.category_id == valid.category_id
                && expense.expense_date == valid.expense_date
                && expense.amount_minor == valid.amount_minor
                && expense.payment_method == valid.payment_method
                && expense.vendor == valid.vendor
                && expense.notes == valid.notes
                && expense.recurring_rule_id.is_none();
            return if same_request {
                Ok(expense)
            } else {
                Err(AppError::conflict())
            };
        }

        let q = format!(
            "INSERT INTO expenses (category_id, expense_date, amount_minor, payment_method, vendor, notes, recurring_rule_id, idempotency_key, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, {}, {}) RETURNING id",
             NOW, NOW
        );
        let id: i64 = sqlx::query_scalar(&q)
            .bind(valid.category_id)
            .bind(&valid.expense_date)
            .bind(valid.amount_minor)
            .bind(&valid.payment_method)
            .bind(&valid.vendor)
            .bind(&valid.notes)
            .bind(&valid.idempotency_key)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_write_error("expenses", e))?;

        let expense: Expense = sqlx::query_as(
            "SELECT
                e.id, e.category_id, c.name as category_name, e.expense_date, e.amount_minor,
                e.payment_method, e.vendor, e.notes, e.recurring_rule_id, e.idempotency_key,
                e.created_at, e.updated_at
             FROM expenses e
             JOIN expense_categories c ON c.id = e.category_id
             WHERE e.id = ?",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_read_error("expenses", e))?;

        tx.commit()
            .await
            .map_err(|e| map_write_error("expense transaction", e))?;
        Ok(expense)
    }

    pub async fn list_recurring_rules(&self) -> AppResult<Vec<RecurringExpenseRule>> {
        sqlx::query_as(
            "SELECT
                r.id, r.category_id, c.name as category_name, r.amount_minor,
                r.payment_method, r.vendor, r.notes, r.frequency, r.start_date,
                r.next_due_date, r.last_generated_date, r.is_active,
                r.created_at, r.updated_at
             FROM recurring_expense_rules r
             JOIN expense_categories c ON c.id = r.category_id
             ORDER BY r.is_active DESC, r.next_due_date ASC",
        )
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("recurring_expense_rules", e))
    }

    pub async fn create_recurring_rule(
        &self,
        req: CreateRecurringExpenseRuleRequest,
    ) -> AppResult<RecurringExpenseRule> {
        let (payment_method, vendor, notes) = validate_common(
            req.category_id,
            req.amount_minor,
            &req.payment_method,
            req.vendor.as_deref(),
            req.notes.as_deref(),
        )?;
        let frequency = validate_frequency(&req.frequency)?;
        let start_date = validate_iso_date(&req.start_date)?;
        let q = format!(
            "INSERT INTO recurring_expense_rules (category_id, amount_minor, payment_method, vendor, notes, frequency, start_date, next_due_date, last_generated_date, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, {}, {}) RETURNING id",
             NOW, NOW
        );

        let id: i64 = sqlx::query_scalar(&q)
            .bind(req.category_id)
            .bind(req.amount_minor)
            .bind(&payment_method)
            .bind(&vendor)
            .bind(&notes)
            .bind(&frequency)
            .bind(&start_date)
            .bind(&start_date)
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_write_error("recurring_expense_rules", e))?;

        self.get_recurring_rule(id).await
    }

    pub async fn update_recurring_rule(
        &self,
        id: i64,
        req: UpdateRecurringExpenseRuleRequest,
    ) -> AppResult<RecurringExpenseRule> {
        if id <= 0 {
            return Err(AppError::validation());
        }
        let (payment_method, vendor, notes) = validate_common(
            req.category_id,
            req.amount_minor,
            &req.payment_method,
            req.vendor.as_deref(),
            req.notes.as_deref(),
        )?;
        let frequency = validate_frequency(&req.frequency)?;
        let start_date = validate_iso_date(&req.start_date)?;
        let interval = match frequency.as_str() {
            "daily" => "+1 day",
            "weekly" => "+7 days",
            "monthly" => "+1 month",
            "yearly" => "+1 year",
            _ => unreachable!("frequency was validated"),
        };
        let q = format!(
            "UPDATE recurring_expense_rules
             SET category_id = ?, amount_minor = ?, payment_method = ?, vendor = ?, notes = ?,
                 frequency = ?, start_date = ?,
                 next_due_date = CASE
                     WHEN last_generated_date IS NULL THEN ?
                     ELSE date(last_generated_date, ?)
                 END,
                 is_active = ?, updated_at = {}
             WHERE id = ?",
            NOW
        );

        let result = sqlx::query(&q)
            .bind(req.category_id)
            .bind(req.amount_minor)
            .bind(&payment_method)
            .bind(&vendor)
            .bind(&notes)
            .bind(&frequency)
            .bind(&start_date)
            .bind(&start_date)
            .bind(interval)
            .bind(if req.is_active { 1 } else { 0 })
            .bind(id)
            .execute(self.pool())
            .await
            .map_err(|e| map_write_error("recurring_expense_rules", e))?;

        if result.rows_affected() == 0 {
            return Err(AppError::not_found());
        }

        self.get_recurring_rule(id).await
    }

    async fn get_recurring_rule(&self, id: i64) -> AppResult<RecurringExpenseRule> {
        sqlx::query_as(
            "SELECT
                r.id, r.category_id, c.name as category_name, r.amount_minor,
                r.payment_method, r.vendor, r.notes, r.frequency, r.start_date,
                r.next_due_date, r.last_generated_date, r.is_active,
                r.created_at, r.updated_at
             FROM recurring_expense_rules r
             JOIN expense_categories c ON c.id = r.category_id
             WHERE r.id = ?",
        )
        .bind(id)
        .fetch_one(self.pool())
        .await
        .map_err(|e| map_read_error("recurring_expense_rules", e))
    }

    pub async fn generate_due_recurring_expenses(&self) -> AppResult<i64> {
        // Fetch current date from sqlite
        let today: String = sqlx::query_scalar("SELECT date('now')")
            .fetch_one(self.pool())
            .await
            .map_err(|e| map_read_error("date", e))?;

        let mut tx = self
            .pool()
            .begin()
            .await
            .map_err(|e| map_write_error("transaction", e))?;

        // Fetch all rules that are active and due on or before today
        let due_rules: Vec<RecurringExpenseRule> = sqlx::query_as(
            "SELECT
                r.id, r.category_id, c.name as category_name, r.amount_minor,
                r.payment_method, r.vendor, r.notes, r.frequency, r.start_date,
                r.next_due_date, r.last_generated_date, r.is_active,
                r.created_at, r.updated_at
             FROM recurring_expense_rules r
             JOIN expense_categories c ON c.id = r.category_id
             WHERE r.is_active = 1 AND r.next_due_date <= ?
             ORDER BY r.id ASC",
        )
        .bind(&today)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| map_read_error("recurring_expense_rules", e))?;

        let mut generated_count = 0;

        for rule in due_rules {
            let mut current_due = rule.next_due_date.clone();
            let mut last_generated: Option<String> = None;
            let mut safety_limit = 365 * 2;

            while current_due <= today && safety_limit > 0 {
                safety_limit -= 1;
                let idempotency_key = format!("rule_{}_{}", rule.id, current_due);

                let q = format!(
                    "INSERT INTO expenses (category_id, expense_date, amount_minor, payment_method, vendor, notes, recurring_rule_id, idempotency_key, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, {}, {})",
                     NOW, NOW
                );

                let res = sqlx::query(&q)
                    .bind(rule.category_id)
                    .bind(&current_due)
                    .bind(rule.amount_minor)
                    .bind(&rule.payment_method)
                    .bind(&rule.vendor)
                    .bind(&rule.notes)
                    .bind(rule.id)
                    .bind(&idempotency_key)
                    .execute(&mut *tx)
                    .await;

                match res {
                    Ok(_) => {
                        generated_count += 1;
                    }
                    Err(e)
                        if matches!(
                            &e,
                            sqlx::Error::Database(db)
                                if db.kind() == sqlx::error::ErrorKind::UniqueViolation
                        ) => {}
                    Err(e) => return Err(map_write_error("recurring expense", e)),
                }

                last_generated = Some(current_due.clone());

                let interval = match rule.frequency.as_str() {
                    "daily" => "+1 day",
                    "weekly" => "+7 days",
                    "monthly" => "+1 month",
                    "yearly" => "+1 year",
                    _ => "+1 day",
                };

                let next_date_res: (String,) = sqlx::query_as("SELECT date(?, ?)")
                    .bind(&current_due)
                    .bind(interval)
                    .fetch_one(&mut *tx)
                    .await
                    .map_err(|e| map_write_error("date_calc", e))?;

                current_due = next_date_res.0;
            }

            if let Some(last_gen) = last_generated {
                let q = format!(
                    "UPDATE recurring_expense_rules
                     SET next_due_date = ?, last_generated_date = ?, updated_at = {}
                     WHERE id = ?",
                    NOW
                );
                sqlx::query(&q)
                    .bind(&current_due)
                    .bind(&last_gen)
                    .bind(rule.id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| map_write_error("recurring_expense_rules", e))?;
            }
        }

        tx.commit()
            .await
            .map_err(|e| map_write_error("transaction", e))?;

        Ok(generated_count)
    }
}

#[cfg(test)]
#[path = "expenses_tests.rs"]
mod expenses_tests;
