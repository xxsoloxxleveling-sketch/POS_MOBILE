use super::*;
use tempfile::TempDir;

async fn fresh_db() -> (TempDir, Database) {
    let dir = TempDir::new().expect("temp dir");
    let db = Database::connect_at(&dir.path().join("test.db"))
        .await
        .expect("connect");
    db.migrate().await.expect("migrate");
    (dir, db)
}

fn range() -> ReportDateRange {
    ReportDateRange {
        start_date: "2026-07-01".to_string(),
        end_date: "2026-07-31".to_string(),
    }
}

async fn category(db: &Database) -> i64 {
    sqlx::query_scalar(
        "INSERT INTO categories (name, normalized_name, created_at, updated_at)
         VALUES ('Report', 'report', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
         ON CONFLICT(normalized_name) DO UPDATE SET name = excluded.name RETURNING id",
    )
    .fetch_one(db.pool())
    .await
    .unwrap()
}

async fn item(db: &Database, sku: &str, quantity: i64, cost: i64, active: bool) -> i64 {
    let category_id = category(db).await;
    sqlx::query_scalar(
        "INSERT INTO items
         (sku, name, normalized_name, category_id, sale_price_minor, average_cost_minor,
          on_hand_quantity, track_stock, is_service, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1000, ?, ?, 1, 0, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
         RETURNING id",
    )
    .bind(sku)
    .bind(format!("Item {sku}"))
    .bind(format!("item {sku}"))
    .bind(category_id)
    .bind(cost)
    .bind(quantity)
    .bind(active)
    .fetch_one(db.pool())
    .await
    .unwrap()
}

async fn customer(db: &Database) -> i64 {
    sqlx::query_scalar(
        "INSERT INTO customers (name, created_at, updated_at)
         VALUES ('Report Customer', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
    )
    .fetch_one(db.pool())
    .await
    .unwrap()
}

struct CompletedSaleFixture<'a> {
    item_id: i64,
    customer_id: Option<i64>,
    receipt: &'a str,
    date: &'a str,
    quantity: i64,
    total: i64,
    cost: i64,
    paid: i64,
    credit: i64,
}

async fn completed_sale(db: &Database, fixture: CompletedSaleFixture<'_>) -> (i64, i64) {
    let timestamp = format!("{}T12:00:00Z", fixture.date);
    let sale_id: i64 = sqlx::query_scalar(
        "INSERT INTO sales
         (receipt_number, status, customer_id, store_name_snapshot, currency_code_snapshot,
          cashier_label_snapshot, subtotal_minor, taxable_amount_minor, grand_total_minor,
          amount_paid_minor, credit_due_minor, created_at, updated_at, completed_at)
         VALUES (?, 'completed', ?, 'Store', 'PKR', 'Cashier', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(fixture.receipt)
    .bind(fixture.customer_id)
    .bind(fixture.total)
    .bind(fixture.total)
    .bind(fixture.total)
    .bind(fixture.paid)
    .bind(fixture.credit)
    .bind(&timestamp)
    .bind(&timestamp)
    .bind(&timestamp)
    .fetch_one(db.pool())
    .await
    .unwrap();
    let line_id: i64 = sqlx::query_scalar(
        "INSERT INTO sale_lines
         (sale_id, item_id, line_number, item_name_snapshot, item_sku_snapshot, quantity,
          unit_price_minor, unit_cost_minor, line_subtotal_minor, line_taxable_minor,
          line_tax_minor, line_total_minor, track_stock_snapshot, is_service_snapshot, created_at)
         VALUES (?, ?, 1, 'Snapshot item', ?, ?, ?, ?, ?, ?, 0, ?, 1, 0, ?) RETURNING id",
    )
    .bind(sale_id)
    .bind(fixture.item_id)
    .bind(fixture.receipt)
    .bind(fixture.quantity)
    .bind(fixture.total / fixture.quantity)
    .bind(fixture.cost)
    .bind(fixture.total)
    .bind(fixture.total)
    .bind(fixture.total)
    .bind(&timestamp)
    .fetch_one(db.pool())
    .await
    .unwrap();
    (sale_id, line_id)
}

#[test]
fn report_range_is_strict_inclusive_and_bounded() {
    assert!(range().validate().is_ok());
    assert!(ReportDateRange {
        start_date: "2026-07-01".into(),
        end_date: "2026-07-01".into()
    }
    .validate()
    .is_ok());
    for invalid in [
        ReportDateRange {
            start_date: "2026-07-31".into(),
            end_date: "2026-07-01".into(),
        },
        ReportDateRange {
            start_date: "2026-02-30".into(),
            end_date: "2026-03-01".into(),
        },
        ReportDateRange {
            start_date: "2025-01-01".into(),
            end_date: "2026-01-02".into(),
        },
    ] {
        assert_eq!(invalid.validate().unwrap_err().code, "validation_error");
    }
}

#[test]
fn inventory_movement_reconciliation_uses_signed_ledger_and_inclusive_boundaries() {
    let movements = vec![
        (10, "opening_balance".to_string(), "2026-06-30".to_string()),
        (5, "purchase_receipt".to_string(), "2026-07-01".to_string()),
        (-3, "sale".to_string(), "2026-07-31".to_string()),
        (1, "customer_return".to_string(), "2026-07-31".to_string()),
    ];
    let (_, row, last_in, last_demand, _) =
        Database::movement_totals(&movements, &range()).expect("movement totals");
    assert_eq!(row.opening_quantity, 10);
    assert_eq!(row.purchase_receipts, 5);
    assert_eq!(row.sale_quantity, 3);
    assert_eq!(row.customer_returns, 1);
    assert_eq!(row.closing_quantity, 13);
    assert_eq!(row.reconciliation_difference, 0);
    assert_eq!(last_in.as_deref(), Some("2026-07-31"));
    assert_eq!(last_demand.as_deref(), Some("2026-07-31"));
}

#[test]
fn inventory_movement_analysis_preserves_zero_demand_as_safe_denominator_case() {
    let movements = vec![(4, "opening_balance".to_string(), "2026-07-01".to_string())];
    let (net, row, _, demand, _) =
        Database::movement_totals(&movements, &range()).expect("movement totals");
    assert_eq!(net, 0);
    assert_eq!(row.reconciliation_difference, 0);
    assert!(demand.is_none());
}

#[tokio::test]
async fn empty_database_reports_zero_values_and_stable_methods() {
    let (_dir, db) = fresh_db().await;
    let profit = db.get_profit_loss_report(range()).await.unwrap();
    assert_eq!(profit.gross_sales_minor, 0);
    assert_eq!(profit.net_profit_minor, 0);
    let payments = db.get_payment_reconciliation_report(range()).await.unwrap();
    assert_eq!(payments.rows.len(), 5);
    assert!(payments.rows.iter().all(|row| row.net_minor == 0));
    let valuation = db.get_inventory_valuation_report().await.unwrap();
    assert_eq!(valuation.inventory_value_minor, 0);
}

#[tokio::test]
async fn completed_split_credit_sale_and_boundaries_reconcile() {
    let (_dir, db) = fresh_db().await;
    let item_id = item(&db, "SALE", 10, 250, true).await;
    let customer_id = customer(&db).await;
    let (sale_id, _) = completed_sale(
        &db,
        CompletedSaleFixture {
            item_id,
            customer_id: Some(customer_id),
            receipt: "START",
            date: "2026-07-01",
            quantity: 2,
            total: 2000,
            cost: 250,
            paid: 1500,
            credit: 500,
        },
    )
    .await;
    for (method, amount) in [("cash", 1000), ("card", 500)] {
        sqlx::query("INSERT INTO sale_payments (sale_id, method, amount_minor, created_at) VALUES (?, ?, ?, '2026-07-01T12:00:00Z')")
            .bind(sale_id).bind(method).bind(amount).execute(db.pool()).await.unwrap();
    }
    sqlx::query(
        "INSERT INTO customer_credit_ledger
         (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at)
         VALUES (?, 'sale', ?, 'increase', 500, 500, '2026-07-01T12:00:00Z')",
    )
    .bind(customer_id)
    .bind(sale_id)
    .execute(db.pool())
    .await
    .unwrap();
    let _ = completed_sale(
        &db,
        CompletedSaleFixture {
            item_id,
            customer_id: None,
            receipt: "END",
            date: "2026-07-31",
            quantity: 1,
            total: 1000,
            cost: 250,
            paid: 1000,
            credit: 0,
        },
    )
    .await;
    let _ = completed_sale(
        &db,
        CompletedSaleFixture {
            item_id,
            customer_id: None,
            receipt: "OUT",
            date: "2026-08-01",
            quantity: 1,
            total: 9000,
            cost: 250,
            paid: 9000,
            credit: 0,
        },
    )
    .await;

    let profit = db.get_profit_loss_report(range()).await.unwrap();
    assert_eq!(profit.sale_revenue_minor, 3000);
    assert_eq!(profit.sale_cogs_minor, 750);
    let payments = db.get_payment_reconciliation_report(range()).await.unwrap();
    let cash = payments
        .rows
        .iter()
        .find(|row| row.method == "cash")
        .unwrap();
    let card = payments
        .rows
        .iter()
        .find(|row| row.method == "card")
        .unwrap();
    let credit = payments
        .rows
        .iter()
        .find(|row| row.method == "customer_credit")
        .unwrap();
    assert_eq!(cash.sale_incoming_minor, 1000);
    assert_eq!(card.sale_incoming_minor, 500);
    assert_eq!(credit.credit_issued_minor, 500);
}

#[tokio::test]
async fn held_and_cancelled_sales_are_excluded() {
    let (_dir, db) = fresh_db().await;
    for (status, held_at, cancelled_at) in [
        ("held", Some("2026-07-05T00:00:00Z"), None),
        (
            "cancelled",
            Some("2026-07-05T00:00:00Z"),
            Some("2026-07-06T00:00:00Z"),
        ),
    ] {
        sqlx::query(
            "INSERT INTO sales
             (receipt_number, status, store_name_snapshot, currency_code_snapshot, cashier_label_snapshot,
              grand_total_minor, created_at, updated_at, held_at, completed_at, cancelled_at)
             VALUES (?, ?, 'S', 'PKR', 'A', 9999, '2026-07-05T00:00:00Z', '2026-07-06T00:00:00Z', ?, ?, ?)",
        )
        .bind(Option::<String>::None)
        .bind(status)
        .bind(held_at)
        .bind(Option::<String>::None)
        .bind(cancelled_at)
        .execute(db.pool())
        .await
        .unwrap();
    }
    assert_eq!(
        db.get_profit_loss_report(range())
            .await
            .unwrap()
            .gross_sales_minor,
        0
    );
}

#[tokio::test]
async fn partial_and_full_returns_deduct_revenue_reverse_snapshot_cost_and_reconcile_refunds() {
    let (_dir, db) = fresh_db().await;
    let item_id = item(&db, "RETURN", 3, 300, true).await;
    let (sale_id, line_id) = completed_sale(
        &db,
        CompletedSaleFixture {
            item_id,
            customer_id: None,
            receipt: "RET",
            date: "2026-07-02",
            quantity: 3,
            total: 3000,
            cost: 300,
            paid: 3000,
            credit: 0,
        },
    )
    .await;
    sqlx::query("UPDATE items SET average_cost_minor = 900 WHERE id = ?")
        .bind(item_id)
        .execute(db.pool())
        .await
        .unwrap();
    for (number, date, quantity, refund) in
        [("R1", "2026-07-10", 1, 1000), ("R2", "2026-07-31", 2, 2000)]
    {
        let return_id: i64 = sqlx::query_scalar(
            "INSERT INTO sale_returns
             (sale_id, return_number, refund_total_minor, refund_paid_minor, credit_adjusted_minor, created_at)
             VALUES (?, ?, ?, ?, 0, ?) RETURNING id",
        )
        .bind(sale_id).bind(number).bind(refund).bind(refund).bind(format!("{date}T10:00:00Z"))
        .fetch_one(db.pool()).await.unwrap();
        sqlx::query(
            "INSERT INTO sale_return_lines
             (return_id, sale_line_id, item_id, quantity, cumulative_quantity, unit_price_minor,
              unit_cost_minor, taxable_amount_minor, tax_refund_minor, previous_refunded_minor,
              line_refund_minor, cumulative_refund_minor, restore_stock, created_at)
             VALUES (?, ?, ?, ?, ?, 1000, 300, ?, 0, 0, ?, ?, 1, ?)",
        )
        .bind(return_id)
        .bind(line_id)
        .bind(item_id)
        .bind(quantity)
        .bind(if number == "R1" { 1 } else { 3 })
        .bind(refund)
        .bind(refund)
        .bind(refund)
        .bind(format!("{date}T10:00:00Z"))
        .execute(db.pool())
        .await
        .unwrap();
        sqlx::query("INSERT INTO sale_refunds (return_id, method, amount_minor, created_at) VALUES (?, 'cash', ?, ?)")
            .bind(return_id).bind(refund).bind(format!("{date}T10:00:00Z"))
            .execute(db.pool()).await.unwrap();
    }
    let report = db.get_profit_loss_report(range()).await.unwrap();
    assert_eq!(report.gross_sales_minor, 3000);
    assert_eq!(report.return_deductions_minor, 3000);
    assert_eq!(report.sale_cogs_minor, 900);
    assert_eq!(report.returned_cogs_minor, 900);
    assert_eq!(report.cogs_minor, 0);
    let payments = db.get_payment_reconciliation_report(range()).await.unwrap();
    assert_eq!(
        payments
            .rows
            .iter()
            .find(|r| r.method == "cash")
            .unwrap()
            .sale_refund_outgoing_minor,
        3000
    );
}

#[tokio::test]
async fn expenses_include_manual_and_recurring_rows_and_reduce_profit() {
    let (_dir, db) = fresh_db().await;
    let category_id: i64 =
        sqlx::query_scalar("SELECT id FROM expense_categories WHERE name = 'Rent'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    let rule_id: i64 = sqlx::query_scalar(
        "INSERT INTO recurring_expense_rules
         (category_id, amount_minor, payment_method, frequency, start_date, next_due_date, created_at, updated_at)
         VALUES (?, 200, 'card', 'monthly', '2026-07-01', '2026-08-01', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
    ).bind(category_id).fetch_one(db.pool()).await.unwrap();
    for (key, amount, rule, method) in [
        ("manual", 100_i64, None, "cash"),
        ("rule_1", 200_i64, Some(rule_id), "card"),
    ] {
        sqlx::query(
            "INSERT INTO expenses
             (category_id, expense_date, amount_minor, payment_method, recurring_rule_id, idempotency_key, created_at, updated_at)
             VALUES (?, '2026-07-15', ?, ?, ?, ?, '2026-07-15T00:00:00Z', '2026-07-15T00:00:00Z')",
        ).bind(category_id).bind(amount).bind(method).bind(rule).bind(key).execute(db.pool()).await.unwrap();
    }
    let profit = db.get_profit_loss_report(range()).await.unwrap();
    assert_eq!(profit.expense_total_minor, 300);
    assert_eq!(profit.net_profit_minor, -300);
    assert_eq!(profit.expense_categories[0].amount_minor, 300);
}

#[tokio::test]
async fn credit_collection_is_cash_activity_but_never_revenue() {
    let (_dir, db) = fresh_db().await;
    let customer_id = customer(&db).await;
    sqlx::query(
        "INSERT INTO customer_credit_payments
         (payment_number, customer_id, idempotency_key, cash_received_minor, card_received_minor,
          cash_applied_minor, card_applied_minor, amount_applied_minor, change_returned_minor,
          opening_balance_minor, closing_balance_minor, cashier_label_snapshot,
          receipt_snapshot_version, receipt_snapshot_json, created_at)
         VALUES ('CP1', ?, 'collection', 600, 0, 500, 0, 500, 100, 500, 0, 'A', 1, '{}', '2026-07-20T00:00:00Z')",
    ).bind(customer_id).execute(db.pool()).await.unwrap();
    assert_eq!(
        db.get_profit_loss_report(range())
            .await
            .unwrap()
            .gross_sales_minor,
        0
    );
    let payments = db.get_payment_reconciliation_report(range()).await.unwrap();
    let cash = payments
        .rows
        .iter()
        .find(|row| row.method == "cash")
        .unwrap();
    assert_eq!(cash.credit_collection_incoming_minor, 600);
    assert_eq!(cash.change_outgoing_minor, 100);
}

#[tokio::test]
async fn inventory_valuation_handles_active_zero_negative_and_inactive_items() {
    let (_dir, db) = fresh_db().await;
    item(&db, "POSITIVE", 4, 250, true).await;
    item(&db, "ZERO", 0, 900, true).await;
    item(&db, "NEGATIVE", -2, 900, true).await;
    item(&db, "INACTIVE", 10, 500, false).await;
    let report = db.get_inventory_valuation_report().await.unwrap();
    assert_eq!(report.inventory_value_minor, 1000);
    assert_eq!(report.positive_quantity_units, 4);
    assert_eq!(report.zero_quantity_item_count, 1);
    assert_eq!(report.negative_quantity_item_count, 1);
    assert_eq!(report.negative_quantity_units, 2);
    assert_eq!(report.excluded_inactive_item_count, 1);
}

#[tokio::test]
async fn inventory_multiplication_and_report_total_overflow_fail_safely() {
    let (_dir, db) = fresh_db().await;
    item(&db, "OVERFLOW", 2, i64::MAX, true).await;
    assert_eq!(
        db.get_inventory_valuation_report().await.unwrap_err().code,
        "validation_error"
    );

    let (_dir2, db2) = fresh_db().await;
    for index in 0..2 {
        sqlx::query(
            "INSERT INTO sales
             (receipt_number, status, store_name_snapshot, currency_code_snapshot, cashier_label_snapshot,
              grand_total_minor, amount_paid_minor, created_at, updated_at, completed_at)
             VALUES (?, 'completed', 'S', 'PKR', 'A', ?, ?, '2026-07-01T00:00:00Z',
                     '2026-07-01T00:00:00Z', '2026-07-01T00:00:00Z')",
        ).bind(format!("MAX{index}")).bind(i64::MAX).bind(i64::MAX).execute(db2.pool()).await.unwrap();
    }
    assert_eq!(
        db2.get_profit_loss_report(range()).await.unwrap_err().code,
        "validation_error"
    );
}

#[tokio::test]
async fn finalized_repairs_recognize_revenue_cost_payment_and_credit() {
    let (_dir, db) = fresh_db().await;
    let customer_id = customer(&db).await;
    let item_id = item(&db, "REPAIR", 5, 200, true).await;
    let repair_id: i64 = sqlx::query_scalar(
        "INSERT INTO repair_jobs
         (repair_number, customer_id, customer_name_snapshot, device_type, device_brand, device_model,
          reported_fault, access_state, status, current_estimate_revision, approved_estimate_revision,
          final_labor_subtotal_minor, final_parts_subtotal_minor, final_discount_minor,
          final_taxable_amount_minor, final_tax_enabled, final_tax_rate_basis_points, final_tax_total_minor,
          final_grand_total_minor, final_cash_card_paid_minor, final_credit_due_minor, final_change_due_minor,
          store_name_snapshot, currency_code_snapshot, created_at, updated_at, delivered_at)
         VALUES ('REP1', ?, 'Customer', 'Phone', 'Brand', 'Model', 'Fault', 'not_required',
                 'delivered', 1, 1, 600, 400, 0, 1000, 0, 0, 0, 1000, 800, 200, 0,
                 'Store', 'PKR', '2026-06-01T00:00:00Z', '2026-07-15T12:00:00Z',
                 '2026-07-15T12:00:00Z') RETURNING id",
    )
    .bind(customer_id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO repair_estimate_revisions
         (repair_id, revision_number, status, labor_subtotal_minor, parts_subtotal_minor,
          taxable_amount_minor, grand_total_minor, created_at, approved_at)
         VALUES (?, 1, 'approved', 600, 400, 1000, 1000, '2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z')",
    )
    .bind(repair_id)
    .execute(db.pool())
    .await
    .unwrap();
    let operation_id: i64 = sqlx::query_scalar(
        "INSERT INTO repair_operations
         (repair_id, operation_type, idempotency_key, intent_snapshot_json, result_snapshot_json, created_at)
         VALUES (?, 'consume_part', 'repair-consume', '{}', '{}', '2026-06-02T00:00:00Z') RETURNING id",
    )
    .bind(repair_id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    let part_id: i64 = sqlx::query_scalar(
        "INSERT INTO repair_parts
         (repair_id, estimate_revision, item_id, line_number, item_name_snapshot, item_sku_snapshot,
          track_stock_snapshot, is_service_snapshot, requested_quantity, consumed_quantity,
          unit_selling_price_minor, line_subtotal_minor, line_taxable_minor, line_tax_minor,
          line_total_minor, locked, created_at, updated_at)
         VALUES (?, 1, ?, 1, 'Part', 'REPAIR', 1, 0, 2, 2, 200, 400, 400, 0, 400, 1,
                 '2026-06-01T00:00:00Z', '2026-06-02T00:00:00Z') RETURNING id",
    )
    .bind(repair_id)
    .bind(item_id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO repair_part_events
         (repair_id, repair_part_id, operation_id, event_type, quantity, unit_cost_minor,
          total_cost_minor, created_at)
         VALUES (?, ?, ?, 'consume', 2, 200, 400, '2026-06-02T00:00:00Z')",
    )
    .bind(repair_id)
    .bind(part_id)
    .bind(operation_id)
    .execute(db.pool())
    .await
    .unwrap();
    let payment_operation: i64 = sqlx::query_scalar(
        "INSERT INTO repair_operations
         (repair_id, operation_type, idempotency_key, intent_snapshot_json, result_snapshot_json, created_at)
         VALUES (?, 'deliver', 'repair-deliver', '{}', '{}', '2026-07-15T12:00:00Z') RETURNING id",
    )
    .bind(repair_id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO repair_payment_events
         (repair_id, operation_id, event_type, stage, cash_amount_minor, card_amount_minor,
          card_reference, created_at)
         VALUES (?, ?, 'final_payment', 'final', 500, 300, 'AUTH', '2026-07-15T12:00:00Z')",
    )
    .bind(repair_id)
    .bind(payment_operation)
    .execute(db.pool())
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO customer_credit_ledger
         (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at)
         VALUES (?, 'repair', ?, 'increase', 200, 200, '2026-07-15T12:00:00Z')",
    )
    .bind(customer_id)
    .bind(repair_id)
    .execute(db.pool())
    .await
    .unwrap();

    let profit = db.get_profit_loss_report(range()).await.unwrap();
    assert_eq!(profit.repair_revenue_minor, 1000);
    assert_eq!(profit.repair_cogs_minor, 400);
    let payments = db.get_payment_reconciliation_report(range()).await.unwrap();
    assert_eq!(
        payments
            .rows
            .iter()
            .find(|row| row.method == "cash")
            .unwrap()
            .repair_incoming_minor,
        500
    );
    assert_eq!(
        payments
            .rows
            .iter()
            .find(|row| row.method == "card")
            .unwrap()
            .repair_incoming_minor,
        300
    );
    assert_eq!(
        payments
            .rows
            .iter()
            .find(|row| row.method == "customer_credit")
            .unwrap()
            .credit_issued_minor,
        200
    );
}

#[tokio::test]
async fn dashboard_summary_empty_database_returns_authoritative_zeros() {
    let (_dir, db) = fresh_db().await;
    let summary = db.get_dashboard_summary(range()).await.unwrap();
    assert_eq!(summary.net_sales_minor, 0);
    assert_eq!(summary.gross_profit_minor, 0);
    assert_eq!(summary.expense_total_minor, 0);
    assert_eq!(summary.net_profit_minor, 0);
    assert!(summary
        .payments
        .iter()
        .all(|row| row.total_incoming_minor == 0
            && row.total_outgoing_minor == 0
            && row.net_minor == 0));
    assert_eq!(summary.credit.total_outstanding_minor, 0);
    assert_eq!(summary.inventory_value_minor, 0);
    assert_eq!(summary.low_stock_count, 0);
    assert_eq!(summary.out_of_stock_count, 0);
    assert_eq!(summary.slow_or_no_demand_count, 0);
    assert!(summary.outstanding_attention.is_empty());
    assert!(summary.slow_moving_attention.is_empty());
}

#[tokio::test]
async fn test_explain_query_plans() {
    let (_dir, db) = fresh_db().await;

    let repair_explain: Vec<(i32, i32, i32, String)> = sqlx::query_as(
        "EXPLAIN QUERY PLAN SELECT id FROM repair_jobs WHERE created_at >= '2026-01-01' AND created_at <= '2026-12-31' ORDER BY created_at DESC, id DESC LIMIT 10 OFFSET 0"
    ).fetch_all(db.pool()).await.unwrap();
    println!("REPAIR QUERY PLAN (Without Index):");
    for row in &repair_explain {
        println!("{:?}", row);
    }

    let movement_explain: Vec<(i32, i32, i32, String)> = sqlx::query_as(
        "EXPLAIN QUERY PLAN SELECT id FROM stock_movements WHERE created_at >= '2026-01-01' AND created_at <= '2026-12-31' ORDER BY created_at DESC, id DESC LIMIT 10 OFFSET 0"
    ).fetch_all(db.pool()).await.unwrap();
    println!("STOCK MOVEMENT QUERY PLAN (Without Index):");
    for row in &movement_explain {
        println!("{:?}", row);
    }

    sqlx::query(
        "CREATE INDEX idx_repair_jobs_created_at_test ON repair_jobs (created_at DESC, id DESC);",
    )
    .execute(db.pool())
    .await
    .unwrap();
    sqlx::query("CREATE INDEX idx_stock_movements_created_at_test ON stock_movements (created_at DESC, id DESC);").execute(db.pool()).await.unwrap();

    let repair_explain2: Vec<(i32, i32, i32, String)> = sqlx::query_as(
        "EXPLAIN QUERY PLAN SELECT id FROM repair_jobs WHERE created_at >= '2026-01-01' AND created_at <= '2026-12-31' ORDER BY created_at DESC, id DESC LIMIT 10 OFFSET 0"
    ).fetch_all(db.pool()).await.unwrap();
    println!("REPAIR QUERY PLAN (With Index):");
    for row in &repair_explain2 {
        println!("{:?}", row);
    }

    let movement_explain2: Vec<(i32, i32, i32, String)> = sqlx::query_as(
        "EXPLAIN QUERY PLAN SELECT id FROM stock_movements WHERE created_at >= '2026-01-01' AND created_at <= '2026-12-31' ORDER BY created_at DESC, id DESC LIMIT 10 OFFSET 0"
    ).fetch_all(db.pool()).await.unwrap();
    println!("STOCK MOVEMENT QUERY PLAN (With Index):");
    for row in &movement_explain2 {
        println!("{:?}", row);
    }
}
