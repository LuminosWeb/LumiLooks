//! Makes sure a working FFmpeg is available on Windows, macOS and Linux.
//!
//! Resolution order: `LUMILOOKS_FFMPEG` → the sidecar bundled next to the executable → a copy LumiLooks
//! downloaded earlier into its data folder. When none of them starts, the frontend asks for `ffmpeg_install`,
//! which downloads the pinned static build (SHA-512 checked) for this platform. If the download is impossible
//! (offline, proxy…), an FFmpeg already installed on the system is used as a last resort.
use crate::ffmpeg;
use serde::Serialize;
use sha2::{Digest, Sha512};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub const FFMPEG_VERSION: &str = "6.1.1";
const RELEASE: &str = "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/";
const MAX_DOWNLOAD: usize = 120 * 1024 * 1024;

struct Asset {
    name: &'static str,
    sha512: &'static str,
    size: u64,
}

/// Pinned build for the running platform (digests computed from the archives of release b6.1.1, whose GitHub digests matched).
fn asset() -> Option<Asset> {
    let (os, arch) = (std::env::consts::OS, std::env::consts::ARCH);
    Some(match (os, arch) {
        // Windows on Arm runs the x64 build through emulation.
        ("windows", "x86_64" | "aarch64") => Asset { name: "ffmpeg-win32-x64.gz", sha512: "54d7e669b4d1dd44f68cab031892d56a8982ae7252164b1e13e6a9bb0aa37cb1d8b2d4085c19fd777689a500e27a89f5948b0e3b462b45bdbf77d4af5fc5b847", size: 29_581_307 },
        ("macos", "aarch64") => Asset { name: "ffmpeg-darwin-arm64.gz", sha512: "7b733f3e97e4083031a7bde81e62d8020afb54c3c961205f8b0d2e274067db50e3266cf6965d3e0b8ce22113b7e304c7e27d8d39da72f01b8b0423b4ae3e998a", size: 19_246_198 },
        ("macos", "x86_64") => Asset { name: "ffmpeg-darwin-x64.gz", sha512: "b26f064ea24145266226cf0e6cfe427f552d3ebc6261593e2f823196c363ade6ea3e973297b1fbddbe98155b78f88360a5b7d6c16c72be9f66c40da98665c742", size: 25_296_431 },
        ("linux", "x86_64") => Asset { name: "ffmpeg-linux-x64.gz", sha512: "81dbd3342b1232484d62638f3c6069165f36ce488c90871a0c9b286777df0ab74b6850c40777d7c3d929da3dd2288ea01c672f543cfd9f78dc8f4026a9d7ff27", size: 29_354_986 },
        ("linux", "aarch64") => Asset { name: "ffmpeg-linux-arm64.gz", sha512: "b2cefbd76e98a760937bb3a439b354895f1dd6f6951f4e2c11717f52ed662d41ec00fa9119621da6a304ec94d5116de5a278df8a2692a0f76b4317d12bb2feaf", size: 25_568_691 },
        _ => return None,
    })
}

static INSTALL_DIR: OnceLock<PathBuf> = OnceLock::new();
static INSTALL_LOCK: Mutex<()> = Mutex::new(());

/// Called once at startup with the app's local data folder.
pub fn set_data_dir(dir: PathBuf) {
    let _ = INSTALL_DIR.set(dir.join("ffmpeg").join(FFMPEG_VERSION));
}

fn installed_path() -> Option<PathBuf> {
    INSTALL_DIR.get().map(|dir| dir.join(ffmpeg::exe_name()))
}

/// True when the binary starts and answers `-version` within a few seconds.
pub fn works(path: &Path) -> bool {
    if path.components().count() > 1 && !path.is_file() {
        return false;
    }
    #[allow(unused_mut)]
    let mut command = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let Ok(mut child) = command.args(["-hide_banner", "-version"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else {
        return false;
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if started.elapsed() > Duration::from_secs(20) => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(30)),
            Err(_) => return false,
        }
    }
}

