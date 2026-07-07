pub mod commands;
pub mod error;
pub mod state;

pub fn run() {
    tauri::Builder::default()
        .manage(state::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::application::get_application_info
        ])
        .run(tauri::generate_context!())
        .expect("error while running Mobile Spare Parts POS");
}
