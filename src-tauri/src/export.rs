//! Video export. FFmpeg decodes NV12 frames (on the GPU when a GPU encoder is used), the webview grades each frame
//! with WebGL (same renderer as the preview) and packs it back to NV12, then FFmpeg encodes it.
//! On Windows the frames sit in memory shared with the webview; elsewhere they travel over a private HTTP server on
//! 127.0.0.1. Both skip the IPC bridge, far too slow for video, which remains as a last resort.
use crate::encoders::{cpu_encoder, decoder_args, encoder_settings, frame_rate, requested_bitrate, validate, EncoderCache, EngineInfo};
use crate::ffmpeg::{command, probe_video};
use crate::files::with_extension;
use crate::shared_memory::SharedMemory;
use crate::media::{extension, listen, read_request, write_head, MediaRegistry, VIDEO_EXT};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};

pub struct VideoFormat {
    pub extension: &'static str,
    pub muxer: &'static str,
    pub audio: &'static [&'static str],
    pub options: &'static [&'static str],
}

pub fn video_format(value: &str) -> Result<VideoFormat, String> {
    Ok(match value {
        "mp4" => VideoFormat { extension: "mp4", muxer: "mp4", audio: &["-c:a", "aac", "-b:a", "192k"], options: &["-movflags", "+faststart"] },
        "webm" => VideoFormat { extension: "webm", muxer: "webm", audio: &["-c:a", "libopus", "-b:a", "160k"], options: &[] },
        "mov" => VideoFormat { extension: "mov", muxer: "mov", audio: &["-c:a", "aac", "-b:a", "192k"], options: &["-movflags", "+faststart"] },
        "avi" => VideoFormat { extension: "avi", muxer: "avi", audio: &["-c:a", "libmp3lame", "-b:a", "192k"], options: &["-bf", "0"] },
        "wmv" => VideoFormat { extension: "wmv", muxer: "asf", audio: &["-c:a", "wmav2", "-b:a", "192k", "-ar", "48000", "-ac", "2"], options: &[] },
        _ => return Err("Format vidéo non pris en charge.".into()),
    })
}

/// Audio handling: copy an untouched, compatible full-length track; otherwise re-encode with tempo/volume filters.
pub fn audio_plan(format: &str, codec: Option<&str>, speed: f64, volume: f64, start: f64, end: f64, duration: f64) -> (bool, Vec<String>) {
    let level = if volume.is_finite() { volume.clamp(0.0, 100.0) } else { 100.0 };
    let rate = if speed.is_finite() && speed > 0.0 { speed.clamp(0.25, 4.0) } else { 1.0 };
    let compatible: &[&str] = match format {
        "mp4" => &["aac", "mp3"],
        "mov" => &["aac", "mp3", "alac", "pcm_s16le", "pcm_s24le"],
        "webm" => &["opus", "vorbis"],
        "avi" => &["mp3", "pcm_s16le"],
        "wmv" => &["wmav1", "wmav2"],
        _ => &[],
    };
    let copy = rate == 1.0 && level == 100.0 && start == 0.0 && duration.is_finite() && (end - duration).abs() < 0.001 && codec.is_some_and(|c| compatible.contains(&c));
    let mut filters = Vec::new();
    if rate != 1.0 {
        let mut remaining = rate;
        while remaining > 2.0 {
            filters.push("atempo=2".to_string());
            remaining /= 2.0;
        }
        while remaining < 0.5 {
            filters.push("atempo=0.5".to_string());
            remaining /= 0.5;
        }
        filters.push(format!("atempo={remaining}"));
    }
    if level != 100.0 {
        filters.push(format!("volume={}", level / 100.0));
    }
    (copy, filters)
}

/// Crop and rotation geometry — mirrors `src/lib/geometry.ts`.
pub fn crop_geometry(mut width: u32, mut height: u32, rotation: u32, aspect: &str) -> (u32, u32, [f64; 2]) {
    if rotation % 2 == 1 {
        std::mem::swap(&mut width, &mut height);
    }
    let source = width as f64 / height as f64;
    let ratio = match aspect {
        "16:9" => 16.0 / 9.0,
        "9:16" => 9.0 / 16.0,
        "1:1" => 1.0,
        "4:5" => 4.0 / 5.0,
        "4:3" => 4.0 / 3.0,
        _ => source,
    };
    let crop = if source > ratio { [ratio / source, 1.0] } else { [1.0, source / ratio] };
    (((width as f64 * crop[0]).floor() as u32).max(2), ((height as f64 * crop[1]).floor() as u32).max(2), crop)
}

