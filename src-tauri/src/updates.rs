//! Updates of the application, on Windows, macOS and Linux (same system as LumiLooks).
//!
//! The installers come from the GitHub releases. Each one is signed with a key kept out of the
//! repository: an installer that was altered, or announced under another version number, is never run.
use serde::Serialize;
use std::{sync::{atomic::{AtomicBool, Ordering}, Mutex}, time::Duration};
use tauri::{AppHandle, Emitter, Runtime, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// Event sent to the interface while the installer is being downloaded.
pub const PROGRESS: &str = "lumilooks:update-progress";

#[derive(Default)]
pub struct Updates { found: Mutex<Option<Update>>, installer: Mutex<Option<Vec<u8>>>, busy: AtomicBool }

#[derive(Serialize)]
pub struct AvailableUpdate { pub version: String }

/// Clears the flag however the download ends.
struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_> { fn drop(&mut self) { self.0.store(false, Ordering::Release); } }

/// Asks for the latest published version; `None` when this one is up to date.
pub async fn check<R: Runtime>(app: &AppHandle<R>, updates: &Updates) -> Result<Option<AvailableUpdate>, String> {
    let updater = app.updater_builder()
        // No overall limit: it would also cut the download on a slow connection.
        .configure_client(|client| client.connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(30)))
        .build().map_err(|error| message(&error))?;
    let update = updater.check().await.map_err(|error| message(&error))?;
    let available = update.as_ref().map(|update| AvailableUpdate { version: update.version.clone() });
    let mut found = updates.found.lock().map_err(|_| "Mise à jour indisponible.")?;
    if found.as_ref().map(|update| &update.version) != update.as_ref().map(|update| &update.version) {
        *updates.installer.lock().map_err(|_| "Mise à jour indisponible.")? = None;
    }
    *found = update;
    Ok(available)
}

/// Downloads and verifies the version found by the last check. Nothing closes yet:
/// the project stays open, and the interface picks the moment to install.
pub async fn download<R: Runtime>(app: &AppHandle<R>, updates: &Updates) -> Result<(), String> {
    if updates.busy.swap(true, Ordering::AcqRel) { return Err("La mise à jour est déjà en cours.".into()); }
    let _busy = Busy(&updates.busy);
    if updates.installer.lock().map_err(|_| "Mise à jour indisponible.")?.is_some() { return Ok(()); }
    let update = updates.found.lock().map_err(|_| "Mise à jour indisponible.")?.clone().ok_or("Aucune mise à jour à installer.")?;
    let (mut received, mut shown) = (0u64, None);
    let installer = update.download(|chunk, total| {
        received += chunk as u64;
        let percent = percent(received, total);
        if percent != shown { shown = percent; let _ = app.emit(PROGRESS, percent); }
    }, || {}).await.map_err(|error| message(&error))?;
    *updates.installer.lock().map_err(|_| "Mise à jour indisponible.")? = Some(installer);
    Ok(())
}

/// Replaces the application and opens it again. On Windows, the application closes
/// before this returns and its installer does the rest. On macOS, the new version
/// takes the place of this one, which then restarts.
pub fn install<R: Runtime>(app: &AppHandle<R>, updates: &Updates) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if std::env::current_exe().is_ok_and(|path| read_only(&path)) {
        return Err("Placez d’abord LumiLooks dans le dossier Applications, puis rouvrez-la.".into());
    }
    let update = updates.found.lock().map_err(|_| "Mise à jour indisponible.")?.clone().ok_or("Aucune mise à jour à installer.")?;
    let installer = updates.installer.lock().map_err(|_| "Mise à jour indisponible.")?.take().ok_or("La mise à jour n’est pas encore téléchargée.")?;
    update.install(installer).map_err(|error| message(&error))?;
    app.request_restart();
    Ok(())
}

/// Opened from its disk image, or from the copy macOS makes of an application never
/// moved since its download: nothing there can be replaced.
#[cfg(any(target_os = "macos", test))]
fn read_only(executable: &std::path::Path) -> bool {
    let path = executable.to_string_lossy();
    path.starts_with("/Volumes/") || path.contains("/AppTranslocation/")
}

/// Share already received, unknown when the server does not give the size.
fn percent(received: u64, total: Option<u64>) -> Option<u8> {
    total.filter(|total| *total > 0).map(|total| (received.saturating_mul(100) / total).min(100) as u8)
}

fn message(error: &Error) -> String {
    match error {
        Error::Reqwest(_) | Error::Network(_) | Error::ReleaseNotFound => "Les mises à jour sont injoignables. Vérifiez votre connexion et réessayez.",
        Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) | Error::SignedVersionMismatch { .. } | Error::MissingSignedVersion | Error::InvalidUpdaterFormat =>
            "La mise à jour reçue n’est pas authentique. Elle n’a pas été installée.",
        Error::Io(_) | Error::TempDirNotFound | Error::TempDirNotOnSameMountPoint => "La nouvelle version n’a pas pu être copiée. Vérifiez l’espace disque et réessayez.",
        Error::AuthenticationFailed => "Le système n’a pas autorisé le remplacement de l’application.",
        _ => "La mise à jour n’a pas pu être installée. Réessayez plus tard.",
    }.to_owned()
}

#[tauri::command]
pub async fn check_app_update(app: AppHandle, updates: State<'_, Updates>) -> Result<Option<AvailableUpdate>, String> {
    check(&app, updates.inner()).await
}

#[tauri::command]
pub async fn download_app_update(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    download(&app, updates.inner()).await
}

#[tauri::command]
pub async fn install_app_update(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    install(&app, updates.inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_stays_between_zero_and_one_hundred() {
        assert_eq!(percent(0, Some(200)), Some(0));
        assert_eq!(percent(50, Some(200)), Some(25));
        assert_eq!(percent(300, Some(200)), Some(100));
        assert_eq!(percent(u64::MAX, Some(200)), Some(100));
    }

    #[test]
    fn an_unknown_size_gives_no_percentage() {
        assert_eq!(percent(50, None), None);
        assert_eq!(percent(50, Some(0)), None);
    }

    #[test]
    fn an_application_run_from_its_disk_image_is_not_replaced() {
        let read_only = |path| read_only(std::path::Path::new(path));
        assert!(read_only("/Volumes/LumiLooks/LumiLooks.app/Contents/MacOS/lumilooks"));
        assert!(read_only("/private/var/folders/x/T/AppTranslocation/1/d/LumiLooks.app/Contents/MacOS/lumilooks"));
        assert!(!read_only("/Applications/LumiLooks.app/Contents/MacOS/lumilooks"));
    }

    #[test]
    fn a_second_download_waits_for_the_first_to_end() {
        let updates = Updates::default();
        assert!(!updates.busy.swap(true, Ordering::AcqRel));
        { let _busy = Busy(&updates.busy); assert!(updates.busy.swap(true, Ordering::AcqRel)); }
        assert!(!updates.busy.load(Ordering::Acquire));
    }

    #[test]
    fn an_altered_installer_is_not_reported_as_a_connection_problem() {
        let altered = message(&Error::SignedVersionMismatch { signed: "1.7.0".into(), announced: "9.9.9".into() });
        assert!(altered.contains("pas authentique"));
        assert!(message(&Error::Network("503".into())).contains("connexion"));
    }
}
