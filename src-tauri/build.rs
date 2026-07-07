fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_application_info",
            "initialize_database",
            "get_database_health",
            "get_schema_version",
            "get_store_settings",
            "update_store_settings",
        ]),
    ))
    .expect("failed to build Tauri application manifest");
}