pub fn export_geometry(width: u32, height: u32, rotation: u32, aspect: &str, resolution: &str) -> Result<(u32, u32, [f64; 2]), String> {
    let (w, h, crop) = crop_geometry(width, height, rotation, aspect);
    if resolution == "original" {
        return Ok(((w / 2 * 2).max(2), (h / 2 * 2).max(2), crop));
    }
    let p: f64 = match resolution {
        "720" => 720.0,
        "1080" => 1080.0,
        "2160" => 2160.0,
        _ => return Err("Choisissez une résolution 720p, 1080p, 4K ou d’origine.".into()),
    };
    let scale = p / (w.min(h) as f64);
    let even = |v: f64| (((v / 2.0).round() * 2.0) as u32).max(2);
    Ok((even(w as f64 * scale), even(h as f64 * scale), crop))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub id: String,
    pub output: String,
    pub start: f64,
    pub end: f64,
    pub speed: f64,
    pub volume: f64,
    pub audio: bool,
    pub rotation: u32,
    pub aspect: String,
    pub resolution: String,
    pub fps: f64,
    pub quality: String,
    pub format: String,
    pub encoder: String,
    pub bitrate: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportInfo {
    pub width: u32,
    pub height: u32,
    pub source_width: u32,
    pub source_height: u32,
    pub crop: [f64; 2],
    pub total: u64,
    pub fps: f64,
    pub engine: EngineInfo,
    /// YUV matrix of the decoded frames, and the one expected by the encoder.
    pub matrix: String,
    pub output_matrix: String,
    /// Base URL of the frame server.
    pub transport: String,
    pub shared: Option<SharedFrames>,
}

/// Frames in shared memory: `input_slots` decoded frames, followed by `output_slots` rendered ones.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedFrames {
    pub id: String,
    pub input_slots: usize,
    pub output_slots: usize,
    /// Bytes from one slot to the next.
    pub input_stride: usize,
    pub output_stride: usize,
    pub input_bytes: usize,
    pub output_bytes: usize,
}

/// Decoded frames kept ahead of the renderer.
const PREFETCH: usize = 4;
const TICK: Duration = Duration::from_millis(200);

/// Decoded frames, handed out by index because the webview requests several of them at once.
#[derive(Default)]
struct FrameQueue {
    state: Mutex<QueueState>,
    changed: Condvar,
}

#[derive(Default)]
struct QueueState {
    frames: BTreeMap<u64, Vec<u8>>,
    next: u64,
    ended: bool,
}

impl FrameQueue {
    /// Waits for a free slot. Returns false once the export is closed.
    fn push(&self, frame: Vec<u8>, closed: &AtomicBool) -> bool {
        let Ok(mut state) = self.state.lock() else { return false };
        while state.frames.len() >= PREFETCH && !closed.load(Ordering::SeqCst) {
            state = match self.changed.wait_timeout(state, TICK) {
                Ok((state, _)) => state,
                Err(_) => return false,
            };
        }
        if closed.load(Ordering::SeqCst) {
            return false;
        }
        let index = state.next;
        state.frames.insert(index, frame);
        state.next += 1;
        self.changed.notify_all();
        true
    }
    fn end(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.ended = true;
        }
        self.changed.notify_all();
    }
    /// Frame `index`, or `None` after the last one.
    fn take(&self, index: u64, closed: &AtomicBool) -> Option<Vec<u8>> {
        let mut state = self.state.lock().ok()?;
        loop {
            if let Some(frame) = state.frames.remove(&index) {
                self.changed.notify_all();
                return Some(frame);
            }
            if state.ended || index < state.next || closed.load(Ordering::SeqCst) {
                return None;
            }
            state = self.changed.wait_timeout(state, TICK).ok()?.0;
        }
    }
}

/// Encoder input. Rendered frames may arrive out of order: each one waits for its turn.
struct FrameWriter {
    state: Mutex<WriterState>,
    changed: Condvar,
}

struct WriterState {
    stdin: Option<Box<dyn Write + Send>>,
    next: u64,
}

