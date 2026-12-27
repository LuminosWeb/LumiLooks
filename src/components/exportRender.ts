/* Rendering of one media to a file. */
import { ColorRenderer } from '../lib/renderer';
import { geometry } from '../lib/geometry';
import { imageFormat } from '../lib/exportFormats';
import type { EncoderKind } from '../lib/videoEstimate';
import * as platform from '../lib/platform';
import * as engine from '../engine/engine';
import type { MediaFile } from '../state/store';

/** `quality` from 0 to 1, or `targetBytes` to look for the quality that gives this weight. */
export interface ImageJob { format: string; width: number; height: number; quality: number; targetBytes: number | null }
export interface VideoJob { format: string; resolution: string; fps: number; quality: string; bitrate: number; encoder: EncoderKind }
export interface Progress { label: string; percent: number; detail: string }

/** Compresses the canvas so that the file weighs about `target` bytes, without ever going below a clean quality. */
async function encodeToWeight(encode: (quality: number) => Promise<Blob>, target: number) {
  let low = 0.7, high = 0.99, quality = 0.92, best: Blob | null = null;
  for (let i = 0; i < 6 && high - low > 0.008; i++) {
    const blob = await encode(quality);
    if (!best || Math.abs(blob.size - target) < Math.abs(best.size - target)) best = blob;
    if (Math.abs(blob.size - target) <= target * 0.03) break;
    if (blob.size > target) high = quality; else low = quality;
    quality = (low + high) / 2;
  }
  return best!;
}

/** Renders a photo. `path` is null in the browser (download). Returns the written path. */
export async function renderImage(f: MediaFile, opts: ImageJob, path: string | null, onProgress: (p: Progress) => void): Promise<string | null> {
  const rt = engine.runtime.get(f.id);
  if (!rt) throw Error(`« ${f.name} » n’est pas chargé.`);
  const profile = imageFormat(opts.format), name = platform.stem(f.name) + '-LumiLooks.' + profile.extension;
  if (opts.format === 'pdf' && !platform.isTauri) throw Error('Utilisez l’application de bureau pour exporter un PDF.');
  onProgress({ label: 'Rendu de l’image', percent: 30, detail: `${opts.width} × ${opts.height} px` });
  await new Promise((r) => setTimeout(r, 30));
  const g = geometry(f.width, f.height, f.rotation, f.aspect);
  const canvas = document.createElement('canvas'), output = new ColorRenderer(canvas);
  try {
    if (opts.width > output.maxSize || opts.height > output.maxSize) throw Error(`Votre carte graphique accepte au plus ${output.maxSize} pixels de côté.`);
    output.update(f.settings, f.enabled, f.lut);
    output.render(rt.source, f.width, f.height, { width: opts.width, height: opts.height, crop: g.crop, rotation: f.rotation, seed: 1 });
    onProgress({ label: 'Encodage de l’image', percent: 70, detail: profile.label });
    if (opts.format === 'pdf') return await platform.saveImage(path!, 'pdf', output.readPixelsTopDown(), opts.width, opts.height);
    const encode = (quality: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('L’image est trop grande. Choisissez une résolution plus petite.'))), profile.mime, quality));
    const blob = profile.lossy && opts.targetBytes ? await encodeToWeight(encode, opts.targetBytes) : await encode(opts.quality);
    if (platform.isTauri) return await platform.saveImage(path!, opts.format, new Uint8Array(await blob.arrayBuffer()));
    platform.downloadBlob(blob, name);
    return null;
  } finally { output.dispose(); }
}

/** Renders a video through the FFmpeg pipeline. Returns the written path, or null when cancelled. */
export async function renderVideo(f: MediaFile, job: VideoJob, path: string, onProgress: (p: Progress) => void, cancelled: () => boolean): Promise<string | null> {
  let renderer: ColorRenderer | null = null, frames: platform.FrameTransport | null = null;
  try {
    onProgress({ label: 'Préparation', percent: 0, detail: '' });
    const info = await platform.exportStart({ id: f.id, output: path, start: f.start, end: f.end, speed: f.speed, volume: f.volume, audio: f.audio, rotation: f.rotation, aspect: f.aspect, ...job });
    const transport = (frames = await platform.openFrameTransport(info));
    renderer = new ColorRenderer(document.createElement('canvas'));
    renderer.update(f.settings, f.enabled, f.lut);
    const { sourceWidth, sourceHeight, width, height, crop, matrix, outputMatrix, fps, total } = info;
    const reads: Promise<Uint8Array>[] = [], writes: Promise<unknown>[] = [], started = performance.now();
    let requested = 0, rendered = 0, shown = 0;
    // A failure is reported when its turn comes: the others must not surface as unhandled rejections.
    const queue = <T,>(list: Promise<T>[], task: Promise<T>) => { task.catch(() => {}); list.push(task); };
    for (let i = 0; i < transport.ahead; i++) queue(reads, transport.read(requested++));
    for (;;) {
      const nv12 = await reads.shift()!;
      if (cancelled() || !nv12.length) break;
      queue(reads, transport.read(requested++));
      // Frames are drawn in order: the renderer pairs each one with the previous for the motion blur.
      const index = rendered++;
      renderer.render({ nv12, matrix }, sourceWidth, sourceHeight, {
        width, height, crop, rotation: f.rotation, seed: 1 + Math.floor((index * 1000) / fps), frame: { time: index / fps, duration: 1 / fps }, pack: outputMatrix,
      });
      queue(writes, renderer.readFrame(transport.slot(index)).then((data) => transport.write(index, data)));
      if (writes.length >= transport.writes) await writes.shift();
      const now = performance.now();
      if (now - shown > 200) {
        shown = now;
        const speed = rendered / ((now - started) / 1000), left = Math.ceil(Math.max(0, total - rendered) / speed);
        onProgress({ label: info.engine.label, percent: Math.min(99, Math.round((rendered / total) * 100)), detail: `${rendered} / ${total} images · ${Math.round(speed)} images/s · ${left < 60 ? left + ' s' : Math.ceil(left / 60) + ' min'}` });
      }
    }
    if (cancelled()) { await platform.exportCancel(); return null; }
    await Promise.all(writes);
    onProgress({ label: 'Finalisation', percent: 99, detail: `${rendered} images` });
    return await platform.exportFinish();
  } catch (error) {
    await platform.exportCancel().catch(() => {});
    if (cancelled()) return null;
    throw error;
  } finally { renderer?.dispose(); frames?.close(); }
}
