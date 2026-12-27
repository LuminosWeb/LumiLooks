/* Bridge to the Tauri backend, with a browser fallback used for development and UI tests. */
import { invoke } from '@tauri-apps/api/core';
import type { Matrix } from './renderer';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const APP_VERSION = __APP_VERSION__;
export const WEBSITE_URL = 'https://luminosweb.com/?utm_source=lumilooks&utm_medium=desktop_app&utm_campaign=lumilooks';
export const DOWNLOAD_URL = 'https://lumilooks.luminosweb.com';

export const imageExtensions = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'avif', 'gif'];
export const videoExtensions = ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi'];

/** `bitrate`: video stream only, in kbit/s. */
export interface VideoInfo { width: number; height: number; duration: number; fps: number; bitrate?: number; audioCodec?: string; audioStream?: number }
export interface ImportedMedia { id: string; name: string; url: string; path?: string; type: 'image' | 'video'; size?: number; video?: VideoInfo }
export interface ImportResult { files: ImportedMedia[]; errors: string[] }
export interface EngineInfo { name: string; label: string; hardware: boolean }
export interface EncoderSupport { cpu: EngineInfo; gpu: EngineInfo | null; diagnostics?: string[] }

/* Imported files are streamed by the backend's private 127.0.0.1 server (range requests, CORS). */
let mediaBase: string | null = null;
export async function initMediaServer() {
  if (isTauri && !mediaBase) mediaBase = (await invoke<{ base: string }>('media_server')).base;
  return mediaBase;
}
export const mediaUrl = (id: string) => (mediaBase || '') + encodeURIComponent(id);

export async function importPaths(paths: string[]): Promise<ImportResult> {
  await initMediaServer();
  const result = await invoke<{ files: Omit<ImportedMedia, 'url'>[]; errors: string[] }>('import_paths', { paths });
  return { files: result.files.map((file) => ({ ...file, url: mediaUrl(file.id) })), errors: result.errors };
}

export async function pickMediaPaths(): Promise<string[]> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const result = await open({ title: 'Importer des images ou des vidéos', multiple: true, directory: false, filters: [{ name: 'Images et vidéos', extensions: [...imageExtensions, ...videoExtensions] }] });
  return result ? (Array.isArray(result) ? result : [result]) : [];
}

/* Automated tests set these to bypass native dialogs; they are consumed once. */
function forcedPath(key: '__lumilooksNextSavePath' | '__lumilooksNextOpenPath' | '__lumilooksNextFolder') {
  const w = window as unknown as Record<string, unknown>, value = w[key];
  if (typeof value !== 'string') return null;
  delete w[key];
  return value;
}

export async function pickOpenPath(title: string, filters: { name: string; extensions: string[] }[]) {
  const forced = forcedPath('__lumilooksNextOpenPath');
  if (forced) return forced;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const result = await open({ title, multiple: false, directory: false, filters });
  return typeof result === 'string' ? result : null;
}

export async function pickFolder(title: string) {
  const forced = forcedPath('__lumilooksNextFolder');
  if (forced) return forced;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const result = await open({ title, multiple: false, directory: true });
  return typeof result === 'string' ? result : null;
}
/** Free path « stem.ext » (or « stem (2).ext »…) inside a folder. */
export const uniquePath = (dir: string, stem: string, ext: string) => invoke<string>('unique_path', { dir, stem, ext });

export async function pickSavePath(title: string, defaultPath: string, filters: { name: string; extensions: string[] }[]) {
  const forced = forcedPath('__lumilooksNextSavePath');
  if (forced) return forced;
  const { save } = await import('@tauri-apps/plugin-dialog');
  return (await save({ title, defaultPath, filters })) || null;
}

export async function askConfirm(message: string, title: string, okLabel: string, cancelLabel: string) {
  if (!isTauri) return window.confirm(message);
  // Automated checks answer the native dialog in advance.
  const answers = (window as unknown as { __lumilooksAnswers?: boolean[] }).__lumilooksAnswers;
  if (answers?.length) return answers.shift()!;
  const { ask } = await import('@tauri-apps/plugin-dialog');
  return ask(message, { title, kind: 'warning', okLabel, cancelLabel });
}

/* Updates: the version found, the download progress and the installation. */
export const checkUpdate = () => invoke<{ version: string } | null>('check_app_update');
export const downloadUpdate = () => invoke<void>('download_app_update');
export const installUpdate = () => invoke<void>('install_app_update');
export async function onUpdateProgress(callback: (percent: number | null) => void) {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<number | null>('lumilooks:update-progress', (event) => callback(event.payload));
}

export const readText = (path: string) => invoke<string>('read_text', { path });
export const writeText = (path: string, text: string) => invoke<void>('write_text', { path, text });

const encodePath = (path: string) => encodeURIComponent(path);
/** Writes an encoded image (PNG/JPEG/WebP), or an RGBA buffer that the backend turns into a PDF. */
export function saveImage(path: string, format: string, bytes: Uint8Array, width = 0, height = 0) {
  return invoke<string>('save_image', bytes, { headers: { 'x-path': encodePath(path), 'x-format': format, 'x-width': String(width), 'x-height': String(height) } });
}

export const saveProject = (path: string, project: unknown) => invoke<void>('save_project', { path, project });
export const openProject = async (path: string) => { await initMediaServer(); return openProjectRaw(path); };
const openProjectRaw = (path: string) => invoke<{ name: string; active: number; files: (Omit<ImportedMedia, 'url'> & Record<string, unknown>)[]; errors: string[] }>('open_project', { path });