impl FrameWriter {
    fn new(stdin: impl Write + Send + 'static) -> Self {
        Self { state: Mutex::new(WriterState { stdin: Some(Box::new(stdin)), next: 0 }), changed: Condvar::new() }
    }
    fn write(&self, index: u64, frame: &[u8], closed: &AtomicBool) -> Result<u64, String> {
        const ENDED: &str = "L’encodage est terminé.";
        let mut state = self.state.lock().map_err(|e| e.to_string())?;
        while state.stdin.is_some() && index > state.next && !closed.load(Ordering::SeqCst) {
            state = self.changed.wait_timeout(state, TICK).map_err(|e| e.to_string())?.0;
        }
        if index != state.next || closed.load(Ordering::SeqCst) {
            return Err(ENDED.into());
        }
        let written = state.stdin.as_mut().ok_or(ENDED)?.write_all(frame);
        if written.is_err() {
            state.stdin = None;
        } else {
            state.next += 1;
        }
        self.changed.notify_all();
        written.map(|_| index + 1).map_err(|_| "L’encodage s’est arrêté.".to_string())
    }
    fn close(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.stdin = None;
        }
        self.changed.notify_all();
    }
}

/// Removes the padding WebGL adds at the end of each row (rows are read back in groups of four bytes).
fn strip_rows(frame: &mut [u8], stride: usize, width: usize) -> &[u8] {
    if stride == width {
        return frame;
    }
    let rows = frame.len() / stride;
    for y in 1..rows {
        frame.copy_within(y * stride..y * stride + width, y * width);
    }
    &frame[..rows * width]
}

struct Job {
    decoder: Mutex<Child>,
    encoder: Mutex<Child>,
    decoded: Arc<FrameQueue>,
    shared: Option<(SharedMemory, SharedFrames)>,
    rendered: FrameWriter,
    width: usize,
    height: usize,
    frames: AtomicU64,
    errors: Arc<Mutex<String>>,
    reader_failed: Arc<AtomicBool>,
    closed: Arc<AtomicBool>,
    temp: PathBuf,
    output: PathBuf,
}

impl Job {
    fn read(&self, index: u64) -> Vec<u8> {
        self.decoded.take(index, &self.closed).unwrap_or_default()
    }
    /// Copies a decoded frame to a shared slot. Returns an empty buffer when the clip is finished.
    fn read_to_slot(&self, index: u64, slot: usize) -> Result<Vec<u8>, String> {
        let (memory, layout) = self.shared.as_ref().filter(|(_, layout)| slot < layout.input_slots).ok_or("Mémoire partagée indisponible.")?;
        let Some(frame) = self.decoded.take(index, &self.closed) else { return Ok(Vec::new()) };
        // The page only asks for a slot once it has finished with the previous frame it held.
        let target = unsafe { memory.slot(slot * layout.input_stride, layout.input_bytes) }.ok_or("Mémoire partagée indisponible.")?;
        target.copy_from_slice(&frame);
        Ok(vec![1])
    }
    /// Encodes the rendered frame that the page left in a shared slot.
    fn write_from_slot(&self, index: u64, slot: usize) -> Result<u64, String> {
        let (memory, layout) = self.shared.as_ref().filter(|(_, layout)| slot < layout.output_slots).ok_or("Mémoire partagée indisponible.")?;
        // The page leaves the slot alone until this request is answered.
        let frame = unsafe { memory.slot(layout.input_slots * layout.input_stride + slot * layout.output_stride, layout.output_bytes) }.ok_or("Mémoire partagée indisponible.")?;
        self.write(index, frame)
    }
    /// Feeds one NV12 frame, whose rows are padded to a multiple of four bytes, to the encoder.
    fn write(&self, index: u64, frame: &mut [u8]) -> Result<u64, String> {
        let stride = self.width.div_ceil(4) * 4;
        if frame.len() != stride * self.height * 3 / 2 {
            return Err("Dimensions de rendu incohérentes.".into());
        }
        let frame = strip_rows(frame, stride, self.width);
        let written = self.rendered.write(index, frame, &self.closed).map_err(|e| format!("{e} {}", self.errors.lock().map(|log| log.clone()).unwrap_or_default()).trim().to_string())?;
        self.frames.fetch_max(written, Ordering::SeqCst);
        Ok(written)
    }
}

#[derive(Default)]
pub struct ExportState {
    job: Mutex<Option<Arc<Job>>>,
}

