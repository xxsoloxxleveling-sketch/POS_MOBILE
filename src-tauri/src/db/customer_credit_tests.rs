use super::*;
use tempfile::TempDir;

async fn fresh_db() -> (TempDir, Database) {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("test.db");
    let db = Database::connect_at(&path).await.expect("connect");
    db.migrate().await.expect("migrate");
    (dir, db)
}

async fn seed_customer(db: &Database, name: &str, phone: &str, limit: Option<i64>) -> i64 {
    sqlx::query_scalar(
        "INSERT INTO customers (name, phone, credit_limit_minor, created_at, updated_at) \
         VALUES (?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z') RETURNING id",
    )
    .bind(name)
    .bind(phone)
    .bind(limit)
    .fetch_one(db.pool())
    .await
    .unwrap()
}

async fn seed_credit(db: &Database, customer_id: i64, amount: i64, source: &str, direction: &str) {
    let source_id: i64 =
        sqlx::query_scalar("SELECT COALESCE(MAX(source_id), 0) + 1 FROM customer_credit_ledger")
            .fetch_one(db.pool())
            .await
            .unwrap();
    sqlx::query(
        "INSERT INTO customer_credit_ledger (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
         VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(SUM(CASE WHEN direction = 'increase' THEN amount_minor ELSE -amount_minor END), 0) FROM customer_credit_ledger WHERE customer_id = ?) + CASE WHEN ? = 'increase' THEN ? ELSE -? END, '2026-01-01T00:00:00Z')"
    )
    .bind(customer_id)
    .bind(source)
    .bind(source_id)
    .bind(direction)
    .bind(amount)
    .bind(customer_id)
    .bind(direction)
    .bind(amount)
    .bind(amount)
    .execute(db.pool())
    .await
    .unwrap();
}

#[tokio::test]
async fn test_verify_balance_empty() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0001", None).await;

    let mut tx = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 0);
}

#[tokio::test]
async fn test_verify_balance_with_history() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0002", None).await;

    seed_credit(&db, customer_id, 15000, "sale", "increase").await;
    seed_credit(&db, customer_id, 5000, "repair", "increase").await;
    seed_credit(&db, customer_id, 8000, "credit_payment", "decrease").await;

    let mut tx = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 12000); // 15000 + 5000 - 8000
}

#[tokio::test]
async fn test_repayment_success_mixed_tender() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0003", None).await;
    seed_credit(&db, customer_id, 10000, "sale", "increase").await; // owes 100.00

    let idempotency_key = format!(
        "test-uuid-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let req = RecordCustomerCreditPaymentRequest {
        customer_id,
        idempotency_key: idempotency_key.clone(),
        cash_received_minor: 5000,
        card_received_minor: 5000,
        card_reference: Some("AUTH123".to_string()),
        cashier_label: "Admin".to_string(),
        note: Some("Payment".to_string()),
    };

    let receipt = db.record_customer_credit_payment(req).await.unwrap();
    assert_eq!(receipt.opening_balance_minor, 10000);
    assert_eq!(receipt.cash_received_minor, 5000);
    assert_eq!(receipt.card_received_minor, 5000);
    assert_eq!(receipt.card_applied_minor, 5000); // Cards applied first
    assert_eq!(receipt.cash_applied_minor, 5000); // Remaining to cash
    assert_eq!(receipt.amount_applied_minor, 10000);
    assert_eq!(receipt.change_returned_minor, 0);
    assert_eq!(receipt.closing_balance_minor, 0);
    assert!(receipt.payment_number.starts_with("CP"));

    // Verify ledger
    let mut tx = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 0);
}

#[tokio::test]
async fn test_repayment_idempotency() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0004", None).await;
    seed_credit(&db, customer_id, 20000, "sale", "increase").await;

    let idempotency_key = format!(
        "test-uuid-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let req1 = RecordCustomerCreditPaymentRequest {
        customer_id,
        idempotency_key: idempotency_key.clone(),
        cash_received_minor: 20000,
        card_received_minor: 0,
        card_reference: None,
        cashier_label: "Admin".to_string(),
        note: None,
    };

    let receipt1 = db
        .record_customer_credit_payment(req1.clone())
        .await
        .unwrap();

    // Replaying exact same request should return the same receipt
    let receipt2 = db
        .record_customer_credit_payment(req1.clone())
        .await
        .unwrap();
    assert_eq!(receipt1.payment_number, receipt2.payment_number);

    // Ledger balance should only be reduced once
    let mut tx = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 0);

    // Conflicting request with same idempotency key should fail
    let req2 = RecordCustomerCreditPaymentRequest {
        cash_received_minor: 10000, // Different
        ..req1
    };
    let err = db.record_customer_credit_payment(req2).await.unwrap_err();
    assert_eq!(err.code, "conflict");
}

