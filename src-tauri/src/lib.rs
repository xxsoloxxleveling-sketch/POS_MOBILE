pub mod commands;
pub mod db;
pub mod error;
pub mod exports;
pub mod state;

use tauri::Manager;

use crate::db::Database;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state::AppState::default())
        .setup(|app| {
            // Rust owns database startup: resolve the app-data path, open the
            // pool with foreign keys + busy timeout, and apply migrations
            // before any command can run. Managed as its own typed state so
            // get_application_info and the rest of AppState are unaffected.
            let handle = app.handle().clone();
            let database = tauri::async_runtime::block_on(async {
                let database = Database::connect(&handle).await?;
                database.migrate().await?;
                database.generate_due_recurring_expenses().await?;
                Ok::<Database, crate::error::AppError>(database)
            })?;
            app.manage(database);
            crate::db::dev_log(format_args!("database initialized and state registered"));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::application::get_application_info,
            commands::database::initialize_database,
            commands::database::get_database_health,
            commands::database::get_schema_version,
            commands::store_settings::get_store_settings,
            commands::store_settings::update_store_settings,
            commands::reference_data::list_brands,
            commands::reference_data::get_brand,
            commands::reference_data::create_brand,
            commands::reference_data::update_brand,
            commands::reference_data::deactivate_brand,
            commands::reference_data::reactivate_brand,
            commands::reference_data::list_categories,
            commands::reference_data::get_category,
            commands::reference_data::create_category,
            commands::reference_data::update_category,
            commands::reference_data::deactivate_category,
            commands::reference_data::reactivate_category,
            commands::reference_data::list_part_types,
            commands::reference_data::get_part_type,
            commands::reference_data::create_part_type,
            commands::reference_data::update_part_type,
            commands::reference_data::deactivate_part_type,
            commands::reference_data::reactivate_part_type,
            commands::reference_data::list_device_models,
            commands::reference_data::get_device_model,
            commands::reference_data::create_device_model,
            commands::reference_data::update_device_model,
            commands::reference_data::deactivate_device_model,
            commands::reference_data::reactivate_device_model,
            commands::reference_data::list_suppliers,
            commands::reference_data::get_supplier,
            commands::reference_data::create_supplier,
            commands::reference_data::update_supplier,
            commands::reference_data::deactivate_supplier,
            commands::reference_data::reactivate_supplier,
            commands::inventory::list_items,
            commands::inventory::get_item,
            commands::inventory::create_item,
            commands::inventory::update_item,
            commands::inventory::archive_item,
            commands::inventory::reactivate_item,
            commands::inventory::adjust_item_stock,
            commands::inventory::list_item_stock_movements,
            commands::inventory::get_inventory_summary,
            commands::purchasing::list_purchases,
            commands::purchasing::get_purchase,
            commands::purchasing::create_purchase,
            commands::purchasing::update_purchase,
            commands::purchasing::cancel_purchase,
            commands::purchasing::receive_purchase,
            commands::sales::search_pos_items,
            commands::sales::lookup_barcode,
            commands::sales::search_sale_customers,
            commands::sales::create_customer,
            commands::sales::list_held_sales,
            commands::sales::create_held_sale,
            commands::sales::update_held_sale,
            commands::sales::cancel_held_sale,
            commands::sales::quote_sale,
            commands::sales::checkout_sale,
            commands::sales::list_sales,
            commands::sales::get_sale,
            commands::sales::get_sale_receipt,
            commands::sales::record_sale_return,
            commands::repairs::list_repairs,
            commands::repairs::get_repair,
            commands::repairs::create_repair,
            commands::repairs::update_repair_intake,
            commands::repairs::update_repair_diagnosis,
            commands::repairs::quote_repair_estimate,
            commands::repairs::approve_repair_estimate,
            commands::repairs::reject_repair_estimate,
            commands::repairs::change_repair_progress_status,
            commands::repairs::upsert_repair_labor_line,
            commands::repairs::remove_repair_labor_line,
            commands::repairs::upsert_repair_part,
            commands::repairs::remove_unconsumed_repair_part,
            commands::repairs::consume_repair_part,
            commands::repairs::restore_repair_part,
            commands::repairs::record_repair_advance_payment,
            commands::repairs::refund_repair_advance,
            commands::repairs::deliver_repair,
            commands::repairs::quote_repair_settlement,
            commands::repairs::cancel_repair,
            commands::repairs::mark_repair_unrepairable,
            commands::repairs::get_repair_job_sheet,
            commands::repairs::get_repair_estimate,
            commands::repairs::get_repair_receipt,
            commands::customer_credit::record_customer_credit_payment,
            commands::customer_credit::get_customer_credit_statement,
            commands::customer_credit::get_customer_credit_summary,
            commands::customer_credit::get_customer_credit_payment_receipt,
            commands::customer_credit::get_outstanding_credit_report,
            commands::customer_credit::get_credit_aging_report,
            commands::customer_credit::get_customer_credit_summary_report,
            commands::reports::get_profit_loss_report,
            commands::reports::get_dashboard_summary,
            commands::reports::get_payment_reconciliation_report,
            commands::reports::get_inventory_valuation_report,
            commands::reports::get_inventory_movement_reconciliation_report,
            commands::reports::get_slow_moving_inventory_report,
            commands::reports::get_inventory_turnover_report,
            commands::reports::export_report,
            commands::expenses::get_expense_categories,
            commands::expenses::list_expenses,
            commands::expenses::record_expense,
            commands::expenses::list_recurring_rules,
            commands::expenses::create_recurring_rule,
            commands::expenses::update_recurring_rule,
            commands::expenses::generate_due_recurring_expenses
        ])
        .run(tauri::generate_context!())
        .expect("error while running Mobile Spare Parts POS");
}
