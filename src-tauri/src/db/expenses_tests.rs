#[cfg(test)]
use crate::db::expenses::{
    CreateExpenseRequest, CreateRecurringExpenseRuleRequest, UpdateRecurringExpenseRuleRequest,
};
use crate::db::Database;
use tempfile::TempDir;

async fn fresh_db() -> (TempDir, Database) {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("test.db");
    let db = Database::connect_at(&path).await.expect("connect");
    db.migrate().await.expect("migrate");
    (dir, db)
}

#[tokio::test]
async fn test_create_and_list_expenses() {
    let (_dir, db) = fresh_db().await;

    let categories = db.get_expense_categories().await.unwrap();
    assert!(!categories.is_empty());
    let cat_id = categories[0].id;

    let req = CreateExpenseRequest {
        category_id: cat_id,
        expense_date: "2026-07-15".to_string(),
        amount_minor: 5000,
        payment_method: "cash".to_string(),
        vendor: Some("Office Supplies Co".to_string()),
        notes: Some("Paper and pens".to_string()),
        idempotency_key: "test_idemp_1".to_string(),
    };

    let expense = db.record_expense(req.clone()).await.unwrap();
    assert_eq!(expense.amount_minor, 5000);
    assert_eq!(expense.vendor.as_deref(), Some("Office Supplies Co"));

    // Idempotency check: should return the same expense, not create a new one
    let expense2 = db.record_expense(req.clone()).await.unwrap();
    assert_eq!(expense.id, expense2.id);

    // Test negative amount validation
    let mut bad_req = req.clone();
    bad_req.amount_minor = -500;
    bad_req.idempotency_key = "test_idemp_2".to_string();
    assert!(db.record_expense(bad_req).await.is_err());

    // Test invalid category validation
    let mut bad_req2 = req.clone();
    bad_req2.category_id = 9999;
    bad_req2.idempotency_key = "test_idemp_3".to_string();
    assert!(db.record_expense(bad_req2).await.is_err());

    let list = db
        .list_expenses(crate::db::expenses::ExpenseListParams {
            limit: Some(10),
            offset: Some(0),
            date_from: None,
            date_to: None,
        })
        .await
        .unwrap();
    assert_eq!(list.items.len(), 1);
}