#[tokio::test]
async fn test_repayment_validations() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0005", None).await;
    seed_credit(&db, customer_id, 10000, "sale", "increase").await;

    // Card payment without reference
    let req = RecordCustomerCreditPaymentRequest {
        customer_id,
        idempotency_key: format!(
            "test-uuid-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ),
        cash_received_minor: 0,
        card_received_minor: 5000,
        card_reference: None,
        cashier_label: "Admin".to_string(),
        note: None,
    };
    let err = db.record_customer_credit_payment(req).await.unwrap_err();
    assert_eq!(err.code, "validation_error");

    // Overpayment with card
    let req = RecordCustomerCreditPaymentRequest {
        customer_id,
        idempotency_key: format!(
            "test-uuid-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ),
        cash_received_minor: 0,
        card_received_minor: 15000, // Owes 10000
        card_reference: Some("AUTH".to_string()),
        cashier_label: "Admin".to_string(),
        note: None,
    };
    let err = db.record_customer_credit_payment(req).await.unwrap_err();
    assert_eq!(err.code, "validation_error");
}

#[tokio::test]
async fn test_customer_credit_statement() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0006", None).await;

    seed_credit(&db, customer_id, 5000, "sale", "increase").await;
    seed_credit(&db, customer_id, 10000, "repair", "increase").await;

    let statement = db
        .get_customer_credit_statement(customer_id, 1, 10)
        .await
        .unwrap();
    assert_eq!(statement.total_count, 2);
    assert_eq!(statement.rows.len(), 2);

    // Sorted descending by id/created_at
    assert_eq!(statement.rows[0].source_type, "repair");
    assert_eq!(statement.rows[0].balance_after_minor, 15000); // 5000 + 10000

    assert_eq!(statement.rows[1].source_type, "sale");
    assert_eq!(statement.rows[1].balance_after_minor, 5000);
}

#[tokio::test]
async fn test_customer_credit_summary() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0007", None).await;

    seed_credit(&db, customer_id, 25000, "sale", "increase").await;

    let summary = db.get_customer_credit_summary(customer_id).await.unwrap();
    assert_eq!(summary.current_balance_minor, 25000);
}

#[tokio::test]
async fn test_sequential_ledger_integrity() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0010", None).await;

    // A: Credit Sale = 1000
    seed_credit(&db, customer_id, 1000, "sale", "increase").await;

    // B: Payment = 400
    seed_credit(&db, customer_id, 400, "credit_payment", "decrease").await;

    // C: Credit Sale = 300
    seed_credit(&db, customer_id, 300, "sale", "increase").await;

    // D: Refund = 200
    seed_credit(&db, customer_id, 200, "sale_return", "decrease").await;

    // Balance should be 700 (1000 - 400 + 300 - 200)
    let mut tx = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 700);

    // E: Attempt Payment = 800 (overpayment)
    let req = RecordCustomerCreditPaymentRequest {
        customer_id,
        idempotency_key: "fail_overpayment".to_string(),
        cash_received_minor: 800,
        card_received_minor: 0,
        card_reference: None,
        cashier_label: "Admin".to_string(),
        note: None,
    };
    let err = db.record_customer_credit_payment(req).await.unwrap_err();
    assert_eq!(err.code, "validation_error");

    let mut tx2 = db.pool().begin().await.unwrap();
    let balance_after_fail = verify_and_calculate_credit_balance(&mut *tx2, customer_id)
        .await
        .unwrap();
    assert_eq!(balance_after_fail, 700);
}

#[tokio::test]
async fn test_payment_rollback() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0011", None).await;
    seed_credit(&db, customer_id, 1000, "sale", "increase").await;

    let mut tx = db.pool().begin().await.unwrap();
    // Simulate payment creation succeeds
    sqlx::query("INSERT INTO customer_credit_payments (payment_number, customer_id, idempotency_key, cash_received_minor, card_received_minor, cash_applied_minor, card_applied_minor, amount_applied_minor, change_returned_minor, opening_balance_minor, closing_balance_minor, cashier_label_snapshot, receipt_snapshot_version, receipt_snapshot_json, created_at) VALUES ('CP_FAIL', ?, 'key', 400, 0, 400, 0, 400, 0, 1000, 600, 'Admin', 1, '{}', '2026-01-01T00:00:00Z')")
        .bind(customer_id)
        .execute(&mut *tx)
        .await
        .unwrap();

    // Simulate ledger update fails (invalid source_type)
    let res = sqlx::query("INSERT INTO customer_credit_ledger (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) VALUES (?, 'invalid_type', 1, 'decrease', 400, 600, '2026-01-01T00:00:00Z')")
        .bind(customer_id)
        .execute(&mut *tx)
        .await;

    assert!(res.is_err());

    // Full transaction rollback
    tx.rollback().await.unwrap();

    // Verify
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM customer_credit_payments WHERE payment_number = 'CP_FAIL'",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(count, 0);

    let mut tx2 = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx2, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 1000); // Unchanged
}

