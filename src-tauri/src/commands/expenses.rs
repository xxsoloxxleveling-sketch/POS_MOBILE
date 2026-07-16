use tauri::State;

use crate::db::expenses::{
    CreateExpenseRequest, CreateRecurringExpenseRuleRequest, Expense, ExpenseCategory,
    RecurringExpenseRule, UpdateRecurringExpenseRuleRequest,
};
use crate::db::Database;
use crate::error::AppResult;

#[tauri::command]
pub async fn get_expense_categories(db: State<'_, Database>) -> AppResult<Vec<ExpenseCategory>> {
    db.get_expense_categories().await
}

#[tauri::command]
pub async fn list_expenses(
    db: State<'_, Database>,
    params: crate::db::expenses::ExpenseListParams,
) -> AppResult<crate::db::expenses::ExpensePage> {
    db.list_expenses(params).await
}

#[tauri::command]
pub async fn record_expense(
    db: State<'_, Database>,
    req: CreateExpenseRequest,
) -> AppResult<Expense> {
    db.record_expense(req).await
}

#[tauri::command]
pub async fn list_recurring_rules(db: State<'_, Database>) -> AppResult<Vec<RecurringExpenseRule>> {
    db.list_recurring_rules().await
}

#[tauri::command]
pub async fn create_recurring_rule(
    db: State<'_, Database>,
    req: CreateRecurringExpenseRuleRequest,
) -> AppResult<RecurringExpenseRule> {
    db.create_recurring_rule(req).await
}

#[tauri::command]
pub async fn update_recurring_rule(
    db: State<'_, Database>,
    id: i64,
    req: UpdateRecurringExpenseRuleRequest,
) -> AppResult<RecurringExpenseRule> {
    db.update_recurring_rule(id, req).await
}

#[tauri::command]
pub async fn generate_due_recurring_expenses(db: State<'_, Database>) -> AppResult<i64> {
    db.generate_due_recurring_expenses().await
}
