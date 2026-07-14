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
    sqlx::query(
        "INSERT INTO customer_credit_ledger (customer_id, source_type, source_id, direction, amount_minor, balance_after_minor, created_at) \
         VALUES (?, ?, 1, ?, ?, (SELECT COALESCE(SUM(CASE WHEN direction = 'increase' THEN amount_minor ELSE -amount_minor END), 0) FROM customer_credit_ledger WHERE customer_id = ?) + CASE WHEN ? = 'increase' THEN ? ELSE -? END, '2026-01-01T00:00:00Z')"
    )
    .bind(customer_id)
    .bind(source)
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
        cash_received_minor: 6000,
        card_received_minor: 5000,
        card_reference: Some("AUTH123".to_string()),
        cashier_label: "Admin".to_string(),
        note: Some("Payment".to_string()),
    };

    let receipt = db.record_customer_credit_payment(req).await.unwrap();
    assert_eq!(receipt.opening_balance_minor, 10000);
    assert_eq!(receipt.cash_received_minor, 6000);
    assert_eq!(receipt.card_received_minor, 5000);
    assert_eq!(receipt.card_applied_minor, 5000); // Cards applied first
    assert_eq!(receipt.cash_applied_minor, 5000);
    assert_eq!(receipt.amount_applied_minor, 10000);
    assert_eq!(receipt.change_returned_minor, 1000); // 11000 - 10000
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
