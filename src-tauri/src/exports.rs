use std::{
    fmt::Write as _,
    fs,
    io::Write as _,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri_plugin_dialog::DialogExt;

use crate::{
    db::{
        customer_credit::{CreditAgingRow, CreditSummaryReport, OutstandingCreditRow},
        reports::{
            InventoryReportRequest, InventoryValuationReport, PaymentReconciliationReport,
            ProfitLossReport, ReportDateRange,
        },
        Database,
    },
    error::{AppError, AppResult},
};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub report: ExportReport,
    pub format: ExportFormat,
    pub range: Option<ReportDateRange>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportReport {
    ProfitLoss,
    PaymentReconciliation,
    InventoryValuation,
    CustomerCreditSummary,
    CustomerCreditOutstanding,
    CustomerCreditAging,
    InventoryMovementReconciliation,
    SlowMovingInventory,
    InventoryTurnover,
    Purchases,
    Repairs,
    Expenses,
    StockMovements,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Csv,
    Pdf,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportResponse {
    pub status: ExportStatus,
    pub file_name: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportStatus {
    Saved,
    Cancelled,
}

fn csv_cell(value: &str) -> String {
    let negative_number = value.starts_with('-') && value[1..].chars().all(|c| c.is_ascii_digit());
    let safe = if !negative_number && value.starts_with(['=', '+', '-', '@']) {
        format!("'{value}")
    } else {
        value.to_string()
    };
    format!("\"{}\"", safe.replace('"', "\"\""))
}
fn csv_row(values: &[String]) -> String {
    values
        .iter()
        .map(|v| csv_cell(v))
        .collect::<Vec<_>>()
        .join(",")
}
fn csv_text(rows: impl IntoIterator<Item = Vec<String>>) -> Vec<u8> {
    let mut text = String::from("\u{FEFF}");
    for row in rows {
        text.push_str(&csv_row(&row));
        text.push_str("\r\n");
    }
    text.into_bytes()
}
fn minor(value: i64) -> String {
    value.to_string()
}
fn money(value: i64, currency: &str) -> String {
    format!("{currency} {value}")
}
fn range_label(range: Option<&ReportDateRange>) -> String {
    range
        .map(|r| format!("{} to {}", r.start_date, r.end_date))
        .unwrap_or_else(|| "Current ledger".to_string())
}
fn safe_stem(report: ExportReport) -> &'static str {
    match report {
        ExportReport::ProfitLoss => "profit-and-loss",
        ExportReport::PaymentReconciliation => "payment-reconciliation",
        ExportReport::InventoryValuation => "inventory-valuation",
        ExportReport::CustomerCreditSummary => "customer-credit-summary",
        ExportReport::CustomerCreditOutstanding => "customer-credit-outstanding",
        ExportReport::CustomerCreditAging => "customer-credit-aging",
        ExportReport::InventoryMovementReconciliation => "inventory-movement-reconciliation",
        ExportReport::SlowMovingInventory => "slow-moving-inventory",
        ExportReport::InventoryTurnover => "inventory-turnover",
        ExportReport::Purchases => "purchases",
        ExportReport::Repairs => "repairs",
        ExportReport::Expenses => "expenses",
        ExportReport::StockMovements => "stock-movements",
    }
}
fn extension(format: ExportFormat) -> &'static str {
    match format {
        ExportFormat::Csv => "csv",
        ExportFormat::Pdf => "pdf",
    }
}
fn suggested_name(
    report: ExportReport,
    format: ExportFormat,
    range: Option<&ReportDateRange>,
) -> String {
    let suffix = range
        .map(|r| format!("_{}_to_{}", r.start_date, r.end_date))
        .unwrap_or_default();
    format!("{}{}.{}", safe_stem(report), suffix, extension(format))
}

fn profit_csv(report: &ProfitLossReport) -> Vec<u8> {
    let mut rows = vec![vec![
        "Metric".into(),
        "Amount Minor".into(),
        "Formatted Amount".into(),
    ]];
    for (name, amount) in [
        ("Sale revenue", report.sale_revenue_minor),
        ("Repair revenue", report.repair_revenue_minor),
        ("Gross sales", report.gross_sales_minor),
        ("Returns", report.return_deductions_minor),
        ("Net sales", report.net_sales_minor),
        ("COGS", report.cogs_minor),
        ("Gross profit", report.gross_profit_minor),
        ("Expenses", report.expense_total_minor),
        ("Net profit", report.net_profit_minor),
    ] {
        rows.push(vec![
            name.into(),
            minor(amount),
            money(amount, &report.currency_code),
        ]);
    }
    csv_text(rows)
}
fn payments_csv(report: &PaymentReconciliationReport) -> Vec<u8> {
    let mut rows = vec![vec![
        "Payment Method".into(),
        "Sale Incoming Minor".into(),
        "Repair Incoming Minor".into(),
        "Credit Collection Incoming Minor".into(),
        "Credit Issued Minor".into(),
        "Sale Refund Outgoing Minor".into(),
        "Repair Refund Outgoing Minor".into(),
        "Change Outgoing Minor".into(),
        "Expense Outgoing Minor".into(),
        "Credit Adjustment Outgoing Minor".into(),
        "Total Incoming Minor".into(),
        "Total Outgoing Minor".into(),
        "Net Minor".into(),
    ]];
    rows.extend(report.rows.iter().map(|r| {
        vec![
            r.method.clone(),
            minor(r.sale_incoming_minor),
            minor(r.repair_incoming_minor),
            minor(r.credit_collection_incoming_minor),
            minor(r.credit_issued_minor),
            minor(r.sale_refund_outgoing_minor),
            minor(r.repair_refund_outgoing_minor),
            minor(r.change_outgoing_minor),
            minor(r.expense_outgoing_minor),
            minor(r.credit_adjustment_outgoing_minor),
            minor(r.total_incoming_minor),
            minor(r.total_outgoing_minor),
            minor(r.net_minor),
        ]
    }));
    csv_text(rows)
}
fn inventory_csv(report: &InventoryValuationReport) -> Vec<u8> {
    csv_text(vec![
        vec!["Metric".into(), "Value".into()],
        vec![
            "Included item count".into(),
            report.included_item_count.to_string(),
        ],
        vec![
            "Positive quantity units".into(),
            report.positive_quantity_units.to_string(),
        ],
        vec![
            "Inventory value minor".into(),
            minor(report.inventory_value_minor),
        ],
        vec![
            "Zero quantity item count".into(),
            report.zero_quantity_item_count.to_string(),
        ],
        vec![
            "Negative quantity item count".into(),
            report.negative_quantity_item_count.to_string(),
        ],
        vec![
            "Negative quantity units".into(),
            report.negative_quantity_units.to_string(),
        ],
        vec![
            "Excluded inactive item count".into(),
            report.excluded_inactive_item_count.to_string(),
        ],
    ])
}
fn credit_summary_csv(report: &CreditSummaryReport) -> Vec<u8> {
    csv_text(vec![
        vec!["Metric".into(), "Amount or Count".into()],
        vec![
            "Total outstanding minor".into(),
            minor(report.total_outstanding_minor),
        ],
        vec![
            "Customers with balance".into(),
            report.customers_with_balance.to_string(),
        ],
        vec![
            "Average outstanding minor".into(),
            minor(report.average_outstanding_minor),
        ],
        vec![
            "Largest outstanding minor".into(),
            minor(report.largest_outstanding_minor),
        ],
        vec![
            "Last payment activity date".into(),
            report
                .last_payment_activity_date
                .clone()
                .unwrap_or_default(),
        ],
    ])
}
fn outstanding_csv(rows: &[OutstandingCreditRow]) -> Vec<u8> {
    let mut out = vec![vec![
        "Customer Name".into(),
        "Phone".into(),
        "Outstanding Minor".into(),
        "Last Payment Date".into(),
        "Total Credit Issued Minor".into(),
    ]];
    out.extend(rows.iter().map(|r| {
        vec![
            r.customer_name.clone(),
            r.phone.clone().unwrap_or_default(),
            minor(r.outstanding_balance_minor),
            r.last_payment_date.clone().unwrap_or_default(),
            minor(r.total_credit_issued_minor),
        ]
    }));
    csv_text(out)
}
fn aging_csv(rows: &[CreditAgingRow]) -> Vec<u8> {
    let mut out = vec![vec![
        "Customer Name".into(),
        "Phone".into(),
        "Total Outstanding Minor".into(),
        "0-30 Days Minor".into(),
        "31-60 Days Minor".into(),
        "61-90 Days Minor".into(),
        "91+ Days Minor".into(),
    ]];
    out.extend(rows.iter().map(|r| {
        vec![
            r.customer_name.clone(),
            r.phone.clone().unwrap_or_default(),
            minor(r.total_outstanding_minor),
            minor(r.days_30_minor),
            minor(r.days_60_minor),
            minor(r.days_90_minor),
            minor(r.days_90_plus_minor),
        ]
    }));
    csv_text(out)
}

fn pdf_escape(value: &str) -> AppResult<String> {
    if !value.is_ascii() {
        return Err(AppError::validation());
    }
    Ok(value
        .replace('\\', "\\\\")
        .replace('(', "\\(")
        .replace(')', "\\)"))
}
fn pdf_text(lines: &[String]) -> AppResult<Vec<u8>> {
    let mut content = String::from("BT\n/F1 10 Tf\n50 790 Td\n");
    for line in lines {
        writeln!(content, "({}) Tj 0 -14 Td", pdf_escape(line)?)
            .map_err(|_| AppError::internal())?;
    }
    content.push_str("ET\n");
    let objects = ["<< /Type /Catalog /Pages 2 0 R >>".to_string(), "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(), "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_string(), "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(), format!("<< /Length {} >>\nstream\n{}endstream", content.len(), content)];
    let mut pdf = b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut offsets = vec![0];
    for (i, object) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        write!(pdf, "{} 0 obj\n{}\nendobj\n", i + 1, object).map_err(|_| AppError::internal())?;
    }
    let xref = pdf.len();
    write!(pdf, "xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1)
        .map_err(|_| AppError::internal())?;
    for offset in offsets.iter().skip(1) {
        writeln!(pdf, "{offset:010} 00000 n ").map_err(|_| AppError::internal())?;
    }
    write!(
        pdf,
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
        objects.len() + 1
    )
    .map_err(|_| AppError::internal())?;
    Ok(pdf)
}
fn pdf_lines(
    report: ExportReport,
    range: Option<&ReportDateRange>,
    settings: &crate::db::store_settings::StoreSettings,
    body: Vec<String>,
) -> Vec<String> {
    let mut lines = vec![
        settings.store_name.clone(),
        safe_stem(report).replace('-', " ").to_uppercase(),
        format!("Date range: {}", range_label(range)),
        format!("Currency: {}", settings.currency_code),
        format!(
            "Generated at (UTC epoch seconds): {}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0)
        ),
        "Page 1".into(),
        String::new(),
    ];
    lines.extend(body);
    lines
}

async fn build_export(db: &Database, request: &ExportRequest) -> AppResult<(Vec<u8>, String)> {
    let settings = db.get_store_settings().await?;
    let range = request.range.as_ref();
    let filename = suggested_name(request.report, request.format, range);
    let (csv, lines) = match request.report {
        ExportReport::ProfitLoss => {
            let r = db
                .get_profit_loss_report(range.cloned().ok_or_else(AppError::validation)?)
                .await?;
            (
                profit_csv(&r),
                vec![
                    format!(
                        "Gross sales: {}",
                        money(r.gross_sales_minor, &r.currency_code)
                    ),
                    format!("Net sales: {}", money(r.net_sales_minor, &r.currency_code)),
                    format!("COGS: {}", money(r.cogs_minor, &r.currency_code)),
                    format!(
                        "Gross profit: {}",
                        money(r.gross_profit_minor, &r.currency_code)
                    ),
                    format!(
                        "Expenses: {}",
                        money(r.expense_total_minor, &r.currency_code)
                    ),
                    format!(
                        "Net profit: {}",
                        money(r.net_profit_minor, &r.currency_code)
                    ),
                ],
            )
        }
        ExportReport::PaymentReconciliation => {
            let r = db
                .get_payment_reconciliation_report(range.cloned().ok_or_else(AppError::validation)?)
                .await?;
            (
                payments_csv(&r),
                r.rows
                    .iter()
                    .map(|x| {
                        format!(
                            "{}: incoming {}, outgoing {}, net {}",
                            x.method, x.total_incoming_minor, x.total_outgoing_minor, x.net_minor
                        )
                    })
                    .collect(),
            )
        }
        ExportReport::InventoryValuation => {
            let r = db.get_inventory_valuation_report().await?;
            (
                inventory_csv(&r),
                vec![
                    format!(
                        "Inventory value: {}",
                        money(r.inventory_value_minor, &r.currency_code)
                    ),
                    format!("Included items: {}", r.included_item_count),
                    "Summary-only report; item-level rows are not available.".into(),
                ],
            )
        }
        ExportReport::CustomerCreditSummary => {
            let r = db.get_customer_credit_summary_report().await?;
            (
                credit_summary_csv(&r),
                vec![
                    format!("Outstanding: {}", r.total_outstanding_minor),
                    format!("Customers with balance: {}", r.customers_with_balance),
                    format!("Average outstanding: {}", r.average_outstanding_minor),
                    format!("Largest balance: {}", r.largest_outstanding_minor),
                ],
            )
        }
        ExportReport::CustomerCreditOutstanding => {
            let r = db.get_outstanding_credit_report().await?;
            (
                outstanding_csv(&r),
                r.iter()
                    .map(|x| format!("{}: {}", x.customer_name, x.outstanding_balance_minor))
                    .collect(),
            )
        }
        ExportReport::CustomerCreditAging => {
            let r = db.get_credit_aging_report().await?;
            (
                aging_csv(&r),
                r.iter()
                    .map(|x| {
                        format!(
                            "{}: total {} / 0-30 {} / 31-60 {} / 61-90 {} / 91+ {}",
                            x.customer_name,
                            x.total_outstanding_minor,
                            x.days_30_minor,
                            x.days_60_minor,
                            x.days_90_minor,
                            x.days_90_plus_minor
                        )
                    })
                    .collect(),
            )
        }
        ExportReport::InventoryMovementReconciliation => {
            let r = db
                .get_inventory_movement_reconciliation_report(InventoryReportRequest {
                    range: range.cloned().ok_or_else(AppError::validation)?,
                    search: None,
                    limit: Some(100),
                    offset: Some(0),
                })
                .await?;
            (
                csv_text(
                    std::iter::once(vec![
                        "SKU".into(),
                        "Item".into(),
                        "Opening".into(),
                        "Received".into(),
                        "Sold".into(),
                        "Repair use".into(),
                        "Closing".into(),
                        "Difference".into(),
                    ])
                    .chain(r.rows.iter().map(|x| {
                        vec![
                            x.sku.clone(),
                            x.item_name.clone(),
                            x.opening_quantity.to_string(),
                            x.purchase_receipts.to_string(),
                            x.sale_quantity.to_string(),
                            x.repair_consumption.to_string(),
                            x.closing_quantity.to_string(),
                            x.reconciliation_difference.to_string(),
                        ]
                    })),
                ),
                vec![format!("Rows: {}", r.total)],
            )
        }
        ExportReport::SlowMovingInventory => {
            let r = db
                .get_slow_moving_inventory_report(InventoryReportRequest {
                    range: range.cloned().ok_or_else(AppError::validation)?,
                    search: None,
                    limit: Some(100),
                    offset: Some(0),
                })
                .await?;
            (
                csv_text(
                    std::iter::once(vec![
                        "SKU".into(),
                        "Item".into(),
                        "Classification".into(),
                        "On hand".into(),
                        "Value minor".into(),
                        "Days since demand".into(),
                        "Net consumed".into(),
                    ])
                    .chain(r.rows.iter().map(|x| {
                        vec![
                            x.sku.clone(),
                            x.item_name.clone(),
                            x.movement_classification.clone(),
                            x.current_quantity.to_string(),
                            x.current_value_minor.to_string(),
                            x.days_since_last_demand
                                .map(|v| v.to_string())
                                .unwrap_or_default(),
                            x.net_units_consumed.to_string(),
                        ]
                    })),
                ),
                vec![format!("Rows: {}", r.total)],
            )
        }
        ExportReport::InventoryTurnover => {
            let r = db
                .get_inventory_turnover_report(InventoryReportRequest {
                    range: range.cloned().ok_or_else(AppError::validation)?,
                    search: None,
                    limit: Some(100),
                    offset: Some(0),
                })
                .await?;
            (
                csv_text(
                    std::iter::once(vec![
                        "SKU".into(),
                        "Item".into(),
                        "Opening".into(),
                        "Received".into(),
                        "Net consumed".into(),
                        "Closing".into(),
                        "Sell-through bps".into(),
                    ])
                    .chain(r.rows.iter().map(|x| {
                        vec![
                            x.sku.clone(),
                            x.item_name.clone(),
                            x.opening_quantity.to_string(),
                            x.units_received.to_string(),
                            x.net_units_consumed.to_string(),
                            x.closing_quantity.to_string(),
                            x.sell_through_basis_points.to_string(),
                        ]
                    })),
                ),
                vec![format!("Rows: {}", r.total)],
            )
        }
        ExportReport::Purchases => {
            let r = db
                .list_purchases(&crate::db::purchasing::PurchaseListParams {
                    date_from: range.map(|r| r.start_date.clone()),
                    date_to: range.map(|r| r.end_date.clone()),
                    limit: Some(1000000), // Max for export
                    ..Default::default()
                })
                .await?;
            (
                csv_text(
                    std::iter::once(vec![
                        "ID".into(),
                        "Date".into(),
                        "Reference".into(),
                        "Supplier".into(),
                        "Status".into(),
                        "Total Minor".into(),
                    ])
                    .chain(r.items.iter().map(|x| {
                        vec![
                            x.row.id.to_string(),
                            x.row.purchase_date.clone(),
                            x.row.invoice_reference.clone().unwrap_or_default(),
                            x.row.supplier_name.clone(),
                            x.row.status.clone(),
                            x.total_minor.to_string(),
                        ]
                    })),
                ),
                vec![format!("Rows: {}", r.items.len())],
            )
        }
        ExportReport::Repairs => {
            let r = db
                .list_repairs(&crate::db::repairs::RepairListParams {
                    date_from: range.map(|r| r.start_date.clone()),
                    date_to: range.map(|r| r.end_date.clone()),
                    limit: Some(1000000), // Max for export
                    ..Default::default()
                })
                .await?;
            (
                csv_text(
                    std::iter::once(vec![
                        "ID".into(),
                        "Number".into(),
                        "Customer".into(),
                        "Device".into(),
                        "Status".into(),
                        "Total Minor".into(),
                    ])
                    .chain(r.items.iter().map(|x| {
                        vec![
                            x.id.to_string(),
                            x.repair_number.clone(),
                            x.customer_name_snapshot.clone(),
                            format!("{} {}", x.device_brand, x.device_model),
                            x.status.clone(),
                            x.final_grand_total_minor
                                .map(|v| v.to_string())
                                .unwrap_or_default(),
                        ]
                    })),
                ),
                vec![format!("Rows: {}", r.items.len())],
            )
        }
        ExportReport::Expenses => {
            let r = db
                .list_expenses(crate::db::expenses::ExpenseListParams {
                    date_from: range.map(|r| r.start_date.clone()),
                    date_to: range.map(|r| r.end_date.clone()),
                    limit: Some(1000000), // Max for export
                    offset: Some(0),
                })
                .await?;
            (
                csv_text(
                    std::iter::once(vec![
                        "ID".into(),
                        "Date".into(),
                        "Category".into(),
                        "Vendor".into(),
                        "Payment Method".into(),
                        "Amount Minor".into(),
                    ])
                    .chain(r.items.iter().map(|x| {
                        vec![
                            x.id.to_string(),
                            x.expense_date.clone(),
                            x.category_name.clone(),
                            x.vendor.clone().unwrap_or_default(),
                            x.payment_method.clone(),
                            x.amount_minor.to_string(),
                        ]
                    })),
                ),
                vec![format!("Rows: {}", r.items.len())],
            )
        }
        ExportReport::StockMovements => {
            let r = db
                .list_item_stock_movements(
                    None,
                    &crate::db::items::MovementHistoryParams {
                        date_from: range.map(|r| r.start_date.clone()),
                        date_to: range.map(|r| r.end_date.clone()),
                        limit: Some(1000000), // Max for export
                        ..Default::default()
                    },
                )
                .await?;
            (
                csv_text(
                    std::iter::once(vec![
                        "ID".into(),
                        "Date".into(),
                        "Item ID".into(),
                        "Type".into(),
                        "Quantity Delta".into(),
                    ])
                    .chain(r.items.iter().map(|x| {
                        vec![
                            x.id.to_string(),
                            x.created_at.clone(),
                            x.item_id.to_string(),
                            x.movement_type.clone(),
                            x.quantity_delta.to_string(),
                        ]
                    })),
                ),
                vec![format!("Rows: {}", r.items.len())],
            )
        }
    };
    let bytes = match request.format {
        ExportFormat::Csv => csv,
        ExportFormat::Pdf => pdf_text(&pdf_lines(request.report, range, &settings, lines))?,
    };
    Ok((bytes, filename))
}

pub async fn export_report(
    app: &tauri::AppHandle,
    db: &Database,
    request: ExportRequest,
) -> AppResult<ExportResponse> {
    let (bytes, suggested) = build_export(db, &request).await?;
    let extension = extension(request.format);
    let selected = app
        .dialog()
        .file()
        .add_filter(extension.to_uppercase(), &[extension])
        .set_file_name(&suggested)
        .blocking_save_file();
    let Some(file) = selected else {
        return Ok(ExportResponse {
            status: ExportStatus::Cancelled,
            file_name: None,
        });
    };
    let path = file.into_path().map_err(|_| AppError::validation())?;
    if path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case(extension))
        != Some(true)
    {
        return Err(AppError::validation());
    }
    fs::write(&path, bytes).map_err(|_| AppError::internal())?;
    Ok(ExportResponse {
        status: ExportStatus::Saved,
        file_name: Path::new(&path)
            .file_name()
            .and_then(|n| n.to_str())
            .map(str::to_owned),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_quotes_unicode_newlines_and_formula_like_text_safely() {
        let bytes = csv_text(vec![vec![
            "Ali, \"Mobile\"\nدکان".into(),
            "=1+1".into(),
            "-125".into(),
        ]]);
        let text = String::from_utf8(bytes).expect("utf8 csv");
        assert!(text.starts_with('\u{FEFF}'));
        assert!(text.contains("\"Ali, \"\"Mobile\"\"\nدکان\""));
        assert!(text.contains("\"'=1+1\""));
        assert!(text.contains("\"-125\""));
    }

    #[test]
    fn csv_serializers_keep_authoritative_integer_columns() {
        let report = ProfitLossReport {
            range: ReportDateRange {
                start_date: "2026-07-01".into(),
                end_date: "2026-07-31".into(),
            },
            currency_code: "PKR".into(),
            sale_revenue_minor: 123456789012345,
            repair_revenue_minor: 0,
            gross_sales_minor: 123456789012345,
            return_deductions_minor: 0,
            net_sales_minor: 123456789012345,
            sale_cogs_minor: 1,
            repair_cogs_minor: 0,
            returned_cogs_minor: 0,
            cogs_minor: 1,
            gross_profit_minor: 123456789012344,
            expense_total_minor: 0,
            net_profit_minor: 123456789012344,
            expense_categories: vec![],
        };
        let csv = String::from_utf8(profit_csv(&report)).expect("utf8 csv");
        assert!(csv.starts_with("\u{FEFF}\"Metric\",\"Amount Minor\",\"Formatted Amount\"\r\n"));
        assert!(csv.contains("\"Sale revenue\",\"123456789012345\""));
        assert!(!csv.contains("1.23456789012345"));
    }

    #[test]
    fn pdf_is_valid_for_ascii_content_and_rejects_unsupported_unicode() {
        let pdf = pdf_text(&[
            "Profit and loss".into(),
            "Date range: 2026-07-01 to 2026-07-31".into(),
        ])
        .expect("pdf");
        assert!(pdf.starts_with(b"%PDF-1.4"));
        assert!(pdf.ends_with(b"%%EOF\n"));
        assert!(pdf_text(&["دکان".into()]).is_err());
    }
}
