//! FFmpeg sidecar: path resolution, process creation and video probing.
use regex::Regex;
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};

pub fn exe_name() -> &'static str {
    if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" }
}

/// `LUMILOOKS_FFMPEG` overrides every other location (tests, custom builds).
pub fn override_path() -> Option<PathBuf> {
    std::env::var_os("LUMILOOKS_FFMPEG").filter(|p| !p.is_empty()).map(PathBuf::from)
}

/// The bundled FFmpeg (`externalBin`) sits next to the executable.
pub fn bundled_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let candidate = exe.parent()?.join(exe_name());
    candidate.is_file().then_some(candidate)
}

/// Working binary chosen at startup by `ffmpeg_install` (bundled, downloaded or system copy).
static RESOLVED: RwLock<Option<PathBuf>> = RwLock::new(None);
static MISSING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn set_resolved(path: PathBuf) {
    *RESOLVED.write().unwrap_or_else(|e| e.into_inner()) = Some(path);
    MISSING.store(false, std::sync::atomic::Ordering::Relaxed);
}

/// Marks FFmpeg as being installed, so errors tell the user to wait instead of reinstalling.
pub fn set_installing(on: bool) {
    MISSING.store(on, std::sync::atomic::Ordering::Relaxed);
}

pub fn ffmpeg_path() -> PathBuf {
    if let Some(path) = override_path() {
        return path;
    }
    if let Some(path) = RESOLVED.read().unwrap_or_else(|e| e.into_inner()).clone() {
        return path;
    }
    bundled_path().unwrap_or_else(|| PathBuf::from(exe_name()))
}

/// User-facing message when FFmpeg cannot be started.
pub fn unavailable(error: impl std::fmt::Display) -> String {
    if MISSING.load(std::sync::atomic::Ordering::Relaxed) {
        "FFmpeg est en cours d’installation. Patientez quelques instants puis réessayez.".into()
    } else {
        format!("FFmpeg ne démarre pas ({error}). Redémarrez LumiLooks pour relancer son installation automatique.")
    }
}

pub fn command() -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(ffmpeg_path());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command
}

pub struct ProbeOutput {
    pub ok: bool,
    pub log: String,
}

/// Runs FFmpeg with a timeout and returns its stderr.
pub fn run_capture(args: &[String], timeout: Duration) -> Result<ProbeOutput, String> {
    let mut child = command()
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(unavailable)?;
    let mut stderr = child.stderr.take().ok_or("Sortie FFmpeg indisponible.")?;
    let reader = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer);
        let text = String::from_utf8_lossy(&buffer).to_string();
        if text.len() > 200_000 {
            text[text.len() - 200_000..].to_string()
        } else {
            text
        }
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => return Err(e.to_string()),
        }
    };
    let log = reader.join().unwrap_or_default();
    match status {
        Some(status) => Ok(ProbeOutput { ok: status.success(), log }),
        None => Ok(ProbeOutput { ok: false, log: "Délai de détection dépassé.".into() }),
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub width: u32,
    pub height: u32,
    pub duration: f64,
    pub fps: f64,
    /// Average bitrate of the video stream in kbit/s, when it can be known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bitrate: Option<u32>,
    /// YUV matrix of the decoded frames: `bt601`, `bt709` or `bt2020`.
    pub matrix: String,
    /// Full-range or RGB sources are converted to limited BT.709 by FFmpeg before the export.
    #[serde(skip)]
    pub convert_colors: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_stream: Option<u32>,
}

/// Normalizes non-square pixels before measuring, so phone rotation and anamorphic sources
/// use the same display dimensions in the viewer and in the raw-frame export.
pub const DISPLAY_FILTER: &str = "scale=w=trunc(iw*sar+0.5):h=ih,setsar=1";

fn regexes() -> &'static [Regex; 8] {
    static RE: OnceLock<[Regex; 8]> = OnceLock::new();
    RE.get_or_init(|| {
        [
            Regex::new(r"\[Parsed_showinfo_[^\]]+\][^\r\n]*?\bn:\s*0\b[^\r\n]*?\bs:(\d+)x(\d+)").unwrap(),
            Regex::new(r"Duration:\s*(\d+):(\d+):([\d.]+)").unwrap(),
            Regex::new(r"Stream[^\r\n]*Video:[^\r\n]*?([\d.]+) fps").unwrap(),
            Regex::new(r"Stream #0:(\d+)[^\r\n]*?Audio:\s*(\w+)[^\r\n]*").unwrap(),
            Regex::new(r"Stream #0:\d+[^\r\n]*?Video:[^\r\n]*").unwrap(),
            Regex::new(r"\b(\d+) kb/s").unwrap(),
            Regex::new(r"Duration:[^\r\n]*bitrate:\s*(\d+) kb/s").unwrap(),
            Regex::new(r",\s*([a-z][a-z0-9]*)(?:\(([^)]*)\))?,\s*\d+x\d+").unwrap(),
        ]
    })
}

