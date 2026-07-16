use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use super::support::map_read_error;
use super::Database;
use crate::error::{AppError, AppResult};

use super::customer_credit::{CreditSummaryReport, OutstandingCreditRow};
use super::items::InventorySummary;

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

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InventoryReportRequest {
    pub range: ReportDateRange,
    pub search: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InventoryMovementRow {
    pub item_id: i64,
    pub sku: String,
    pub item_name: String,
    pub current_quantity: i64,
    pub opening_quantity: i64,
    pub purchase_receipts: i64,
    pub customer_returns: i64,
    pub repair_restorations: i64,
    pub positive_adjustments: i64,
    pub sale_quantity: i64,
    pub repair_consumption: i64,
    pub negative_adjustments: i64,
    pub closing_quantity: i64,
    pub reconciliation_difference: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InventoryMovementReport {
    pub range: ReportDateRange,
    pub rows: Vec<InventoryMovementRow>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SlowMovingInventoryRow {
    pub item_id: i64,
    pub sku: String,
    pub item_name: String,
    pub current_quantity: i64,
    pub average_cost_minor: i64,
    pub current_value_minor: i64,
    pub last_stock_in_date: Option<String>,
    pub last_demand_date: Option<String>,
    pub days_since_last_demand: Option<i64>,
    pub net_units_consumed: i64,
    pub average_daily_demand_numerator: i64,
    pub average_daily_demand_denominator: i64,
    pub days_of_supply_numerator: Option<i64>,
    pub days_of_supply_denominator: Option<i64>,
    pub movement_classification: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SlowMovingInventoryReport {
    pub range: ReportDateRange,
    pub rows: Vec<SlowMovingInventoryRow>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InventoryTurnoverRow {
    pub item_id: i64,
    pub sku: String,
    pub item_name: String,
    pub opening_quantity: i64,
    pub units_received: i64,
    pub net_units_consumed: i64,
    pub closing_quantity: i64,
    pub sell_through_numerator: i64,
    pub sell_through_denominator: i64,
    pub sell_through_basis_points: i64,
    pub average_daily_demand_numerator: i64,
    pub average_daily_demand_denominator: i64,
    pub days_of_supply_numerator: Option<i64>,
    pub days_of_supply_denominator: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InventoryTurnoverReport {
    pub range: ReportDateRange,
    pub rows: Vec<InventoryTurnoverRow>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DashboardPaymentSummary {
    pub method: String,
    pub total_incoming_minor: i64,
    pub total_outgoing_minor: i64,
    pub net_minor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSummary {
    pub period: ReportDateRange,
    pub generated_at: String,
    pub currency_code: String,
    pub net_sales_minor: i64,
    pub gross_profit_minor: i64,
    pub expense_total_minor: i64,
    pub net_profit_minor: i64,
    pub payments: Vec<DashboardPaymentSummary>,
    pub credit: CreditSummaryReport,
    pub high_risk_aging_minor: i64,
    pub inventory_value_minor: i64,
    pub low_stock_count: i64,
    pub out_of_stock_count: i64,
    pub slow_or_no_demand_count: i64,
    pub outstanding_attention: Vec<OutstandingCreditRow>,
    pub slow_moving_attention: Vec<SlowMovingInventoryRow>,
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

type MovementAnalysis = (
    i64,
    InventoryMovementRow,
    Option<String>,
    Option<String>,
    i64,
);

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
    async fn inventory_report_items(
        &self,
        request: &InventoryReportRequest,
    ) -> AppResult<Vec<(i64, String, String, i64, i64)>> {
        let search = request
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{s}%"));
        sqlx::query_as(
            "SELECT id, sku, name, on_hand_quantity, average_cost_minor FROM items
             WHERE track_stock = 1 AND is_service = 0 AND is_active = 1
               AND (? IS NULL OR sku LIKE ? OR name LIKE ?)
             ORDER BY name COLLATE NOCASE, id",
        )
        .bind(search.clone())
        .bind(search.clone())
        .bind(search)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("inventory report items", e))
    }

    async fn inventory_report_movements(
        &self,
        item_id: i64,
        range: &ReportDateRange,
    ) -> AppResult<Vec<(i64, String, String)>> {
        sqlx::query_as(
            "SELECT quantity_delta, movement_type, substr(created_at, 1, 10)
             FROM stock_movements WHERE item_id = ? AND substr(created_at, 1, 10) <= ?
             ORDER BY created_at, id",
        )
        .bind(item_id)
        .bind(&range.end_date)
        .fetch_all(self.pool())
        .await
        .map_err(|e| map_read_error("inventory report movements", e))
    }

    fn page_bounds(request: &InventoryReportRequest, total: i64) -> (i64, i64, usize, usize) {
        let limit = request.limit.unwrap_or(25).clamp(1, 100);
        let offset = request.offset.unwrap_or(0).max(0);
        let start = usize::try_from(offset.min(total)).unwrap_or(0);
        let end = start.saturating_add(usize::try_from(limit).unwrap_or(100));
        (limit, offset, start, end)
    }

    fn movement_totals(
        movements: &[(i64, String, String)],
        range: &ReportDateRange,
    ) -> AppResult<MovementAnalysis> {
        let mut opening = 0;
        let mut closing = 0;
        let mut row = InventoryMovementRow {
            item_id: 0,
            sku: String::new(),
            item_name: String::new(),
            current_quantity: 0,
            opening_quantity: 0,
            purchase_receipts: 0,
            customer_returns: 0,
            repair_restorations: 0,
            positive_adjustments: 0,
            sale_quantity: 0,
            repair_consumption: 0,
            negative_adjustments: 0,
            closing_quantity: 0,
            reconciliation_difference: 0,
        };
        let mut last_in = None;
        let mut last_demand = None;
        for (delta, kind, date) in movements {
            closing = checked_add(closing, *delta)?;
            if *delta > 0 {
                last_in = Some(date.clone());
            }
            if matches!(kind.as_str(), "sale" | "repair_use") && *delta < 0 {
                last_demand = Some(date.clone());
            }
            if date < &range.start_date {
                opening = checked_add(opening, *delta)?;
                continue;
            }
            if date > &range.end_date {
                continue;
            }
            match kind.as_str() {
                "purchase_receipt" => {
                    row.purchase_receipts = checked_add(row.purchase_receipts, *delta)?
                }
                "customer_return" => {
                    row.customer_returns = checked_add(row.customer_returns, *delta)?;
                }
                "repair_reversal" => {
                    row.repair_restorations = checked_add(row.repair_restorations, *delta)?;
                }
                "manual_increase" | "correction" | "opening_balance" if *delta > 0 => {
                    row.positive_adjustments = checked_add(row.positive_adjustments, *delta)?
                }
                "sale" if *delta < 0 => {
                    row.sale_quantity = checked_add(
                        row.sale_quantity,
                        delta.checked_abs().ok_or_else(AppError::validation)?,
                    )?;
                }
                "repair_use" if *delta < 0 => {
                    row.repair_consumption = checked_add(
                        row.repair_consumption,
                        delta.checked_abs().ok_or_else(AppError::validation)?,
                    )?;
                }
                "manual_decrease" | "damage" | "internal_use" | "correction" if *delta < 0 => {
                    row.negative_adjustments = checked_add(
                        row.negative_adjustments,
                        delta.checked_abs().ok_or_else(AppError::validation)?,
                    )?
                }
                _ => {}
            }
        }
        row.opening_quantity = opening;
        row.closing_quantity = closing;
        let net = checked_sub(
            checked_add(row.sale_quantity, row.repair_consumption)?,
            checked_add(row.customer_returns, row.repair_restorations)?,
        )?;
        row.reconciliation_difference = checked_sub(
            checked_add(
                opening,
                checked_add(
                    row.purchase_receipts,
                    checked_add(
                        row.customer_returns,
                        checked_add(row.repair_restorations, row.positive_adjustments)?,
                    )?,
                )?,
            )?,
            checked_add(
                checked_add(
                    row.sale_quantity,
                    checked_add(row.repair_consumption, row.negative_adjustments)?,
                )?,
                closing,
            )?,
        )?;
        Ok((net, row, last_in, last_demand, closing))
    }

    fn classify_slow_moving(
        net: i64,
        last_demand: Option<&String>,
        days: i64,
    ) -> AppResult<&'static str> {
        if last_demand.is_none() {
            Ok("Never sold/used")
        } else if net == 0 {
            Ok("No demand in selected period")
        } else if net >= days {
            Ok("Fast moving")
        } else if checked_mul(net, 4)? >= days {
            Ok("Moving")
        } else {
            Ok("Slow moving")
        }
    }

    pub async fn get_inventory_movement_reconciliation_report(
        &self,
        request: InventoryReportRequest,
    ) -> AppResult<InventoryMovementReport> {
        let range = request.range.validate()?;
        let mut request = request;
        request.range = range.clone();
        let items = self.inventory_report_items(&request).await?;
        let total = i64::try_from(items.len()).map_err(|_| AppError::validation())?;
        let (limit, offset, start, end) = Self::page_bounds(&request, total);
        let mut rows = Vec::new();
        for (id, sku, name, current, _) in items
            .into_iter()
            .skip(start)
            .take(end.saturating_sub(start))
        {
            let movements = self.inventory_report_movements(id, &range).await?;
            let (_, mut row, _, _, _) = Self::movement_totals(&movements, &range)?;
            row.item_id = id;
            row.sku = sku;
            row.item_name = name;
            row.current_quantity = current;
            rows.push(row);
        }
        Ok(InventoryMovementReport {
            range,
            rows,
            total,
            limit,
            offset,
        })
    }

    pub async fn get_slow_moving_inventory_report(
        &self,
        request: InventoryReportRequest,
    ) -> AppResult<SlowMovingInventoryReport> {
        let range = request.range.validate()?;
        let mut request = request;
        request.range = range.clone();
        let items = self.inventory_report_items(&request).await?;
        let total = i64::try_from(items.len()).map_err(|_| AppError::validation())?;
        let (limit, offset, start, end) = Self::page_bounds(&request, total);
        let days = checked_add(
            days_from_civil(
                parse_iso_date(&range.end_date)?.0,
                parse_iso_date(&range.end_date)?.1,
                parse_iso_date(&range.end_date)?.2,
            ) - days_from_civil(
                parse_iso_date(&range.start_date)?.0,
                parse_iso_date(&range.start_date)?.1,
                parse_iso_date(&range.start_date)?.2,
            ),
            1,
        )?;
        let mut rows = Vec::new();
        for (id, sku, name, current, cost) in items
            .into_iter()
            .skip(start)
            .take(end.saturating_sub(start))
        {
            let movements = self.inventory_report_movements(id, &range).await?;
            let (net, _, last_in, last_demand, _) = Self::movement_totals(&movements, &range)?;
            let days_since = last_demand.as_ref().map(|date| {
                let e = parse_iso_date(&range.end_date).unwrap();
                let d = parse_iso_date(date).unwrap();
                days_from_civil(e.0, e.1, e.2) - days_from_civil(d.0, d.1, d.2)
            });
            let avg_den = days;
            let supply_num = if net > 0 {
                Some(checked_mul(current.max(0), avg_den)?)
            } else {
                None
            };
            let classification = Self::classify_slow_moving(net, last_demand.as_ref(), days)?;
            rows.push(SlowMovingInventoryRow {
                item_id: id,
                sku,
                item_name: name,
                current_quantity: current,
                average_cost_minor: cost,
                current_value_minor: if current > 0 {
                    checked_mul(current, cost)?
                } else {
                    0
                },
                last_stock_in_date: last_in,
                last_demand_date: last_demand,
                days_since_last_demand: days_since,
                net_units_consumed: net,
                average_daily_demand_numerator: net,
                average_daily_demand_denominator: avg_den,
                days_of_supply_numerator: supply_num,
                days_of_supply_denominator: if net > 0 { Some(net) } else { None },
                movement_classification: classification.into(),
            });
        }
        Ok(SlowMovingInventoryReport {
            range,
            rows,
            total,
            limit,
            offset,
        })
    }

    pub async fn get_inventory_turnover_report(
        &self,
        request: InventoryReportRequest,
    ) -> AppResult<InventoryTurnoverReport> {
        let range = request.range.validate()?;
        let mut request = request;
        request.range = range.clone();
        let items = self.inventory_report_items(&request).await?;
        let total = i64::try_from(items.len()).map_err(|_| AppError::validation())?;
        let (limit, offset, start, end) = Self::page_bounds(&request, total);
        let days = days_from_civil(
            parse_iso_date(&range.end_date)?.0,
            parse_iso_date(&range.end_date)?.1,
            parse_iso_date(&range.end_date)?.2,
        ) - days_from_civil(
            parse_iso_date(&range.start_date)?.0,
            parse_iso_date(&range.start_date)?.1,
            parse_iso_date(&range.start_date)?.2,
        ) + 1;
        let mut rows = Vec::new();
        for (id, sku, name, current, _) in items
            .into_iter()
            .skip(start)
            .take(end.saturating_sub(start))
        {
            let movements = self.inventory_report_movements(id, &range).await?;
            let (net, row, _, _, _) = Self::movement_totals(&movements, &range)?;
            let received = checked_add(
                row.purchase_receipts,
                checked_add(
                    row.customer_returns,
                    checked_add(row.repair_restorations, row.positive_adjustments)?,
                )?,
            )?;
            let basis = checked_add(row.opening_quantity, received)?;
            let bps = if basis > 0 {
                checked_mul(net.max(0), 10_000)?
                    .checked_div(basis)
                    .ok_or_else(AppError::validation)?
            } else {
                0
            };
            rows.push(InventoryTurnoverRow {
                item_id: id,
                sku,
                item_name: name,
                opening_quantity: row.opening_quantity,
                units_received: received,
                net_units_consumed: net,
                closing_quantity: current,
                sell_through_numerator: net.max(0),
                sell_through_denominator: basis.max(0),
                sell_through_basis_points: bps,
                average_daily_demand_numerator: net.max(0),
                average_daily_demand_denominator: days,
                days_of_supply_numerator: if net > 0 {
                    Some(checked_mul(current.max(0), days)?)
                } else {
                    None
                },
                days_of_supply_denominator: if net > 0 { Some(net) } else { None },
            });
        }
        Ok(InventoryTurnoverReport {
            range,
            rows,
            total,
            limit,
            offset,
        })
    }

    pub async fn get_dashboard_summary(
        &self,
        range: ReportDateRange,
    ) -> AppResult<DashboardSummary> {
        // Existing report services read through the shared pool. This keeps
        // one typed Tauri boundary and reuses their authoritative logic; a
        // common read-transaction adapter is deferred until those services
        // accept a shared executor.
        let range = range.validate()?;
        let profit = self.get_profit_loss_report(range.clone()).await?;
        let payments = self
            .get_payment_reconciliation_report(range.clone())
            .await?;
        let inventory = self.get_inventory_valuation_report().await?;
        let inventory_summary: InventorySummary = self.get_inventory_summary().await?;
        let credit = self.get_customer_credit_summary_report().await?;
        let outstanding = self.get_outstanding_credit_report().await?;
        let aging = self.get_credit_aging_report().await?;
        let high_risk_aging_minor = aging.iter().try_fold(0_i64, |total, row| {
            total
                .checked_add(row.days_90_plus_minor)
                .ok_or_else(AppError::validation)
        })?;

        let days = days_from_civil(
            parse_iso_date(&range.end_date)?.0,
            parse_iso_date(&range.end_date)?.1,
            parse_iso_date(&range.end_date)?.2,
        ) - days_from_civil(
            parse_iso_date(&range.start_date)?.0,
            parse_iso_date(&range.start_date)?.1,
            parse_iso_date(&range.start_date)?.2,
        ) + 1;
        let items = self
            .inventory_report_items(&InventoryReportRequest {
                range: range.clone(),
                search: None,
                limit: None,
                offset: None,
            })
            .await?;
        let mut slow_or_no_demand_count = 0_i64;
        let mut slow_moving_attention = Vec::new();
        for (id, sku, item_name, current_quantity, average_cost_minor) in items {
            let movements = self.inventory_report_movements(id, &range).await?;
            let (net, _, last_stock_in_date, last_demand_date, _) =
                Self::movement_totals(&movements, &range)?;
            let classification = Self::classify_slow_moving(net, last_demand_date.as_ref(), days)?;
            if matches!(
                classification,
                "Never sold/used" | "No demand in selected period" | "Slow moving"
            ) {
                slow_or_no_demand_count = slow_or_no_demand_count
                    .checked_add(1)
                    .ok_or_else(AppError::validation)?;
                if slow_moving_attention.len() < 5 {
                    slow_moving_attention.push(SlowMovingInventoryRow {
                        item_id: id,
                        sku,
                        item_name,
                        current_quantity,
                        average_cost_minor,
                        current_value_minor: if current_quantity > 0 {
                            checked_mul(current_quantity, average_cost_minor)?
                        } else {
                            0
                        },
                        last_stock_in_date,
                        last_demand_date,
                        days_since_last_demand: None,
                        net_units_consumed: net,
                        average_daily_demand_numerator: net,
                        average_daily_demand_denominator: days,
                        days_of_supply_numerator: None,
                        days_of_supply_denominator: None,
                        movement_classification: classification.to_string(),
                    });
                }
            }
        }

        let generated_at =
            sqlx::query_scalar::<_, String>("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")
                .fetch_one(self.pool())
                .await
                .map_err(|error| map_read_error("dashboard summary timestamp", error))?;
        Ok(DashboardSummary {
            period: range,
            generated_at,
            currency_code: profit.currency_code,
            net_sales_minor: profit.net_sales_minor,
            gross_profit_minor: profit.gross_profit_minor,
            expense_total_minor: profit.expense_total_minor,
            net_profit_minor: profit.net_profit_minor,
            payments: payments
                .rows
                .into_iter()
                .map(|row| DashboardPaymentSummary {
                    method: row.method,
                    total_incoming_minor: row.total_incoming_minor,
                    total_outgoing_minor: row.total_outgoing_minor,
                    net_minor: row.net_minor,
                })
                .collect(),
            credit,
            high_risk_aging_minor,
            inventory_value_minor: inventory.inventory_value_minor,
            low_stock_count: inventory_summary.low_stock_count,
            out_of_stock_count: inventory_summary.out_of_stock_count,
            slow_or_no_demand_count,
            outstanding_attention: outstanding.into_iter().take(5).collect(),
            slow_moving_attention,
        })
    }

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