#[tokio::test]
async fn test_refund_rollback() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0012", None).await;
    seed_credit(&db, customer_id, 1000, "sale", "increase").await;

    let mut tx = db.pool().begin().await.unwrap();

    // Seed a dummy sale to satisfy FK
    sqlx::query("INSERT INTO sales (id, status, receipt_number, completed_at, store_name_snapshot, currency_code_snapshot, cashier_label_snapshot, created_at, updated_at) VALUES (1, 'completed', 'REC123', '2026-01-01T00:00:00Z', 'S', 'PKR', 'A', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')")
        .execute(&mut *tx)
        .await
        .unwrap();

    // Simulate return creation succeeds
    sqlx::query("INSERT INTO sale_returns (sale_id, return_number, refund_total_minor, refund_paid_minor, credit_adjusted_minor, created_at) VALUES (1, 'R_FAIL', 200, 0, 200, '2026-01-01T00:00:00Z')")
        .execute(&mut *tx)
        .await
        .unwrap();

    // Simulate ledger update fails (invalid direction)
    let res = sqlx::query("INSERT INTO customer_credit_ledger (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) VALUES (?, 'sale_return', 1, 'invalid', 200, 800, '2026-01-01T00:00:00Z')")
        .bind(customer_id)
        .execute(&mut *tx)
        .await;

    assert!(res.is_err());

    tx.rollback().await.unwrap();

    // Verify
    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sale_returns WHERE return_number = 'R_FAIL'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(count, 0);

    let mut tx2 = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx2, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 1000); // Unchanged
}

#[tokio::test]
async fn test_credit_summary_consistency() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0013", None).await;

    seed_credit(&db, customer_id, 1000, "sale", "increase").await;
    seed_credit(&db, customer_id, 400, "credit_payment", "decrease").await;
    seed_credit(&db, customer_id, 300, "sale", "increase").await;
    seed_credit(&db, customer_id, 200, "sale_return", "decrease").await;

    let summary = db.get_customer_credit_summary_report().await.unwrap();
    assert_eq!(summary.total_outstanding_minor, 700);
    assert_eq!(summary.customers_with_balance, 1);
    assert_eq!(summary.largest_outstanding_minor, 700);
    assert_eq!(summary.average_outstanding_minor, 700);
}

#[tokio::test]
async fn test_repayment_validations_mixed_tender_overpayment() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0014", None).await;
    seed_credit(&db, customer_id, 500, "sale", "increase").await;

    let req = RecordCustomerCreditPaymentRequest {
        customer_id,
        idempotency_key: format!(
            "test-uuid-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ),
        cash_received_minor: 300,
        card_received_minor: 300, // Total 600
        card_reference: Some("REF".to_string()),
        cashier_label: "Admin".to_string(),
        note: None,
    };
    let err = db.record_customer_credit_payment(req).await.unwrap_err();
    assert_eq!(err.code, "validation_error");

    let mut tx = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 500); // Unchanged
}

#[tokio::test]
async fn test_repayment_exact_mixed_tender() {
    let (_dir, db) = fresh_db().await;
    let customer_id = seed_customer(&db, "Test Customer", "555-0015", None).await;
    seed_credit(&db, customer_id, 500, "sale", "increase").await;

    let req = RecordCustomerCreditPaymentRequest {
        customer_id,
        idempotency_key: format!(
            "test-uuid-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ),
        cash_received_minor: 200,
        card_received_minor: 300, // Total 500, exactly the balance
        card_reference: Some("REF".to_string()),
        cashier_label: "Admin".to_string(),
        note: None,
    };
    let receipt = db.record_customer_credit_payment(req).await.unwrap();

    assert_eq!(receipt.opening_balance_minor, 500);
    assert_eq!(receipt.cash_received_minor, 200);
    assert_eq!(receipt.card_received_minor, 300);
    assert_eq!(receipt.card_applied_minor, 300);
    assert_eq!(receipt.cash_applied_minor, 200);
    assert_eq!(receipt.amount_applied_minor, 500);
    assert_eq!(receipt.change_returned_minor, 0);
    assert_eq!(receipt.closing_balance_minor, 0);

    let mut tx = db.pool().begin().await.unwrap();
    let balance = verify_and_calculate_credit_balance(&mut *tx, customer_id)
        .await
        .unwrap();
    assert_eq!(balance, 0);
}
