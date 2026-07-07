pub mod commands;
pub mod db;
pub mod error;
pub mod state;

use tauri::Manager;

use crate::db::Database;

pub fn run() {
    tauri::Builder::default()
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
            commands::store_settings::update_store_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running Mobile Spare Parts POS");
}