/// FFmpeg already installed on the computer. GUI apps on macOS do not inherit the shell PATH, so the usual
/// Homebrew / MacPorts folders are searched too.
fn system_candidates() -> Vec<PathBuf> {
    let name = ffmpeg::exe_name();
    let mut list: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).map(|d| d.join(name)).collect()).unwrap_or_default();
    let extra: &[&str] = if cfg!(target_os = "macos") {
        &["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"]
    } else if cfg!(target_os = "linux") {
        &["/usr/bin", "/usr/local/bin", "/snap/bin"]
    } else {
        &[]
    };
    list.extend(extra.iter().map(|d| Path::new(d).join(name)));
    #[cfg(windows)]
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        // winget installs a shim here even when PATH was not refreshed yet.
        list.push(PathBuf::from(local).join("Microsoft").join("WinGet").join("Links").join(name));
    }
    list.dedup();
    list
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    pub ready: bool,
    /// `override`, `bundled`, `installed`, `system` or `missing`.
    pub source: &'static str,
    pub path: Option<String>,
    /// False on platforms without a downloadable build.
    pub installable: bool,
}

fn status(source: &'static str, path: Option<PathBuf>) -> FfmpegStatus {
    if let Some(p) = &path {
        ffmpeg::set_resolved(p.clone());
    }
    FfmpegStatus { ready: path.is_some(), source, path: path.map(|p| p.to_string_lossy().to_string()), installable: asset().is_some() }
}

/// Bundled or previously downloaded FFmpeg, without touching the network.
fn resolve_local() -> Option<(&'static str, PathBuf)> {
    if let Some(path) = ffmpeg::override_path() {
        return Some(("override", path));
    }
    if let Some(path) = ffmpeg::bundled_path().filter(|p| works(p)) {
        return Some(("bundled", path));
    }
    installed_path().filter(|p| works(p)).map(|p| ("installed", p))
}

fn resolve_system() -> Option<PathBuf> {
    system_candidates().into_iter().find(|p| p.is_file() && works(p))
}

#[tauri::command]
pub async fn ffmpeg_status() -> FfmpegStatus {
    tauri::async_runtime::spawn_blocking(|| match resolve_local() {
        Some((source, path)) => status(source, Some(path)),
        None if asset().is_none() => match resolve_system() {
            Some(path) => status("system", Some(path)),
            None => status("missing", None),
        },
        None => {
            ffmpeg::set_installing(true);
            status("missing", None)
        }
    })
    .await
    .unwrap_or_else(|_| status("missing", None))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    stage: &'static str,
    downloaded: u64,
    total: u64,
}

#[tauri::command]
pub async fn ffmpeg_install(app: AppHandle) -> Result<FfmpegStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((source, path)) = resolve_local() {
            return Ok(status(source, Some(path)));
        }
        ffmpeg::set_installing(true);
        let result = match download_and_install(&app) {
            Ok(path) => Ok(status("installed", Some(path))),
            Err(error) => match resolve_system() {
                Some(path) => Ok(status("system", Some(path))),
                None => Err(error),
            },
        };
        ffmpeg::set_installing(false);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

fn download_and_install(app: &AppHandle) -> Result<PathBuf, String> {
    let target = installed_path().ok_or("Dossier de données de LumiLooks indisponible.")?;
    install_to(&target, |stage, downloaded, total| {
        let _ = app.emit("ffmpeg-install", Progress { stage, downloaded, total });
    })
}