/* FFmpeg is bundled; when it is missing or does not start, the backend downloads a verified copy once. */
export interface FfmpegStatus { ready: boolean; source: 'override' | 'bundled' | 'installed' | 'system' | 'missing'; path?: string; installable: boolean }
export interface FfmpegProgress { stage: 'download' | 'verify' | 'install' | 'done'; downloaded: number; total: number }
export const ffmpegStatus = () => invoke<FfmpegStatus>('ffmpeg_status');
export async function installFfmpeg(onProgress: (progress: FfmpegProgress) => void) {
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<FfmpegProgress>('ffmpeg-install', (event) => onProgress(event.payload));
  try { return await invoke<FfmpegStatus>('ffmpeg_install'); } finally { unlisten(); }
}

export const detectEncoders = (opts: { format: string; width: number; height: number; fps: number }) => invoke<EncoderSupport>('detect_encoders', { opts });
export interface VideoExportOptions {
  id: string; output: string; start: number; end: number; speed: number; volume: number; audio: boolean; rotation: number; aspect: string;
  resolution: string; fps: number; quality: string; format: string; encoder: 'cpu' | 'gpu'; bitrate: number;
}
export interface VideoExportInfo {
  width: number; height: number; sourceWidth: number; sourceHeight: number; crop: [number, number]; total: number; fps: number; engine: EngineInfo;
  matrix: Matrix; outputMatrix: Matrix; transport: string;
  shared: { id: string; inputSlots: number; outputSlots: number; inputStride: number; outputStride: number; inputBytes: number; outputBytes: number } | null;
}

/* WebView2 hands over the memory it shares with the backend in an event of its own. */
interface SharedBufferEvent extends Event { additionalData: { id: string }; getBuffer(): ArrayBuffer }
const webview2 = (globalThis as { chrome?: { webview?: EventTarget & { releaseBuffer(buffer: ArrayBuffer): void } } }).chrome?.webview;
const sharedBuffers = new Map<string, ArrayBuffer>();
let listening = false;
async function sharedBuffer(id: string) {
  for (let wait = 0; wait < 100 && !sharedBuffers.has(id); wait++) await new Promise((r) => setTimeout(r, 20));
  const buffer = sharedBuffers.get(id);
  sharedBuffers.delete(id);
  return buffer;
}

export function exportStart(opts: VideoExportOptions) {
  if (webview2 && !listening) {
    listening = true;
    webview2.addEventListener('sharedbufferreceived', (event) => { const e = event as SharedBufferEvent; sharedBuffers.set(e.additionalData.id, e.getBuffer()); });
  }
  return invoke<VideoExportInfo>('export_start', { opts });
}

/**
 * NV12 frames of the running export. An empty frame marks the end of the clip.
 * Up to `ahead` frames may be requested before the current one is drawn, and `writes` rendered ones sent at once.
 */
export interface FrameTransport {
  ahead: number;
  writes: number;
  read(index: number): Promise<Uint8Array>;
  /** Where to put rendered frame `index`, when the transport has its own memory. */
  slot(index: number): Uint8Array | undefined;
  write(index: number, frame: Uint8Array): Promise<unknown>;
  close(): void;
}
/** Shared memory on Windows, private 127.0.0.1 server elsewhere. The much slower IPC bridge only serves as a last resort. */
export async function openFrameTransport({ transport: base, shared }: VideoExportInfo): Promise<FrameTransport> {
  const request = async (path: string, init?: RequestInit) => {
    const response = await fetch(base + path, init);
    if (!response.ok) throw Error((await response.text()) || 'Le rendu s’est interrompu.');
    return response.arrayBuffer();
  };
  const reachable = await request('ping').then(() => true, () => false), buffer = reachable && shared ? await sharedBuffer(shared.id) : undefined;
  if (buffer && shared) {
    const { inputSlots, outputSlots, inputStride, inputBytes, outputStride, outputBytes } = shared;
    return {
      ahead: inputSlots - 1,
      writes: outputSlots - 1,
      read: async (index) => ((await request(`frame?i=${index}&s=${index % inputSlots}`)).byteLength ? new Uint8Array(buffer, (index % inputSlots) * inputStride, inputBytes) : new Uint8Array()),
      slot: (index) => new Uint8Array(buffer, inputSlots * inputStride + (index % outputSlots) * outputStride, outputBytes),
      write: (index) => request(`frame?i=${index}&s=${index % outputSlots}`, { method: 'POST' }),
      close: () => webview2?.releaseBuffer(buffer),
    };
  }
  const common = { ahead: 3, writes: 3, slot: () => undefined, close: () => {} };
  if (reachable) return {
    ...common,
    read: async (index) => new Uint8Array(await request(`frame?i=${index}`)),
    write: (index, frame) => request(`frame?i=${index}`, { method: 'POST', body: frame as BodyInit }),
  };
  return {
    ...common,
    read: async (index) => new Uint8Array(await invoke<ArrayBuffer>('export_read_frame', { index })),
    write: (index, frame) => invoke<number>('export_write_frame', frame, { headers: { 'x-index': String(index) } }),
  };
}
export const exportFinish = () => invoke<string>('export_finish');
export const exportCancel = () => invoke<void>('export_cancel');

export async function openWebsite(url = WEBSITE_URL) {
  if (!isTauri) { window.open(url, '_blank', 'noopener,noreferrer'); return; }
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(url);
}
export async function revealFile(path: string) {
  const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
  await revealItemInDir(path);
}

export async function appWindow() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow();
}

export async function setWindowFullscreen(on: boolean) {
  if (isTauri) { (await appWindow()).setFullscreen(on); return; }
  try {
    if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch { /* The browser may refuse; the in-app fullscreen layout still applies. */ }
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function baseName(path: string) {
  return path.split(/[\\/]/).pop() || path;
}
export function stem(name: string) {
  return name.replace(/\.[^.]+$/, '');
}
