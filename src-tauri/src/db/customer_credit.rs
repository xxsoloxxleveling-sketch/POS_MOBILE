use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Sqlite};

use super::store_settings::StoreSettings;
use super::support::{map_read_error, map_write_error, trimmed_optional};
use super::Database;
use crate::error::{AppError, AppResult};

const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerCreditPaymentReceiptSnapshotV1 {
    pub version: i64,
    pub payment_id: i64,
    pub payment_number: String,
    pub store_name: String,
    pub currency_code: String,
    pub receipt_footer: Option<String>,
    pub customer_id: i64,
    pub customer_name: String,
    pub customer_phone: Option<String>,
    pub opening_balance_minor: i64,
    pub cash_received_minor: i64,
    pub card_received_minor: i64,
    pub cash_applied_minor: i64,
    pub card_applied_minor: i64,
    pub amount_applied_minor: i64,
    pub change_returned_minor: i64,
    pub closing_balance_minor: i64,
    pub card_reference: Option<String>,
    pub cashier_label: String,
    pub note: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordCustomerCreditPaymentRequest {
    pub customer_id: i64,
    pub cash_received_minor: i64,
    pub card_received_minor: i64,
    pub card_reference: Option<String>,
    pub cashier_label: String,
    pub note: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditStatementRow {
    pub ledger_id: i64,
    pub created_at: String,
    pub entry_type: String,
    pub source_type: String,
    pub reference_number: Option<String>,
    pub description: String,
    pub increase_minor: Option<i64>,
    pub decrease_minor: Option<i64>,
    pub balance_before_minor: i64,
    pub balance_after_minor: i64,
    pub actor_label: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditStatementResponse {
    pub customer_id: i64,
    pub customer_name: String,
    pub current_balance_minor: i64,
    pub page_newest_balance_minor: i64,
    pub page_oldest_opening_balance_minor: i64,
    pub total_count: i64,
    pub limit: i64,
    pub offset: i64,
    pub rows: Vec<CreditStatementRow>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerCreditSummary {
    pub customer_id: i64,
    pub current_balance_minor: i64,
    pub credit_limit_minor: Option<i64>,
    pub available_credit_minor: Option<i64>,
    pub over_limit_minor: Option<i64>,
    pub total_credit_issued_minor: i64,
    pub total_repayments_minor: i64,
    pub entry_count: i64,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct OutstandingCreditRow {
    pub customer_id: i64,
    pub customer_name: String,
    pub phone: Option<String>,
    pub outstanding_balance_minor: i64,
    pub last_payment_date: Option<String>,
    pub total_credit_issued_minor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditAgingRow {
    pub customer_id: i64,
    pub customer_name: String,
    pub phone: Option<String>,
    pub total_outstanding_minor: i64,
    pub days_30_minor: i64,
    pub days_60_minor: i64,
    pub days_90_minor: i64,
    pub days_90_plus_minor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditSummaryReport {
    pub total_outstanding_minor: i64,
    pub customers_with_balance: i64,
    pub average_outstanding_minor: i64,
    pub largest_outstanding_minor: i64,
    pub last_payment_activity_date: Option<String>,
}

pub async fn verify_and_calculate_credit_balance<'e, E>(
    executor: E,
    customer_id: i64,
) -> AppResult<i64>
where
    E: sqlx::Executor<'e, Database = Sqlite>,
{
    #[derive(FromRow)]
    struct LedgerRow {
        direction: String,
        amount_minor: i64,
        balance_after_minor: i64,
    }

    let rows: Vec<LedgerRow> = sqlx::query_as(
        "SELECT direction, amount_minor, balance_after_minor \
         FROM customer_credit_ledger \
         WHERE customer_id = ? ORDER BY id ASC",
    )
    .bind(customer_id)
    .fetch_all(executor)
    .await
    .map_err(|e| map_read_error("customer_credit_ledger", e))?;

    let mut running_balance = 0i64;

    for row in rows {
        if row.direction == "increase" {
            running_balance = running_balance
                .checked_add(row.amount_minor)
                .ok_or_else(AppError::internal)?;
        } else if row.direction == "decrease" {
            running_balance = running_balance
                .checked_sub(row.amount_minor)
                .ok_or_else(AppError::internal)?;
        } else {
            return Err(AppError::internal());
        }

        if running_balance < 0 {
            return Err(AppError::internal());
        }

        if running_balance != row.balance_after_minor {
            return Err(AppError::internal());
        }
    }

    Ok(running_balance)
}

impl Database {
    pub async fn record_customer_credit_payment(
        &self,
        request: RecordCustomerCreditPaymentRequest,
    ) -> AppResult<CustomerCreditPaymentReceiptSnapshotV1> {
        let key = request.idempotency_key.trim();
        if key.is_empty() || key.len() > 128 {
            return Err(AppError::validation());
        }

        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_write_error("transaction", e))?;

        // 1. Check idempotency exact match
        #[derive(FromRow)]
        struct ExistingPayment {
            customer_id: i64,
            cash_received_minor: i64,
            card_received_minor: i64,
            card_reference: Option<String>,
            cashier_label_snapshot: String,
            note_snapshot: Option<String>,
            receipt_snapshot_json: String,
        }

        let existing: Option<ExistingPayment> = sqlx::query_as(
            "SELECT customer_id, cash_received_minor, card_received_minor, card_reference, \
             cashier_label_snapshot, note_snapshot, receipt_snapshot_json \
             FROM customer_credit_payments WHERE idempotency_key = ?",
        )
        .bind(key)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_read_error("customer_credit_payments", e))?;

        let cashier = request.cashier_label.trim();
        let card_ref = trimmed_optional(request.card_reference.as_deref());
        let note = trimmed_optional(request.note.as_deref());

        if let Some(e) = existing {
            let match_customer = e.customer_id == request.customer_id;
            let match_cash = e.cash_received_minor == request.cash_received_minor;
            let match_card = e.card_received_minor == request.card_received_minor;
            let match_ref = e.card_reference.as_deref() == card_ref.as_deref();
            let match_cashier = e.cashier_label_snapshot.as_str() == cashier;
            let match_note = e.note_snapshot.as_deref() == note.as_deref();

            if match_customer
                && match_cash
                && match_card
                && match_ref
                && match_cashier
                && match_note
            {
                let receipt: CustomerCreditPaymentReceiptSnapshotV1 =
                    serde_json::from_str(&e.receipt_snapshot_json)
                        .map_err(|_| AppError::internal())?;
                return Ok(receipt);
            } else {
                return Err(AppError::conflict());
            }
        }

        if request.cash_received_minor < 0 || request.card_received_minor < 0 {
            return Err(AppError::validation());
        }
        let total_received = request
            .cash_received_minor
            .checked_add(request.card_received_minor)
            .ok_or_else(AppError::validation)?;
        if total_received <= 0 {
            return Err(AppError::validation());
        }
        if request.card_received_minor > 0 && card_ref.is_none() {
            return Err(AppError::validation());
        }

        // 2. Fetch customer (must be active for new payment)
        #[derive(FromRow)]
        struct CustomerInfo {
            name: String,
            phone: Option<String>,
            is_active: i64,
        }

        let customer: CustomerInfo =
            sqlx::query_as("SELECT name, phone, is_active FROM customers WHERE id = ?")
                .bind(request.customer_id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| map_read_error("customers", e))?
                .ok_or_else(AppError::not_found)?;

        if customer.is_active != 1 {
            return Err(AppError::validation());
        }

        // 3. Store settings
        let settings: StoreSettings = sqlx::query_as(
            "SELECT store_name, currency_code, locale, timezone, \
             tax_enabled, default_tax_rate_basis_points, daily_sales_target_minor, \
             receipt_footer, created_at, updated_at \
             FROM store_settings WHERE id = 1",
        )
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_read_error("store_settings", e))?;

        // 4. Verify and get balance
        let opening_balance =
            verify_and_calculate_credit_balance(&mut *tx, request.customer_id).await?;

        if opening_balance <= 0 {
            return Err(AppError::validation());
        }

        let total_received = request
            .cash_received_minor
            .saturating_add(request.card_received_minor);
        if total_received > opening_balance {
            return Err(AppError::validation());
        }

        // 5. Card-first allocation
        let card_applied = std::cmp::min(request.card_received_minor, opening_balance);
        let remaining_after_card = opening_balance
            .checked_sub(card_applied)
            .ok_or_else(AppError::internal)?;
        let cash_applied = std::cmp::min(request.cash_received_minor, remaining_after_card);
        let change_returned = request
            .cash_received_minor
            .checked_sub(cash_applied)
            .ok_or_else(AppError::internal)?;
        let amount_applied = card_applied
            .checked_add(cash_applied)
            .ok_or_else(AppError::internal)?;
        let closing_balance = opening_balance
            .checked_sub(amount_applied)
            .ok_or_else(AppError::internal)?;

        if amount_applied <= 0 {
            return Err(AppError::internal());
        }

        // 6. Insert payment with unique temporary payment number
        let temporary_num = format!("pending-cp-{}", key);
        let payment_id: i64 = sqlx::query_scalar(&format!(
            "INSERT INTO customer_credit_payments \
             (payment_number, customer_id, idempotency_key, \
              cash_received_minor, card_received_minor, cash_applied_minor, card_applied_minor, \
              amount_applied_minor, change_returned_minor, opening_balance_minor, closing_balance_minor, \
              card_reference, cashier_label_snapshot, note_snapshot, receipt_snapshot_version, receipt_snapshot_json, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '{{}}', {NOW}) RETURNING id"
        ))
        .bind(&temporary_num)
        .bind(request.customer_id)
        .bind(key)
        .bind(request.cash_received_minor)
        .bind(request.card_received_minor)
        .bind(cash_applied)
        .bind(card_applied)
        .bind(amount_applied)
        .bind(change_returned)
        .bind(opening_balance)
        .bind(closing_balance)
        .bind(&card_ref)
        .bind(cashier)
        .bind(&note)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_write_error("customer_credit_payments", e))?;

        // 7. Update payment_number
        let payment_number = format!("CP{:08}", payment_id);
        sqlx::query("UPDATE customer_credit_payments SET payment_number = ? WHERE id = ?")
            .bind(&payment_number)
            .bind(payment_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("customer_credit_payments", e))?;

        // 8. Insert ledger decrease
        sqlx::query(&format!(
            "INSERT INTO customer_credit_ledger \
             (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
             VALUES (?, 'credit_payment', ?, 'decrease', ?, ?, {NOW})"
        ))
        .bind(request.customer_id)
        .bind(payment_id)
        .bind(amount_applied)
        .bind(closing_balance)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_write_error("customer_credit_ledger", e))?;

        // 9. Build receipt
        let created_at: String =
            sqlx::query_scalar("SELECT created_at FROM customer_credit_payments WHERE id = ?")
                .bind(payment_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| map_read_error("customer_credit_payments", e))?;

        let receipt = CustomerCreditPaymentReceiptSnapshotV1 {
            version: 1,
            payment_id,
            payment_number,
            store_name: settings.store_name,
            currency_code: settings.currency_code,
            receipt_footer: settings.receipt_footer,
            customer_id: request.customer_id,
            customer_name: customer.name,
            customer_phone: customer.phone,
            opening_balance_minor: opening_balance,
            cash_received_minor: request.cash_received_minor,
            card_received_minor: request.card_received_minor,
            cash_applied_minor: cash_applied,
            card_applied_minor: card_applied,
            amount_applied_minor: amount_applied,
            change_returned_minor: change_returned,
            closing_balance_minor: closing_balance,
            card_reference: card_ref,
            cashier_label: cashier.to_string(),
            note,
            created_at,
        };

        let receipt_json = serde_json::to_string(&receipt).map_err(|_| AppError::internal())?;

        // 10. Update receipt json
        sqlx::query("UPDATE customer_credit_payments SET receipt_snapshot_json = ? WHERE id = ?")
            .bind(&receipt_json)
            .bind(payment_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_write_error("customer_credit_payments", e))?;

        tx.commit()
            .await
            .map_err(|e| map_write_error("transaction", e))?;

        Ok(receipt)
    }

    pub async fn get_customer_credit_payment_receipt(
        &self,
        payment_id: i64,
    ) -> AppResult<CustomerCreditPaymentReceiptSnapshotV1> {
        let json: String = sqlx::query_scalar(
            "SELECT receipt_snapshot_json FROM customer_credit_payments WHERE id = ?",
        )
        .bind(payment_id)
        .fetch_optional(self.pool())
        .await
        .map_err(|e| map_read_error("customer_credit_payments", e))?
        .ok_or_else(AppError::not_found)?;

        serde_json::from_str(&json).map_err(|_| AppError::internal())
    }

    pub async fn get_customer_credit_summary(
        &self,
        customer_id: i64,
    ) -> AppResult<CustomerCreditSummary> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_write_error("transaction", e))?;

        let current_balance_minor =
            verify_and_calculate_credit_balance(&mut *tx, customer_id).await?;

        #[derive(FromRow)]
        struct CustomerLimit {
            credit_limit_minor: Option<i64>,
        }
        let limit_row: CustomerLimit =
            sqlx::query_as("SELECT credit_limit_minor FROM customers WHERE id = ?")
                .bind(customer_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| map_read_error("customers", e))?;

        let credit_limit_minor = limit_row.credit_limit_minor;
        let available_credit_minor = credit_limit_minor
            .map(|limit| std::cmp::max(0, limit.saturating_sub(current_balance_minor)));
        let over_limit_minor = credit_limit_minor
            .map(|limit| std::cmp::max(0, current_balance_minor.saturating_sub(limit)));

        #[derive(FromRow)]
        struct SummaryTotals {
            issued: Option<i64>,
            repayments: Option<i64>,
            entry_count: i64,
        }
        let totals: SummaryTotals = sqlx::query_as(
            "SELECT \
             SUM(CASE WHEN direction = 'increase' THEN amount_minor ELSE 0 END) AS issued, \
             SUM(CASE WHEN direction = 'decrease' AND source_type = 'credit_payment' THEN amount_minor ELSE 0 END) AS repayments, \
             COUNT(*) AS entry_count \
             FROM customer_credit_ledger WHERE customer_id = ?"
        )
        .bind(customer_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| map_read_error("customer_credit_ledger", e))?;

        tx.rollback().await.ok(); // read-only

        Ok(CustomerCreditSummary {
            customer_id,
            current_balance_minor,
            credit_limit_minor,
            available_credit_minor,
            over_limit_minor,
            total_credit_issued_minor: totals.issued.unwrap_or(0),
            total_repayments_minor: totals.repayments.unwrap_or(0),
            entry_count: totals.entry_count,
        })
    }

    pub async fn get_customer_credit_statement(
        &self,
        customer_id: i64,
        page: i64,
        limit: i64,
    ) -> AppResult<CreditStatementResponse> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_write_error("transaction", e))?;

        // 1. Verify balance first
        let current_balance_minor =
            verify_and_calculate_credit_balance(&mut *tx, customer_id).await?;

        // 2. Fetch customer name
        let customer_name: String = sqlx::query_scalar("SELECT name FROM customers WHERE id = ?")
            .bind(customer_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_read_error("customers", e))?;

        // 3. Paginate
        let offset = page.saturating_sub(1).saturating_mul(limit);

        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM customer_credit_ledger WHERE customer_id = ?")
                .bind(customer_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| map_read_error("customer_credit_ledger", e))?;

        #[derive(FromRow)]
        struct LedgerRow {
            id: i64,
            created_at: String,
            direction: String,
            source_type: String,
            source_id: i64,
            amount_minor: i64,
            balance_after_minor: i64,
            note: Option<String>,
        }

        let db_rows: Vec<LedgerRow> = sqlx::query_as(
            "SELECT id, created_at, direction, source_type, source_id, amount_minor, balance_after_minor, note \
             FROM customer_credit_ledger \
             WHERE customer_id = ? \
             ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"
        )
        .bind(customer_id)
        .bind(limit)
        .bind(offset)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| map_read_error("customer_credit_ledger", e))?;

        let mut rows = Vec::with_capacity(db_rows.len());
        let mut page_newest_balance_minor = current_balance_minor; // default if no rows
        let mut page_oldest_opening_balance_minor = current_balance_minor;

        if let Some(first) = db_rows.first() {
            page_newest_balance_minor = first.balance_after_minor;
        }

        for r in db_rows {
            let increase_minor = if r.direction == "increase" {
                Some(r.amount_minor)
            } else {
                None
            };
            let decrease_minor = if r.direction == "decrease" {
                Some(r.amount_minor)
            } else {
                None
            };

            let balance_before_minor = if r.direction == "increase" {
                r.balance_after_minor
                    .checked_sub(r.amount_minor)
                    .unwrap_or(0)
            } else {
                r.balance_after_minor
                    .checked_add(r.amount_minor)
                    .unwrap_or(0)
            };

            page_oldest_opening_balance_minor = balance_before_minor;

            let mut reference_number: Option<String> = None;
            let mut actor_label: Option<String> = None;
            let mut description = format!("{} entry", r.source_type);

            match r.source_type.as_str() {
                "sale" => {
                    description = "Sale Credit".to_string();
                    let (rec, actor): (Option<String>, Option<String>) = sqlx::query_as(
                        "SELECT receipt_number, cashier_label_snapshot FROM sales WHERE id = ?",
                    )
                    .bind(r.source_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|e| map_read_error("sales", e))?
                    .unwrap_or((None, None));
                    reference_number = rec;
                    actor_label = actor;
                }
                "sale_return" => {
                    description = "Sale Return".to_string();
                    let (ret,): (Option<String>,) =
                        sqlx::query_as("SELECT return_number FROM sale_returns WHERE id = ?")
                            .bind(r.source_id)
                            .fetch_optional(&mut *tx)
                            .await
                            .map_err(|e| map_read_error("sale_returns", e))?
                            .unwrap_or((None,));
                    reference_number = ret;
                }
                "credit_payment" => {
                    description = "Credit Repayment".to_string();
                    let (pay, actor): (Option<String>, Option<String>) = sqlx::query_as(
                        "SELECT payment_number, cashier_label_snapshot FROM customer_credit_payments WHERE id = ?"
                    )
                    .bind(r.source_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|e| map_read_error("customer_credit_payments", e))?
                    .unwrap_or((None, None));
                    reference_number = pay;
                    actor_label = actor;
                }
                "repair" => {
                    description = "Repair Credit".to_string();
                    let (rep, actor): (Option<String>, Option<String>) = sqlx::query_as(
                        "SELECT repair_number, cashier_label_snapshot FROM repair_jobs WHERE id = ?"
                    )
                    .bind(r.source_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|e| map_read_error("repair_jobs", e))?
                    .unwrap_or((None, None));
                    reference_number = rep;
                    actor_label = actor;
                }
                "adjustment" => {
                    description = "Adjustment".to_string();
                }
                _ => {
                    description = format!("Unknown source ({})", r.source_type);
                }
            }

            rows.push(CreditStatementRow {
                ledger_id: r.id,
                created_at: r.created_at,
                entry_type: r.direction,
                source_type: r.source_type,
                reference_number,
                description,
                increase_minor,
                decrease_minor,
                balance_before_minor,
                balance_after_minor: r.balance_after_minor,
                actor_label,
                note: r.note,
            });
        }

        tx.rollback().await.ok();

        Ok(CreditStatementResponse {
            customer_id,
            customer_name,
            current_balance_minor,
            page_newest_balance_minor,
            page_oldest_opening_balance_minor,
            total_count: count,
            limit,
            offset,
            rows,
        })
    }

    pub async fn get_outstanding_credit_report(&self) -> AppResult<Vec<OutstandingCreditRow>> {
        let rows = sqlx::query_as(
            "SELECT
                c.id as customer_id,
                c.name as customer_name,
                c.phone,
                SUM(CASE WHEN l.direction = 'increase' THEN l.amount_minor ELSE -l.amount_minor END) as outstanding_balance_minor,
                MAX(CASE WHEN l.source_type = 'credit_payment' THEN l.created_at ELSE NULL END) as last_payment_date,
                SUM(CASE WHEN l.direction = 'increase' THEN l.amount_minor ELSE 0 END) as total_credit_issued_minor
             FROM customers c
             JOIN customer_credit_ledger l ON l.customer_id = c.id
             GROUP BY c.id
             HAVING outstanding_balance_minor > 0
             ORDER BY outstanding_balance_minor DESC"
        )
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("customer_credit_ledger", e))?;

        Ok(rows)
    }

    pub async fn get_customer_credit_summary_report(&self) -> AppResult<CreditSummaryReport> {
        let rows = self.get_outstanding_credit_report().await?;

        let customers_with_balance = rows.len() as i64;
        let mut total_outstanding_minor = 0_i64;
        let mut largest_outstanding_minor = 0_i64;
        let mut last_payment_activity_date: Option<String> = None;

        for r in &rows {
            total_outstanding_minor = total_outstanding_minor
                .checked_add(r.outstanding_balance_minor)
                .ok_or_else(AppError::validation)?;
            if r.outstanding_balance_minor > largest_outstanding_minor {
                largest_outstanding_minor = r.outstanding_balance_minor;
            }
            if let Some(date) = &r.last_payment_date {
                if let Some(existing) = &last_payment_activity_date {
                    if date > existing {
                        last_payment_activity_date = Some(date.clone());
                    }
                } else {
                    last_payment_activity_date = Some(date.clone());
                }
            }
        }

        let average_outstanding_minor = if customers_with_balance > 0 {
            total_outstanding_minor / customers_with_balance
        } else {
            0
        };

        Ok(CreditSummaryReport {
            total_outstanding_minor,
            customers_with_balance,
            average_outstanding_minor,
            largest_outstanding_minor,
            last_payment_activity_date,
        })
    }

    pub async fn get_credit_aging_report(&self) -> AppResult<Vec<CreditAgingRow>> {
        #[derive(FromRow)]
        struct LedgerEntry {
            customer_id: i64,
            customer_name: String,
            phone: Option<String>,
            direction: String,
            amount_minor: i64,
            days_old: i64,
        }

        let entries: Vec<LedgerEntry> = sqlx::query_as(
            "SELECT
                c.id as customer_id,
                c.name as customer_name,
                c.phone,
                l.direction,
                l.amount_minor,
                CAST((julianday('now') - julianday(l.created_at)) AS INTEGER) as days_old
             FROM customers c
             JOIN customer_credit_ledger l ON l.customer_id = c.id
             ORDER BY c.id ASC, l.id ASC",
        )
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("customer_credit_ledger", e))?;

        type AgingAccumulator = (String, Option<String>, Vec<(i64, i64)>, i64);
        let mut map: std::collections::HashMap<i64, AgingAccumulator> =
            std::collections::HashMap::new();

        for e in entries {
            let entry =
                map.entry(e.customer_id)
                    .or_insert((e.customer_name, e.phone, Vec::new(), 0));
            if e.direction == "increase" {
                entry.2.push((e.amount_minor, e.days_old));
            } else if e.direction == "decrease" {
                entry.3 = entry
                    .3
                    .checked_add(e.amount_minor)
                    .ok_or_else(AppError::validation)?;
            }
        }

        let mut reports = Vec::new();

        for (id, (name, phone, mut increases, mut total_payments)) in map {
            for (amount, _) in &mut increases {
                if total_payments <= 0 {
                    break;
                }
                if total_payments >= *amount {
                    total_payments = total_payments
                        .checked_sub(*amount)
                        .ok_or_else(AppError::validation)?;
                    *amount = 0;
                } else {
                    *amount = amount
                        .checked_sub(total_payments)
                        .ok_or_else(AppError::validation)?;
                    total_payments = 0;
                }
            }

            let mut r = CreditAgingRow {
                customer_id: id,
                customer_name: name,
                phone,
                total_outstanding_minor: 0,
                days_30_minor: 0,
                days_60_minor: 0,
                days_90_minor: 0,
                days_90_plus_minor: 0,
            };

            for (amount, days_old) in increases {
                if amount > 0 {
                    r.total_outstanding_minor = r
                        .total_outstanding_minor
                        .checked_add(amount)
                        .ok_or_else(AppError::validation)?;
                    if days_old <= 30 {
                        r.days_30_minor = r
                            .days_30_minor
                            .checked_add(amount)
                            .ok_or_else(AppError::validation)?;
                    } else if days_old <= 60 {
                        r.days_60_minor = r
                            .days_60_minor
                            .checked_add(amount)
                            .ok_or_else(AppError::validation)?;
                    } else if days_old <= 90 {
                        r.days_90_minor = r
                            .days_90_minor
                            .checked_add(amount)
                            .ok_or_else(AppError::validation)?;
                    } else {
                        r.days_90_plus_minor = r
                            .days_90_plus_minor
                            .checked_add(amount)
                            .ok_or_else(AppError::validation)?;
                    }
                }
            }

            if r.total_outstanding_minor > 0 {
                reports.push(r);
            }
        }

        reports.sort_by_key(|row| std::cmp::Reverse(row.total_outstanding_minor));

        Ok(reports)
    }
}

#[cfg(test)]
#[path = "customer_credit_tests.rs"]
mod customer_credit_tests;