fn collect_stderr(child: &mut Child, errors: Arc<Mutex<String>>) {
    if let Some(mut stderr) = child.stderr.take() {
        std::thread::spawn(move || {
            let mut chunk = [0u8; 4096];
            while let Ok(n) = stderr.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if let Ok(mut e) = errors.lock() {
                    e.push_str(&String::from_utf8_lossy(&chunk[..n]));
                    if e.len() > 4000 {
                        let cut = e.len() - 4000;
                        let cut = (cut..e.len()).find(|i| e.is_char_boundary(*i)).unwrap_or(cut);
                        e.drain(..cut);
                    }
                }
            }
        });
    }
}

fn clean(job: &Job) {
    // The processes go first: a frame being written would otherwise keep the encoder input locked.
    job.closed.store(true, Ordering::SeqCst);
    for child in [&job.decoder, &job.encoder] {
        if let Ok(mut child) = child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    job.rendered.close();
    let _ = std::fs::remove_file(&job.temp);
}

fn current(state: &ExportState) -> Result<Arc<Job>, String> {
    state.job.lock().map_err(|e| e.to_string())?.clone().ok_or_else(|| "Aucun export en cours.".to_string())
}

#[tauri::command]
pub async fn detect_encoders(app: AppHandle, opts: DetectOptions) -> Result<crate::encoders::EncoderSupport, String> {
    validate(&opts.format, opts.width, opts.height, opts.fps)?;
    tauri::async_runtime::spawn_blocking(move || {
        let cache = app.state::<EncoderCache>();
        let (gpu, diagnostics) = cache.detect_gpu(&opts.format, opts.width, opts.height, opts.fps);
        let cpu = encoder_settings(cpu_encoder(&opts.format), "high", 4000)?.info;
        let gpu = match gpu {
            Some(name) => Some(encoder_settings(&name, "high", 4000)?.info),
            None => None,
        };
        Ok(crate::encoders::EncoderSupport { cpu, gpu, diagnostics })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Deserialize)]
pub struct DetectOptions {
    pub format: String,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
}

#[tauri::command]
pub async fn export_start(app: AppHandle, opts: ExportOptions) -> Result<ExportInfo, String> {
    {
        let state = app.state::<ExportState>();
        if state.job.lock().map_err(|e| e.to_string())?.is_some() {
            return Err("Un export est déjà en cours.".into());
        }
    }
    tauri::async_runtime::spawn_blocking(move || start_blocking(&app, opts)).await.map_err(|e| e.to_string())?
}

fn start_blocking(app: &AppHandle, opts: ExportOptions) -> Result<ExportInfo, String> {
    let registry = app.state::<MediaRegistry>();
    let input = registry.get(&opts.id).ok_or("Réimportez la vidéo avant de l’exporter.")?;
    if !VIDEO_EXT.contains(&extension(&input).as_str()) {
        return Err("Sélectionnez une vidéo.".into());
    }
    let format = video_format(&opts.format)?;
    let source = probe_video(&input)?;
    let start = if opts.start.is_finite() { opts.start.max(0.0) } else { 0.0 };
    let end = opts.end;
    let speed = if opts.speed.is_finite() { opts.speed.clamp(0.25, 4.0) } else { 1.0 };
    if !end.is_finite() || end <= start || end - start > 86_400.0 {
        return Err("Vérifiez les points d’entrée et de sortie.".into());
    }
    let (rate, fps) = frame_rate(if opts.fps.is_finite() { opts.fps.clamp(1.0, 240.0) } else { 30.0 });
    let rotation = if opts.rotation <= 3 { opts.rotation } else { 0 };
    let aspect = if ["original", "16:9", "9:16", "1:1", "4:5", "4:3"].contains(&opts.aspect.as_str()) { opts.aspect.as_str() } else { "original" };
    let quality = opts.quality.as_str();
    let bitrate = opts.bitrate.clamp(100, 400_000);
    let (width, height, crop) = export_geometry(source.width, source.height, rotation, aspect, &opts.resolution)?;
    validate(&opts.format, width, height, fps)?;

    let requested = PathBuf::from(&opts.output);
    let output = with_extension(&requested, format.extension);
    if registry.contains_path(&output) {
        return Err("Choisissez un autre nom pour conserver vos médias originaux.".into());
    }
    if output != requested && output.exists() {
        return Err("Un fichier porte déjà ce nom avec cette extension. Choisissez un autre nom.".into());
    }
    let dir = output.parent().filter(|p| !p.as_os_str().is_empty()).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    let temp = dir.join(format!(".lumilooks-{}.{}", uuid::Uuid::new_v4(), format.extension));

    let engine = if opts.encoder == "gpu" {
        let (gpu, _) = app.state::<EncoderCache>().detect_gpu(&opts.format, width, height, fps);
        match gpu {
            Some(name) => encoder_settings(&name, quality, requested_bitrate(&name, bitrate, (end - start) / speed))?,
            None => {
                let mut e = encoder_settings(cpu_encoder(&opts.format), quality, bitrate)?;
                e.info.label = format!("{} (GPU indisponible)", e.info.label);
                e
            }
        }
    } else {
        encoder_settings(cpu_encoder(&opts.format), quality, bitrate)?
    };

    let duration_out = (end - start) / speed;
    let total = (duration_out * fps).ceil().max(1.0) as u64;
    // 4:2:0 frames need even dimensions.
    let (sw, sh) = (source.width.next_multiple_of(2), source.height.next_multiple_of(2));
    let input_str = input.to_string_lossy().to_string();
    let colors = if source.convert_colors { ":out_color_matrix=bt709:out_range=tv" } else { "" };
    // WMV carries no color tag: players assume BT.601 below 720 lines.
    let output_matrix = if opts.format == "wmv" && height < 720 { "bt601" } else { "bt709" };
    let mut decode_args: Vec<String> = vec!["-v".into(), "error".into()];
    decode_args.extend(decoder_args(&engine.info.name).iter().map(|s| s.to_string()));
    decode_args.extend([
        "-ss".into(), start.to_string(), "-i".into(), input_str.clone(), "-map".into(), "0:V:0".into(),
        "-t".into(), duration_out.to_string(), "-an".into(), "-vf".into(),
        format!("setpts=PTS/{speed},fps={rate},scale={sw}:{sh}{colors},setsar=1,format=nv12"),
        "-f".into(), "rawvideo".into(), "-pix_fmt".into(), "nv12".into(), "pipe:1".into(),
    ]);
    let mut encode_args: Vec<String> = vec![
        "-v".into(), "error".into(), "-y".into(), "-f".into(), "rawvideo".into(), "-pix_fmt".into(), "nv12".into(),
        "-s".into(), format!("{width}x{height}"), "-r".into(), rate.clone(), "-i".into(), "pipe:0".into(),
    ];
    let keep_audio = opts.audio && source.audio_stream.is_some();
    if keep_audio {
        encode_args.extend(["-ss".into(), start.to_string(), "-t".into(), (end - start).to_string(), "-i".into(), input_str.clone()]);
    }
    encode_args.extend(["-map".into(), "0:v:0".into()]);
    if keep_audio {
        encode_args.extend(["-map".into(), format!("1:{}?", source.audio_stream.unwrap_or(0))]);
        let (copy, filters) = audio_plan(&opts.format, source.audio_codec.as_deref(), speed, opts.volume, start, end, source.duration);
        if copy {
            encode_args.extend(["-c:a".into(), "copy".into()]);
        } else {
            if !filters.is_empty() {
                encode_args.extend(["-af".into(), filters.join(",")]);
            }
            encode_args.extend(format.audio.iter().map(|s| s.to_string()));
        }
    }
    encode_args.extend(engine.args.iter().cloned());
    if output_matrix == "bt709" {
        encode_args.extend(["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"].map(String::from));
    }
    encode_args.extend(format.options.iter().map(|s| s.to_string()));
    encode_args.extend(["-t".into(), duration_out.to_string(), "-metadata:s:v:0".into(), "rotate=0".into(), "-f".into(), format.muxer.into(), temp.to_string_lossy().to_string()]);

    let mut decoder = command().args(&decode_args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(crate::ffmpeg::unavailable)?;
    let mut encoder = match command().args(&encode_args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn() {
        Ok(child) => child,
        Err(e) => {
            let _ = decoder.kill();
            return Err(format!("Encodage impossible : {e}"));
        }
    };
    let errors = Arc::new(Mutex::new(String::new()));
    collect_stderr(&mut decoder, errors.clone());
    collect_stderr(&mut encoder, errors.clone());
    let frame_bytes = sw as usize * sh as usize * 3 / 2;
    let decoded = Arc::new(FrameQueue::default());
    let reader_failed = Arc::new(AtomicBool::new(false));
    let closed = Arc::new(AtomicBool::new(false));
    let mut stdout = decoder.stdout.take().ok_or("Sortie du décodeur indisponible.")?;
    let stdin: ChildStdin = encoder.stdin.take().ok_or("Entrée de l’encodeur indisponible.")?;
    {
        let (decoded, failed, closed) = (decoded.clone(), reader_failed.clone(), closed.clone());
        std::thread::spawn(move || {
            loop {
                let mut frame = Vec::with_capacity(frame_bytes);
                match (&mut stdout).take(frame_bytes as u64).read_to_end(&mut frame) {
                    Ok(0) => break,
                    Ok(n) if n == frame_bytes => {
                        if !decoded.push(frame, &closed) {
                            break;
                        }
                    }
                    _ => {
                        failed.store(true, Ordering::SeqCst);
                        break;
                    }
                }
            }
            decoded.end();
        });
    }
    let shared = share_frames(app, frame_bytes, width.div_ceil(4) as usize * 4 * height as usize * 3 / 2);
    let layout = shared.as_ref().map(|(_, layout)| layout.clone());
    let job = Arc::new(Job {
        decoder: Mutex::new(decoder),
        encoder: Mutex::new(encoder),
        decoded,
        shared,
        rendered: FrameWriter::new(stdin),
        width: width as usize,
        height: height as usize,
        frames: AtomicU64::new(0),
        errors,
        reader_failed,
        closed,
        temp,
        output,
    });
    *app.state::<ExportState>().job.lock().map_err(|e| e.to_string())? = Some(job);
    let server = app.state::<ExportServer>();
    Ok(ExportInfo {
        width,
        height,
        source_width: sw,
        source_height: sh,
        crop,
        total,
        fps,
        engine: engine.info,
        matrix: source.matrix,
        output_matrix: output_matrix.into(),
        transport: format!("http://127.0.0.1:{}/{}/", server.port, server.token),
        shared: layout,
    })
}

/// Memory for the frames in flight, when the webview can share it.
fn share_frames(app: &AppHandle, input_bytes: usize, output_bytes: usize) -> Option<(SharedMemory, SharedFrames)> {
    // Rendered frames spend a while on their way back from the graphics card: more of them must be in flight.
    let (input_slots, output_slots) = (4, if output_bytes > 20_000_000 { 4 } else { 8 });
    let layout = SharedFrames { id: uuid::Uuid::new_v4().to_string(), input_slots, output_slots, input_stride: input_bytes.next_multiple_of(4096), output_stride: output_bytes.next_multiple_of(4096), input_bytes, output_bytes };
    let memory = SharedMemory::open(app, input_slots * layout.input_stride + output_slots * layout.output_stride, serde_json::json!({ "id": layout.id }).to_string())?;
    Some((memory, layout))
}

/// Private server that carries the frames of the running export. It has its own port, because the webview only opens
/// six connections per host and the media server already uses some of them.
pub struct ExportServer {
    port: u16,
    token: String,
}

pub fn start_server(app: AppHandle) -> std::io::Result<ExportServer> {
    let (port, token) = listen(app, serve)?;
    Ok(ExportServer { port, token })
}

fn serve(stream: std::net::TcpStream, app: &AppHandle, token: &str) -> std::io::Result<()> {
    const MAX_BODY: usize = 8192 * 8192 * 3 / 2;
    stream.set_read_timeout(Some(Duration::from_secs(120)))?;
    let _ = stream.set_nodelay(true);
    let mut reader = std::io::BufReader::with_capacity(64 * 1024, stream.try_clone()?);
    let mut out = stream;
    let mut body = Vec::new();
    while let Some(request) = read_request(&mut reader)? {
        if request.length > MAX_BODY {
            return write_head(&mut out, "413 Payload Too Large", &[("Content-Length", "0".into())], true);
        }
        body.clear();
        body.reserve(request.length);
        if (&mut reader).take(request.length as u64).read_to_end(&mut body)? != request.length {
            return Ok(());
        }
        let (path, query) = request.path.split_once('?').unwrap_or((request.path.as_str(), ""));
        let action = path.strip_prefix('/').and_then(|p| p.strip_prefix(token)).and_then(|p| p.strip_prefix('/')).unwrap_or("");
        let number = |name: &str| query.split('&').find_map(|part| part.strip_prefix(name)?.strip_prefix('=')?.parse::<u64>().ok());
        // `i`: frame index. `s`: slot of the shared memory that holds it, instead of the body of the request.
        let answer: Result<Vec<u8>, String> = match (request.method.as_str(), action, number("i"), number("s")) {
            ("OPTIONS", ..) | ("GET", "ping", ..) => Ok(Vec::new()),
            ("GET", "frame", Some(index), None) => current(&app.state::<ExportState>()).map(|job| job.read(index)),
            ("GET", "frame", Some(index), Some(slot)) => current(&app.state::<ExportState>()).and_then(|job| job.read_to_slot(index, slot as usize)),
            ("POST", "frame", Some(index), None) => current(&app.state::<ExportState>()).and_then(|job| job.write(index, &mut body)).map(|_| Vec::new()),
            ("POST", "frame", Some(index), Some(slot)) => current(&app.state::<ExportState>()).and_then(|job| job.write_from_slot(index, slot as usize)).map(|_| Vec::new()),
            _ => {
                write_head(&mut out, "404 Not Found", &[("Content-Length", "0".into())], request.close)?;
                continue;
            }
        };
        let (status, kind, content) = match answer {
            Ok(content) => ("200 OK", "application/octet-stream", content),
            Err(message) => ("409 Conflict", "text/plain; charset=utf-8", message.into_bytes()),
        };
        write_head(&mut out, status, &[("Content-Type", kind.into()), ("Content-Length", content.len().to_string())], request.close)?;
        out.write_all(&content)?;
        if request.close {
            break;
        }
    }
    Ok(())
}

/// IPC fallback: decoded NV12 frame `index`, or an empty buffer when the clip is finished.
#[tauri::command]
pub async fn export_read_frame(state: State<'_, ExportState>, index: u64) -> Result<Response, String> {
    let job = current(&state)?;
    let frame = tauri::async_runtime::spawn_blocking(move || job.read(index)).await.map_err(|e| e.to_string())?;
    Ok(Response::new(frame))
}

/// IPC fallback: receives one graded NV12 frame (raw request body, index in the `x-index` header).
#[tauri::command]
pub async fn export_write_frame(state: State<'_, ExportState>, request: Request<'_>) -> Result<u64, String> {
    let job = current(&state)?;
    let index = request.headers().get("x-index").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok()).ok_or("Image de rendu invalide.")?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Image de rendu invalide.".into()) };
    let mut bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || job.write(index, &mut bytes)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn export_finish(state: State<'_, ExportState>) -> Result<String, String> {
    let job = current(&state)?;
    let result = {
        let job = job.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
            job.rendered.close();
            let decoded = job.decoder.lock().map_err(|e| e.to_string())?.wait().map_err(|e| e.to_string())?;
            let encoded = job.encoder.lock().map_err(|e| e.to_string())?.wait().map_err(|e| e.to_string())?;
            let log = job.errors.lock().map(|e| e.clone()).unwrap_or_default();
            if !decoded.success() || !encoded.success() || job.frames.load(Ordering::SeqCst) == 0 || job.reader_failed.load(Ordering::SeqCst) {
                return Err(format!("L’export a échoué. {log}").trim().to_string());
            }
            if job.output.exists() {
                std::fs::remove_file(&job.output).map_err(|e| format!("Impossible de remplacer le fichier existant : {e}"))?;
            }
            std::fs::rename(&job.temp, &job.output).or_else(|_| std::fs::copy(&job.temp, &job.output).map(|_| ()).and_then(|_| std::fs::remove_file(&job.temp))).map_err(|e| format!("Impossible d’écrire la vidéo : {e}"))?;
            Ok(job.output.to_string_lossy().to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    };
    if result.is_err() {
        clean(&job);
    }
    *state.job.lock().map_err(|e| e.to_string())? = None;
    result
}

#[tauri::command]
pub async fn export_cancel(state: State<'_, ExportState>) -> Result<(), String> {
    let job = state.job.lock().map_err(|e| e.to_string())?.take();
    if let Some(job) = job {
        tauri::async_runtime::spawn_blocking(move || clean(&job)).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn geometry_matches_frontend() {
        assert_eq!(export_geometry(1920, 1080, 0, "original", "1080").unwrap().0, 1920);
        let (w, h, _) = export_geometry(1080, 1920, 0, "original", "1080").unwrap();
        assert_eq!((w, h), (1080, 1920));
        let (w, h, crop) = export_geometry(1920, 1080, 0, "1:1", "720").unwrap();
        assert_eq!((w, h), (720, 720));
        assert!((crop[0] - 0.5625).abs() < 1e-9);
        let (w, h, _) = export_geometry(1921, 1081, 1, "original", "original").unwrap();
        assert_eq!((w, h), (1080, 1920));
    }
    #[test]
    fn frames_are_read_by_index_until_the_end() {
        let (queue, closed) = (Arc::new(FrameQueue::default()), Arc::new(AtomicBool::new(false)));
        let producer = {
            let (queue, closed) = (queue.clone(), closed.clone());
            std::thread::spawn(move || {
                for i in 0..10u8 {
                    assert!(queue.push(vec![i], &closed));
                }
                queue.end();
            })
        };
        // Two readers overlap, like the parallel requests of the webview.
        let odd = {
            let (queue, closed) = (queue.clone(), closed.clone());
            std::thread::spawn(move || (0..5).map(|i| queue.take(i * 2 + 1, &closed).unwrap()[0]).collect::<Vec<_>>())
        };
        let even: Vec<u8> = (0..5).map(|i| queue.take(i * 2, &closed).unwrap()[0]).collect();
        producer.join().unwrap();
        assert_eq!((even, odd.join().unwrap()), (vec![0, 2, 4, 6, 8], vec![1, 3, 5, 7, 9]));
        assert_eq!(queue.take(10, &closed), None);
    }
    #[test]
    fn a_closed_export_releases_the_decoder() {
        let (queue, closed) = (Arc::new(FrameQueue::default()), Arc::new(AtomicBool::new(false)));
        let producer = {
            let (queue, closed) = (queue.clone(), closed.clone());
            std::thread::spawn(move || (0..100).take_while(|_| queue.push(vec![0], &closed)).count())
        };
        std::thread::sleep(Duration::from_millis(30));
        closed.store(true, Ordering::SeqCst);
        assert_eq!(producer.join().unwrap(), PREFETCH);
    }
    #[test]
    fn rendered_frames_are_written_in_order() {
        #[derive(Clone, Default)]
        struct Sink(Arc<Mutex<Vec<u8>>>);
        impl Write for Sink {
            fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(data);
                Ok(data.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let (sink, closed) = (Sink::default(), Arc::new(AtomicBool::new(false)));
        let writer = Arc::new(FrameWriter::new(sink.clone()));
        let threads: Vec<_> = [2u8, 0, 1].into_iter().map(|i| {
            let (writer, closed) = (writer.clone(), closed.clone());
            std::thread::spawn(move || writer.write(i as u64, &[i, i], &closed).unwrap())
        }).collect();
        for thread in threads {
            thread.join().unwrap();
        }
        assert_eq!(*sink.0.lock().unwrap(), vec![0, 0, 1, 1, 2, 2]);
        assert!(writer.write(1, &[9], &closed).is_err());
        writer.close();
        assert!(writer.write(3, &[9], &closed).is_err());
    }
    #[test]
    fn row_padding_is_removed() {
        let mut frame = vec![1, 2, 0, 0, 3, 4, 0, 0, 5, 6, 0, 0];
        assert_eq!(strip_rows(&mut frame, 4, 2), [1, 2, 3, 4, 5, 6]);
        let mut frame = vec![1, 2, 3, 4];
        assert_eq!(strip_rows(&mut frame, 4, 4), [1, 2, 3, 4]);
    }
    #[test]
    fn audio() {
        let (copy, filters) = audio_plan("mp4", Some("aac"), 1.0, 100.0, 0.0, 10.0, 10.0);
        assert!(copy && filters.is_empty());
        let (copy, filters) = audio_plan("mp4", Some("aac"), 4.0, 50.0, 0.0, 10.0, 10.0);
        assert!(!copy);
        assert_eq!(filters, vec!["atempo=2", "atempo=2", "volume=0.5"]);
        let (_, filters) = audio_plan("webm", Some("aac"), 0.25, 100.0, 0.0, 10.0, 10.0);
        assert_eq!(filters, vec!["atempo=0.5", "atempo=0.5"]);
    }
}