fn install_to(target: &Path, emit: impl Fn(&'static str, u64, u64)) -> Result<PathBuf, String> {
    let asset = asset().ok_or("Aucune version de FFmpeg n’est disponible pour ce système. Installez FFmpeg puis redémarrez LumiLooks.")?;
    let target = target.to_path_buf();
    let dir = target.parent().ok_or("Dossier d’installation invalide.")?.to_path_buf();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Impossible de créer {} : {e}", dir.display()))?;
    emit("download", 0, asset.size);
    let compressed = download(&format!("{RELEASE}{}", asset.name), asset.size, |done, total| emit("download", done, total))?;

    emit("verify", asset.size, asset.size);
    let digest = Sha512::digest(&compressed).iter().map(|b| format!("{b:02x}")).collect::<String>();
    if digest != asset.sha512 {
        return Err("Le fichier FFmpeg téléchargé est corrompu (empreinte SHA-512 incorrecte). Vérifiez votre connexion puis réessayez.".into());
    }

    emit("install", asset.size, asset.size);
    let partial = dir.join(format!("{}.part", ffmpeg::exe_name()));
    {
        let mut decoder = flate2::read::GzDecoder::new(compressed.as_slice());
        let mut file = std::fs::File::create(&partial).map_err(|e| format!("Écriture impossible dans {} : {e}", dir.display()))?;
        std::io::copy(&mut decoder, &mut file).map_err(|e| format!("Décompression de FFmpeg impossible : {e}"))?;
        file.flush().map_err(|e| e.to_string())?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&partial, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    let _ = std::fs::remove_file(&target);
    std::fs::rename(&partial, &target).map_err(|e| format!("Installation de FFmpeg impossible : {e}"))?;
    prepare_for_launch(&target);
    if !works(&target) {
        let _ = std::fs::remove_file(&target);
        return Err("FFmpeg a été téléchargé mais ne démarre pas sur cet ordinateur.".into());
    }
    emit("done", asset.size, asset.size);
    Ok(target)
}

/// macOS refuses unsigned binaries on Apple Silicon and may quarantine downloads: sign ad hoc, clear quarantine.
fn prepare_for_launch(_path: &Path) {
    #[cfg(target_os = "macos")]
    {
        let quiet = |program: &str, args: &[&std::ffi::OsStr]| {
            let _ = Command::new(program).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        };
        let path = _path.as_os_str();
        quiet("/usr/bin/xattr", &["-d".as_ref(), "com.apple.quarantine".as_ref(), path]);
        if !works(_path) {
            quiet("/usr/bin/codesign", &["--force".as_ref(), "--sign".as_ref(), "-".as_ref(), path]);
        }
    }
}

fn download(url: &str, expected: u64, mut progress: impl FnMut(u64, u64)) -> Result<Vec<u8>, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .user_agent(concat!("LumiLooks/", env!("CARGO_PKG_VERSION")))
        .try_proxy_from_env(true)
        .build();
    let mut last_error = String::new();
    for attempt in 1..=3u64 {
        match download_once(&agent, url, expected, &mut progress) {
            Ok(bytes) => return Ok(bytes),
            Err(error) => last_error = error,
        }
        std::thread::sleep(Duration::from_secs(attempt * 2));
    }
    Err(format!("Téléchargement de FFmpeg impossible : {last_error}. Vérifiez votre connexion Internet puis réessayez."))
}

fn download_once(agent: &ureq::Agent, url: &str, expected: u64, progress: &mut impl FnMut(u64, u64)) -> Result<Vec<u8>, String> {
    let response = agent.get(url).call().map_err(|e| e.to_string())?;
    let total = response.header("Content-Length").and_then(|v| v.parse::<u64>().ok()).unwrap_or(expected);
    let mut reader = response.into_reader();
    let mut bytes = Vec::with_capacity(total.min(MAX_DOWNLOAD as u64) as usize);
    let mut chunk = vec![0u8; 256 * 1024];
    let mut reported = Instant::now();
    loop {
        let read = reader.read(&mut chunk).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        bytes.extend_from_slice(&chunk[..read]);
        if bytes.len() > MAX_DOWNLOAD {
            return Err("fichier anormalement volumineux".into());
        }
        if reported.elapsed() > Duration::from_millis(120) {
            progress(bytes.len() as u64, total);
            reported = Instant::now();
        }
    }
    progress(bytes.len() as u64, total);
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_targets_have_a_pinned_build() {
        let desktop = cfg!(any(windows, target_os = "macos", target_os = "linux"));
        let arch = matches!(std::env::consts::ARCH, "x86_64" | "aarch64");
        if desktop && arch {
            let asset = asset().expect("pinned FFmpeg build");
            assert_eq!(asset.sha512.len(), 128);
            assert!(asset.name.starts_with("ffmpeg-") && asset.name.ends_with(".gz"));
        }
    }
    #[test]
    fn missing_binary_does_not_work() {
        assert!(!works(Path::new("/definitely/not/here/ffmpeg")));
    }
    /// Real download (≈ 30 Mo): `cargo test -- --ignored downloads_and_runs`.
    #[test]
    #[ignore]
    fn downloads_and_runs() {
        let dir = std::env::temp_dir().join(format!("lumilooks-ffmpeg-test-{}", std::process::id()));
        let path = install_to(&dir.join(ffmpeg::exe_name()), |stage, done, total| eprintln!("{stage} {done}/{total}")).unwrap();
        assert!(works(&path));
        let _ = std::fs::remove_dir_all(dir);
    }
}