pub fn parse_video_info(log: &str) -> Result<VideoInfo, String> {
    let [size, duration, fps, audio, video_line, kbps, container, pixels] = regexes();
    let caps = size
        .captures(log)
        .ok_or("Impossible de détecter les dimensions de cette vidéo. Réimportez un fichier vidéo valide.")?;
    let width: u32 = caps[1].parse().map_err(|_| "Largeur vidéo invalide.")?;
    let height: u32 = caps[2].parse().map_err(|_| "Hauteur vidéo invalide.")?;
    if width < 2 || height < 2 || width > 8192 || height > 8192 {
        return Err("Dimensions vidéo non prises en charge (maximum 8192 pixels).".into());
    }
    let duration = duration
        .captures(log)
        .map(|c| c[1].parse::<f64>().unwrap_or(0.0) * 3600.0 + c[2].parse::<f64>().unwrap_or(0.0) * 60.0 + c[3].parse::<f64>().unwrap_or(0.0))
        .unwrap_or(0.0);
    let fps = fps.captures(log).and_then(|c| c[1].parse::<f64>().ok()).filter(|v| *v > 0.0).unwrap_or(30.0);
    let streams: Vec<_> = audio.captures_iter(log).collect();
    let chosen = streams.iter().find(|c| c[0].contains("(default)")).or_else(|| streams.first());
    // Cover art is also listed as a video stream.
    let line = video_line.find_iter(log).map(|m| m.as_str()).find(|l| !l.contains("(attached pic)")).unwrap_or_default();
    let number = |text: &str| kbps.captures(text).and_then(|c| c[1].parse::<u32>().ok()).filter(|v| *v > 0);
    // MKV and WebM only give the bitrate of the whole file: the audio tracks are subtracted.
    let audio_kbps: u32 = streams.iter().map(|c| number(&c[0]).unwrap_or(128)).sum();
    let total_kbps = container.captures(log).and_then(|c| c[1].parse::<u32>().ok());
    let bitrate = number(line).or_else(|| total_kbps.map(|t| t.saturating_sub(audio_kbps)).filter(|v| *v > 0));
    let (format, tags) = pixels.captures(line).map(|c| (c[1].to_string(), c.get(2).map(|t| t.as_str().to_string()).unwrap_or_default())).unwrap_or_default();
    let tags: Vec<&str> = tags.split(',').map(str::trim).collect();
    let yuv = format.is_empty() || ["yuv", "nv", "p0"].iter().any(|p| format.starts_with(p));
    let convert_colors = !yuv || format.starts_with("yuvj") || tags.contains(&"pc");
    let space = tags.iter().map(|t| t.split('/').next().unwrap_or("")).find(|t| ["bt709", "bt470bg", "smpte170m", "fcc", "smpte240m", "bt2020nc", "bt2020c"].contains(t));
    let matrix = match space {
        _ if convert_colors => "bt709",
        Some("bt709" | "smpte240m") => "bt709",
        Some("bt2020nc" | "bt2020c") => "bt2020",
        Some(_) => "bt601",
        // Untagged footage: same rule as the web view, so the export matches the preview.
        None if height < 720 => "bt601",
        None => "bt709",
    };
    // Phones drop a few frames: an average of 29.6 on a 30 fps base is a 30 fps clip.
    let base = number_before(line, "tbr");
    let fps = base.filter(|b| *b <= 240.0 && (b - fps).abs() / b < 0.03).unwrap_or(fps);
    Ok(VideoInfo {
        width,
        height,
        duration,
        fps,
        bitrate,
        matrix: matrix.into(),
        convert_colors,
        audio_codec: chosen.map(|c| c[2].to_string()),
        audio_stream: chosen.and_then(|c| c[1].parse().ok()),
    })
}

/// Value written before a unit in the description of a stream, such as `30 tbr`.
fn number_before(line: &str, unit: &str) -> Option<f64> {
    line.split(',').find_map(|part| part.trim().strip_suffix(unit)?.trim().parse::<f64>().ok())
}

