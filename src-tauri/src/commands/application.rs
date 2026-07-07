use serde::Serialize;

use crate::error::AppResult;

const APPLICATION_NAME: &str = "Mobile Spare Parts POS";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationInfo {
    pub application_name: &'static str,
    pub application_version: &'static str,
    pub operating_system: &'static str,
    pub mode: &'static str,
    pub running_inside_tauri: bool,
}

#[tauri::command]
pub fn get_application_info() -> AppResult<ApplicationInfo> {
    Ok(ApplicationInfo {
        application_name: APPLICATION_NAME,
        application_version: env!("CARGO_PKG_VERSION"),
        operating_system: std::env::consts::OS,
        mode: if cfg!(debug_assertions) {
            "development"
        } else {
            "production"
        },
        running_inside_tauri: true,
    })
}

#[cfg(test)]
mod tests {
    use super::get_application_info;

    #[test]
    fn application_info_contains_safe_metadata() {
        let info = get_application_info().expect("application info should be available");

        assert_eq!(info.application_name, "Mobile Spare Parts POS");
        assert_eq!(info.application_version, env!("CARGO_PKG_VERSION"));
        assert!(!info.operating_system.is_empty());
        assert!(matches!(info.mode, "development" | "production"));
        assert!(info.running_inside_tauri);
    }
}
