use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use super::support::map_read_error;
use super::Database;
use crate::error::{AppError, AppResult};

const MAX_REPORT_DAYS: i64 = 366;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReportDateRange {
    pub start_date: String,
    pub end_date: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseCategoryTotal {
    pub category_id: i64,
    pub category_name: String,
    pub amount_minor: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProfitLossReport {
    pub range: ReportDateRange,
    pub currency_code: String,
    pub sale_revenue_minor: i64,
    pub repair_revenue_minor: i64,
    pub gross_sales_minor: i64,
    pub return_deductions_minor: i64,
    pub net_sales_minor: i64,
    pub sale_cogs_minor: i64,
    pub repair_cogs_minor: i64,
    pub returned_cogs_minor: i64,
    pub cogs_minor: i64,
    pub gross_profit_minor: i64,
    pub expense_total_minor: i64,
    pub net_profit_minor: i64,
    pub expense_categories: Vec<ExpenseCategoryTotal>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PaymentReconciliationRow {
    pub method: String,
    pub sale_incoming_minor: i64,
    pub repair_incoming_minor: i64,
    pub credit_collection_incoming_minor: i64,
    pub credit_issued_minor: i64,
    pub sale_refund_outgoing_minor: i64,
    pub repair_refund_outgoing_minor: i64,
    pub change_outgoing_minor: i64,
    pub expense_outgoing_minor: i64,
    pub credit_adjustment_outgoing_minor: i64,
    pub total_incoming_minor: i64,
    pub total_outgoing_minor: i64,
    pub net_minor: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PaymentReconciliationReport {
    pub range: ReportDateRange,
    pub currency_code: String,
    pub rows: Vec<PaymentReconciliationRow>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InventoryValuationReport {
    pub currency_code: String,
    pub included_item_count: i64,
    pub positive_quantity_units: i64,
    pub inventory_value_minor: i64,
    pub zero_quantity_item_count: i64,
    pub negative_quantity_item_count: i64,
    pub negative_quantity_units: i64,
    pub excluded_inactive_item_count: i64,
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

fn sum_checked(values: impl IntoIterator<Item = i64>) -> AppResult<i64> {
    values.into_iter().try_fold(0_i64, checked_add)
}

fn parse_iso_date(value: &str) -> AppResult<(i32, u32, u32)> {
    let bytes = value.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes
            .iter()
            .enumerate()
            .any(|(index, byte)| index != 4 && index != 7 && !byte.is_ascii_digit())
    {
        return Err(AppError::validation());
    }
    let year: i32 = value[0..4].parse().map_err(|_| AppError::validation())?;
    let month: u32 = value[5..7].parse().map_err(|_| AppError::validation())?;
    let day: u32 = value[8..10].parse().map_err(|_| AppError::validation())?;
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
    Ok((year, month, day))
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let adjusted_year = i64::from(year) - i64::from(month <= 2);
    let era = if adjusted_year >= 0 {
        adjusted_year
    } else {
        adjusted_year - 399
    } / 400;
    let year_of_era = adjusted_year - era * 400;
    let shifted_month = i64::from(month) + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * shifted_month + 2) / 5 + i64::from(day) - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era
}

impl ReportDateRange {
    pub fn validate(&self) -> AppResult<Self> {
        let start = self.start_date.trim();
        let end = self.end_date.trim();
        let (sy, sm, sd) = parse_iso_date(start)?;
        let (ey, em, ed) = parse_iso_date(end)?;
        let span = days_from_civil(ey, em, ed) - days_from_civil(sy, sm, sd);
        if !(0..MAX_REPORT_DAYS).contains(&span) {
            return Err(AppError::validation());
        }
        Ok(Self {
            start_date: start.to_string(),
            end_date: end.to_string(),
        })
    }
}

#[derive(Debug, FromRow)]
struct ExpenseRow {
    category_id: i64,
    category_name: String,
    amount_minor: i64,
}

#[derive(Debug, FromRow)]
struct MethodAmount {
    method: String,
    amount_minor: i64,
}

#[derive(Debug, FromRow)]
struct RepairPaymentRow {
    event_type: String,
    cash_amount_minor: i64,
    card_amount_minor: i64,
}

#[derive(Debug, FromRow)]
struct CreditCollectionRow {
    cash_received_minor: i64,
    card_received_minor: i64,
    change_returned_minor: i64,
}

#[derive(Debug, FromRow)]
struct InventoryValueRow {
    is_active: bool,
    on_hand_quantity: i64,
    average_cost_minor: i64,
}

impl PaymentReconciliationRow {
    fn new(method: &str) -> Self {
        Self {
            method: method.to_string(),
            sale_incoming_minor: 0,
            repair_incoming_minor: 0,
            credit_collection_incoming_minor: 0,
            credit_issued_minor: 0,
            sale_refund_outgoing_minor: 0,
            repair_refund_outgoing_minor: 0,
            change_outgoing_minor: 0,
            expense_outgoing_minor: 0,
            credit_adjustment_outgoing_minor: 0,
            total_incoming_minor: 0,
            total_outgoing_minor: 0,
            net_minor: 0,
        }
    }

    fn finalize(&mut self) -> AppResult<()> {
        self.total_incoming_minor = sum_checked([
            self.sale_incoming_minor,
            self.repair_incoming_minor,
            self.credit_collection_incoming_minor,
            self.credit_issued_minor,
        ])?;
        self.total_outgoing_minor = sum_checked([
            self.sale_refund_outgoing_minor,
            self.repair_refund_outgoing_minor,
            self.change_outgoing_minor,
            self.expense_outgoing_minor,
            self.credit_adjustment_outgoing_minor,
        ])?;
        self.net_minor = checked_sub(self.total_incoming_minor, self.total_outgoing_minor)?;
        Ok(())
    }
}

impl Database {
    async fn report_currency(&self) -> AppResult<String> {
        sqlx::query_scalar("SELECT currency_code FROM store_settings WHERE id = 1")
            .fetch_one(self.pool())
            .await
            .map_err(|error| map_read_error("store_settings", error))
    }

    pub async fn get_profit_loss_report(
        &self,
        range: ReportDateRange,
    ) -> AppResult<ProfitLossReport> {
        let range = range.validate()?;
        let sale_revenue = sqlx::query_scalar::<_, i64>(
            "SELECT grand_total_minor FROM sales
             WHERE status IN ('completed', 'partially_returned', 'returned')
               AND substr(completed_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("sales report", error))?;
        let repair_revenue = sqlx::query_scalar::<_, i64>(
            "SELECT final_grand_total_minor FROM repair_jobs
             WHERE status IN ('delivered', 'unrepairable')
               AND substr(CASE WHEN status = 'delivered' THEN delivered_at ELSE unrepairable_at END, 1, 10)
                   BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("repair revenue report", error))?;
        let returns = sqlx::query_scalar::<_, i64>(
            "SELECT refund_total_minor FROM sale_returns
             WHERE substr(created_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("sale returns report", error))?;

        let sale_cost_rows = sqlx::query_as::<_, (i64, i64)>(
            "SELECT sl.quantity, sl.unit_cost_minor FROM sale_lines sl
             JOIN sales s ON s.id = sl.sale_id
             WHERE s.status IN ('completed', 'partially_returned', 'returned')
               AND substr(s.completed_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("sale cost report", error))?;
        let sale_cogs_minor = sale_cost_rows
            .into_iter()
            .try_fold(0_i64, |total, (quantity, cost)| {
                checked_add(total, checked_mul(quantity, cost)?)
            })?;

        let returned_cost_rows = sqlx::query_as::<_, (i64, i64)>(
            "SELECT srl.quantity, srl.unit_cost_minor FROM sale_return_lines srl
             JOIN sale_returns sr ON sr.id = srl.return_id
             WHERE substr(sr.created_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("returned cost report", error))?;
        let returned_cogs_minor = returned_cost_rows
            .into_iter()
            .try_fold(0_i64, |total, (quantity, cost)| {
                checked_add(total, checked_mul(quantity, cost)?)
            })?;

        let repair_cost_events = sqlx::query_as::<_, (String, i64)>(
            "SELECT rpe.event_type, rpe.total_cost_minor FROM repair_part_events rpe
             JOIN repair_jobs r ON r.id = rpe.repair_id
             WHERE r.status IN ('delivered', 'unrepairable')
               AND substr(CASE WHEN r.status = 'delivered' THEN r.delivered_at ELSE r.unrepairable_at END, 1, 10)
                   BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("repair cost report", error))?;
        let repair_cogs_minor =
            repair_cost_events
                .into_iter()
                .try_fold(0_i64, |total, (event_type, amount)| {
                    if event_type == "consume" {
                        checked_add(total, amount)
                    } else {
                        checked_sub(total, amount)
                    }
                })?;

        let expense_rows = sqlx::query_as::<_, ExpenseRow>(
            "SELECT e.category_id, c.name AS category_name, e.amount_minor
             FROM expenses e JOIN expense_categories c ON c.id = e.category_id
             WHERE e.expense_date BETWEEN ? AND ? ORDER BY c.name, e.id",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("expense report", error))?;
        let mut categories: BTreeMap<(String, i64), i64> = BTreeMap::new();
        let mut expense_total_minor = 0_i64;
        for row in expense_rows {
            expense_total_minor = checked_add(expense_total_minor, row.amount_minor)?;
            let total = categories
                .entry((row.category_name, row.category_id))
                .or_insert(0);
            *total = checked_add(*total, row.amount_minor)?;
        }

        let sale_revenue_minor = sum_checked(sale_revenue)?;
        let repair_revenue_minor = sum_checked(repair_revenue)?;
        let gross_sales_minor = checked_add(sale_revenue_minor, repair_revenue_minor)?;
        let return_deductions_minor = sum_checked(returns)?;
        let net_sales_minor = checked_sub(gross_sales_minor, return_deductions_minor)?;
        let cogs_minor = checked_sub(
            checked_add(sale_cogs_minor, repair_cogs_minor)?,
            returned_cogs_minor,
        )?;
        let gross_profit_minor = checked_sub(net_sales_minor, cogs_minor)?;
        let net_profit_minor = checked_sub(gross_profit_minor, expense_total_minor)?;

        Ok(ProfitLossReport {
            range,
            currency_code: self.report_currency().await?,
            sale_revenue_minor,
            repair_revenue_minor,
            gross_sales_minor,
            return_deductions_minor,
            net_sales_minor,
            sale_cogs_minor,
            repair_cogs_minor,
            returned_cogs_minor,
            cogs_minor,
            gross_profit_minor,
            expense_total_minor,
            net_profit_minor,
            expense_categories: categories
                .into_iter()
                .map(
                    |((category_name, category_id), amount_minor)| ExpenseCategoryTotal {
                        category_id,
                        category_name,
                        amount_minor,
                    },
                )
                .collect(),
        })
    }

    pub async fn get_payment_reconciliation_report(
        &self,
        range: ReportDateRange,
    ) -> AppResult<PaymentReconciliationReport> {
        let range = range.validate()?;
        let mut rows = BTreeMap::from([
            (
                "bank_transfer".to_string(),
                PaymentReconciliationRow::new("bank_transfer"),
            ),
            ("card".to_string(), PaymentReconciliationRow::new("card")),
            ("cash".to_string(), PaymentReconciliationRow::new("cash")),
            (
                "customer_credit".to_string(),
                PaymentReconciliationRow::new("customer_credit"),
            ),
            (
                "mobile_wallet".to_string(),
                PaymentReconciliationRow::new("mobile_wallet"),
            ),
        ]);

        let sale_payments = sqlx::query_as::<_, MethodAmount>(
            "SELECT sp.method, sp.amount_minor FROM sale_payments sp
             JOIN sales s ON s.id = sp.sale_id
             WHERE s.status IN ('completed', 'partially_returned', 'returned')
               AND substr(s.completed_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("sale payment report", error))?;
        for payment in sale_payments {
            let row = rows
                .get_mut(&payment.method)
                .ok_or_else(AppError::internal)?;
            row.sale_incoming_minor = checked_add(row.sale_incoming_minor, payment.amount_minor)?;
        }
        let sale_change = sqlx::query_scalar::<_, i64>(
            "SELECT change_due_minor FROM sales
             WHERE status IN ('completed', 'partially_returned', 'returned') AND change_due_minor > 0
               AND substr(completed_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("sale change report", error))?;
        rows.get_mut("cash")
            .ok_or_else(AppError::internal)?
            .change_outgoing_minor = sum_checked(sale_change)?;

        let refunds = sqlx::query_as::<_, MethodAmount>(
            "SELECT sf.method, sf.amount_minor FROM sale_refunds sf
             JOIN sale_returns sr ON sr.id = sf.return_id
             WHERE substr(sr.created_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("sale refund report", error))?;
        for refund in refunds {
            if refund.method == "credit_adjustment" {
                let row = rows
                    .get_mut("customer_credit")
                    .ok_or_else(AppError::internal)?;
                row.credit_adjustment_outgoing_minor =
                    checked_add(row.credit_adjustment_outgoing_minor, refund.amount_minor)?;
            } else {
                let row = rows
                    .get_mut(&refund.method)
                    .ok_or_else(AppError::internal)?;
                row.sale_refund_outgoing_minor =
                    checked_add(row.sale_refund_outgoing_minor, refund.amount_minor)?;
            }
        }

        let repair_payments = sqlx::query_as::<_, RepairPaymentRow>(
            "SELECT event_type, cash_amount_minor, card_amount_minor FROM repair_payment_events
             WHERE substr(created_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("repair payment report", error))?;
        for payment in repair_payments {
            for (method, amount) in [
                ("cash", payment.cash_amount_minor),
                ("card", payment.card_amount_minor),
            ] {
                let row = rows.get_mut(method).ok_or_else(AppError::internal)?;
                if payment.event_type == "advance_refund" {
                    row.repair_refund_outgoing_minor =
                        checked_add(row.repair_refund_outgoing_minor, amount)?;
                } else {
                    row.repair_incoming_minor = checked_add(row.repair_incoming_minor, amount)?;
                }
            }
        }
        let repair_change = sqlx::query_scalar::<_, i64>(
            "SELECT final_change_due_minor FROM repair_jobs
             WHERE status IN ('delivered', 'unrepairable') AND final_change_due_minor > 0
               AND substr(CASE WHEN status = 'delivered' THEN delivered_at ELSE unrepairable_at END, 1, 10)
                   BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("repair change report", error))?;
        let cash = rows.get_mut("cash").ok_or_else(AppError::internal)?;
        cash.change_outgoing_minor =
            checked_add(cash.change_outgoing_minor, sum_checked(repair_change)?)?;

        let collections = sqlx::query_as::<_, CreditCollectionRow>(
            "SELECT cash_received_minor, card_received_minor, change_returned_minor
             FROM customer_credit_payments WHERE substr(created_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("credit collection report", error))?;
        for collection in collections {
            let cash = rows.get_mut("cash").ok_or_else(AppError::internal)?;
            cash.credit_collection_incoming_minor = checked_add(
                cash.credit_collection_incoming_minor,
                collection.cash_received_minor,
            )?;
            cash.change_outgoing_minor =
                checked_add(cash.change_outgoing_minor, collection.change_returned_minor)?;
            let card = rows.get_mut("card").ok_or_else(AppError::internal)?;
            card.credit_collection_incoming_minor = checked_add(
                card.credit_collection_incoming_minor,
                collection.card_received_minor,
            )?;
        }

        let credit_issued = sqlx::query_scalar::<_, i64>(
            "SELECT amount_minor FROM customer_credit_ledger
             WHERE direction = 'increase' AND source_type IN ('sale', 'repair')
               AND substr(created_at, 1, 10) BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("credit issued report", error))?;
        rows.get_mut("customer_credit")
            .ok_or_else(AppError::internal)?
            .credit_issued_minor = sum_checked(credit_issued)?;

        let expenses = sqlx::query_as::<_, MethodAmount>(
            "SELECT payment_method AS method, amount_minor FROM expenses
             WHERE expense_date BETWEEN ? AND ?",
        )
        .bind(&range.start_date)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("expense payment report", error))?;
        for expense in expenses {
            let row = rows
                .get_mut(&expense.method)
                .ok_or_else(AppError::internal)?;
            row.expense_outgoing_minor =
                checked_add(row.expense_outgoing_minor, expense.amount_minor)?;
        }

        let mut rows: Vec<_> = rows.into_values().collect();
        for row in &mut rows {
            row.finalize()?;
        }
        Ok(PaymentReconciliationReport {
            range,
            currency_code: self.report_currency().await?,
            rows,
        })
    }

    pub async fn get_inventory_valuation_report(&self) -> AppResult<InventoryValuationReport> {
        let inventory = sqlx::query_as::<_, InventoryValueRow>(
            "SELECT is_active, on_hand_quantity, average_cost_minor FROM items
             WHERE track_stock = 1 AND is_service = 0 ORDER BY id",
        )
        .fetch_all(self.pool())
        .await
        .map_err(|error| map_read_error("inventory valuation report", error))?;
        let mut report = InventoryValuationReport {
            currency_code: self.report_currency().await?,
            included_item_count: 0,
            positive_quantity_units: 0,
            inventory_value_minor: 0,
            zero_quantity_item_count: 0,
            negative_quantity_item_count: 0,
            negative_quantity_units: 0,
            excluded_inactive_item_count: 0,
        };
        for item in inventory {
            if !item.is_active {
                report.excluded_inactive_item_count =
                    checked_add(report.excluded_inactive_item_count, 1)?;
                continue;
            }
            report.included_item_count = checked_add(report.included_item_count, 1)?;
            match item.on_hand_quantity.cmp(&0) {
                std::cmp::Ordering::Greater => {
                    report.positive_quantity_units =
                        checked_add(report.positive_quantity_units, item.on_hand_quantity)?;
                    report.inventory_value_minor = checked_add(
                        report.inventory_value_minor,
                        checked_mul(item.on_hand_quantity, item.average_cost_minor)?,
                    )?;
                }
                std::cmp::Ordering::Equal => {
                    report.zero_quantity_item_count =
                        checked_add(report.zero_quantity_item_count, 1)?;
                }
                std::cmp::Ordering::Less => {
                    report.negative_quantity_item_count =
                        checked_add(report.negative_quantity_item_count, 1)?;
                    report.negative_quantity_units = checked_add(
                        report.negative_quantity_units,
                        item.on_hand_quantity
                            .checked_abs()
                            .ok_or_else(AppError::validation)?,
                    )?;
                }
            }
        }
        Ok(report)
    }
}

#[cfg(test)]
#[path = "reports_tests.rs"]
mod reports_tests;