#[tokio::test]
async fn expense_idempotency_rejects_a_different_payload() {
    let (_dir, db) = fresh_db().await;
    let category_id = db.get_expense_categories().await.unwrap()[0].id;
    let request = CreateExpenseRequest {
        category_id,
        expense_date: "2026-07-15".to_string(),
        amount_minor: 5000,
        payment_method: "cash".to_string(),
        vendor: None,
        notes: None,
        idempotency_key: "same-key".to_string(),
    };
    db.record_expense(request.clone()).await.unwrap();

    let mut conflicting = request;
    conflicting.amount_minor = 6000;
    let error = db.record_expense(conflicting).await.unwrap_err();
    assert_eq!(error.code, "conflict");

    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM expenses")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
async fn expense_validation_rejects_invalid_dates_methods_and_empty_keys() {
    let (_dir, db) = fresh_db().await;
    let category_id = db.get_expense_categories().await.unwrap()[0].id;
    let base = CreateExpenseRequest {
        category_id,
        expense_date: "2026-07-15".to_string(),
        amount_minor: 5000,
        payment_method: "cash".to_string(),
        vendor: None,
        notes: None,
        idempotency_key: "valid-key".to_string(),
    };

    for invalid in [
        CreateExpenseRequest {
            expense_date: "2026-02-30".to_string(),
            ..base.clone()
        },
        CreateExpenseRequest {
            payment_method: "other".to_string(),
            ..base.clone()
        },
        CreateExpenseRequest {
            idempotency_key: " ".to_string(),
            ..base.clone()
        },
        CreateExpenseRequest {
            amount_minor: 0,
            ..base.clone()
        },
    ] {
        assert_eq!(
            db.record_expense(invalid).await.unwrap_err().code,
            "validation_error"
        );
    }
}

#[tokio::test]
async fn test_recurring_expense_generation() {
    let (_dir, db) = fresh_db().await;

    let categories = db.get_expense_categories().await.unwrap();
    let cat_id = categories[0].id;

    // Use sqlite date math for a safe past date
    let start_date: String = sqlx::query_scalar("SELECT date('now', '-2 days')")
        .fetch_one(db.pool())
        .await
        .unwrap();

    let req = CreateRecurringExpenseRuleRequest {
        category_id: cat_id,
        amount_minor: 1000,
        payment_method: "bank_transfer".to_string(),
        vendor: Some("Software Sub".to_string()),
        notes: None,
        frequency: "daily".to_string(),
        start_date: start_date.clone(),
    };

    let rule = db.create_recurring_rule(req.clone()).await.unwrap();
    assert_eq!(rule.next_due_date, start_date);

    // Duplicate generation protection validation
    let generated = db.generate_due_recurring_expenses().await.unwrap();
    assert_eq!(generated, 3); // start_date, start_date+1, today
    let generated2 = db.generate_due_recurring_expenses().await.unwrap();
    assert_eq!(generated2, 0); // Duplicate generation protection

    // Test Update Rule
    let update_req = UpdateRecurringExpenseRuleRequest {
        category_id: cat_id,
        amount_minor: 2000,
        payment_method: "cash".to_string(),
        vendor: Some("Updated Sub".to_string()),
        notes: None,
        frequency: "daily".to_string(),
        start_date: start_date.clone(),
        is_active: true,
    };
    let updated_rule = db.update_recurring_rule(rule.id, update_req).await.unwrap();
    assert_eq!(updated_rule.amount_minor, 2000);
    assert_eq!(updated_rule.payment_method, "cash");

    // Test Disable Rule
    let disable_req = UpdateRecurringExpenseRuleRequest {
        category_id: cat_id,
        amount_minor: 2000,
        payment_method: "cash".to_string(),
        vendor: Some("Updated Sub".to_string()),
        notes: None,
        frequency: "daily".to_string(),
        start_date: start_date.clone(),
        is_active: false, // Disabling
    };
    let disabled_rule = db
        .update_recurring_rule(rule.id, disable_req)
        .await
        .unwrap();
    assert!(!disabled_rule.is_active);

    // Set next due date in the past manually to verify it won't generate if disabled
    sqlx::query("UPDATE recurring_expense_rules SET next_due_date = ? WHERE id = ?")
        .bind(start_date)
        .bind(rule.id)
        .execute(db.pool())
        .await
        .unwrap();

    let generated3 = db.generate_due_recurring_expenses().await.unwrap();
    assert_eq!(generated3, 0); // Should be 0 because it's disabled
}

#[tokio::test]
async fn expense_schema_enforces_integrity_constraints() {
    let (_dir, db) = fresh_db().await;
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(db.pool())
        .await
        .unwrap();
    let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
        .fetch_one(db.pool())
        .await
        .unwrap();
    let category_id = db.get_expense_categories().await.unwrap()[0].id;

    assert_eq!(integrity, "ok");
    assert_eq!(foreign_keys, 1);
    assert!(sqlx::query(
        "INSERT INTO expenses (category_id, expense_date, amount_minor, payment_method, idempotency_key, created_at, updated_at) VALUES (?, '2026-02-30', 100, 'cash', 'bad-date', '2026-07-15T00:00:00Z', '2026-07-15T00:00:00Z')"
    )
    .bind(category_id)
    .execute(db.pool())
    .await
    .is_err());
}

#[tokio::test]
async fn expense_migration_upgrades_a_phase_six_database_without_data_loss() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("upgrade.db");
    let db = Database::connect_at(&path).await.expect("connect");

    for migration in [
        include_str!("../../migrations/0001_initial.sql"),
        include_str!("../../migrations/0002_foundation_inventory.sql"),
        include_str!("../../migrations/0003_purchasing.sql"),
        include_str!("../../migrations/0004_pos_sales.sql"),
        include_str!("../../migrations/0005_repairs.sql"),
        include_str!("../../migrations/0006_customer_credit_payments.sql"),
    ] {
        sqlx::raw_sql(migration).execute(db.pool()).await.unwrap();
    }

    sqlx::query(
        "INSERT INTO customers (name, created_at, updated_at) VALUES ('Existing Customer', '2026-07-15T00:00:00Z', '2026-07-15T00:00:00Z')",
    )
    .execute(db.pool())
    .await
    .unwrap();

    sqlx::raw_sql(include_str!("../../migrations/0007_expenses.sql"))
        .execute(db.pool())
        .await
        .unwrap();

    let customer_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM customers")
        .fetch_one(db.pool())
        .await
        .unwrap();
    let category_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM expense_categories")
        .fetch_one(db.pool())
        .await
        .unwrap();
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(db.pool())
        .await
        .unwrap();

    assert_eq!(customer_count, 1);
    assert_eq!(category_count, 7);
    assert_eq!(integrity, "ok");
}