pub fn probe_video(file: &Path) -> Result<VideoInfo, String> {
    let args: Vec<String> = [
        "-hide_banner", "-loglevel", "info", "-i", &file.to_string_lossy(), "-map", "0:V:0", "-an", "-sn", "-dn", "-vf",
        &format!("{DISPLAY_FILTER},showinfo"), "-frames:v", "1", "-f", "null", "-",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let out = run_capture(&args, Duration::from_secs(30))?;
    if !out.ok {
        if out.log.contains("Délai") {
            return Err("La détection vidéo a pris trop de temps. Essayez de réimporter le fichier.".into());
        }
        return Err("Cette vidéo ne peut pas être décodée. Vérifiez le fichier d’origine.".into());
    }
    parse_video_info(&out.log)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_probe_log() {
        let log = "Input #0, mov,mp4\n  Duration: 00:01:02.50, start: 0.000000, bitrate: 1000 kb/s\n  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 1920x1080, 29.97 fps, 29.97 tbr\n  Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz, stereo, fltp (default)\n[Parsed_showinfo_1 @ 0x1] n:   0 pts:      0 pts_time:0 s:1080x1920 i:P\n";
        let info = parse_video_info(log).unwrap();
        assert_eq!((info.width, info.height), (1080, 1920));
        assert!((info.duration - 62.5).abs() < 1e-9);
        assert!((info.fps - 29.97).abs() < 1e-9);
        assert_eq!(info.audio_codec.as_deref(), Some("aac"));
        assert_eq!(info.audio_stream, Some(1));
    }
    fn probe(line: &str, container: &str) -> VideoInfo {
        parse_video_info(&format!("  Duration: 00:00:10.00, start: 0.000000, bitrate: {container} kb/s\n  Stream #0:0: Video: {line}\n  Stream #0:1: Audio: aac (LC), 48000 Hz, stereo, fltp, 192 kb/s (default)\n[Parsed_showinfo_1 @ 0x1] n:   0 pts:      0 pts_time:0 s:1920x1080 i:P\n")).unwrap()
    }
    #[test]
    fn reads_the_source_bitrate() {
        assert_eq!(probe("h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 33982 kb/s, 30 fps", "34200").bitrate, Some(33982));
        // No bitrate on the stream (MKV, WebM): the container's, without the audio.
        assert_eq!(probe("vp9 (Profile 0), yuv420p(tv, bt709), 1920x1080, SAR 1:1 DAR 16:9, 30 fps", "5192").bitrate, Some(5000));
    }
    #[test]
    fn uses_the_base_rate_of_nearly_constant_clips() {
        assert_eq!(probe("h264 (High), yuv420p, 1920x1080, 900 kb/s, 29.62 fps, 30 tbr, 15360 tbn (default)", "1").fps, 30.0);
        assert_eq!(probe("h264 (High), yuv420p, 1920x1080, 900 kb/s, 29.97 fps, 29.97 tbr, 30k tbn (default)", "1").fps, 29.97);
        assert_eq!(probe("h264 (High), yuv420p, 1920x1080, 900 kb/s, 18.4 fps, 60 tbr, 90k tbn (default)", "1").fps, 18.4);
    }
    #[test]
    fn reads_the_color_matrix() {
        let of = |line: &str| { let i = probe(line, "1"); (i.matrix, i.convert_colors) };
        assert_eq!(of("h264 (High), yuv420p(tv, bt709, progressive), 1920x1080, 30 fps"), ("bt709".into(), false));
        assert_eq!(of("h264 (High), yuv420p(progressive), 1920x1080, 30 fps"), ("bt709".into(), false));
        assert_eq!(of("h264 (High), yuv420p(tv, smpte170m), 1920x1080, 30 fps"), ("bt601".into(), false));
        assert_eq!(of("hevc (Main 10), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 1920x1080, 30 fps"), ("bt2020".into(), false));
        assert_eq!(of("h264 (High), yuvj420p(pc, bt470bg/bt470bg/smpte170m), 1920x1080, 30 fps"), ("bt709".into(), true));
        assert_eq!(of("ffv1, gbrp(pc, gbr/unknown/unknown), 1920x1080, 30 fps"), ("bt709".into(), true));
    }
    #[test]
    fn rejects_missing_size() {
        assert!(parse_video_info("Duration: 00:00:01.00").is_err());
    }
}
