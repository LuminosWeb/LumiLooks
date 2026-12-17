/* Rendering of one media to a file. Shared by the single export dialog and the batch export. */
import { ColorRenderer } from '../lib/renderer';
import { geometry } from '../lib/geometry';
import { imageFormat } from '../lib/exportFormats';
import type { EncoderKind, Quality } from '../lib/videoEstimate';
import * as platform from '../lib/platform';
import * as engine from '../engine/engine';
import type { MediaFile } from '../state/store';

export interface ImageJob { format: string; width: number; height: number }
export interface VideoJob { format: string; resolution: string; fps: number; quality: Quality; bitrate: number; encoder: EncoderKind }
export interface Progress { label: string; percent: number; detail: string }

/** Renders a photo. `path` is null in the browser (download). Returns the written path. */
export async function renderImage(f: MediaFile, opts: ImageJob, path: string | null, onProgress: (p: Progress) => void): Promise<string | null> {
  const rt = engine.runtime.get(f.id);
  if (!rt) throw Error(`« ${f.name} » n’est pas chargé.`);
  const profile = imageFormat(opts.format), name = platform.stem(f.name) + '-LumiLooks.' + profile.extension;
  if (opts.format === 'pdf' && !platform.isTauri) throw Error('Utilisez l’application de bureau pour exporter un PDF.');
  onProgress({ label: 'Rendu de l’image', percent: 30, detail: `${opts.width} × ${opts.height} pixels` });
  await new Promise((r) => setTimeout(r, 30));
  const g = geometry(f.width, f.height, f.rotation, f.aspect);
  const canvas = document.createElement('canvas'), output = new ColorRenderer(canvas);
  try {
    if (opts.width > output.maxSize || opts.height > output.maxSize) throw Error(`Votre carte graphique accepte au plus ${output.maxSize} pixels de côté.`);
    output.update(f.settings, f.enabled, f.lut);
    output.render(rt.source, f.width, f.height, { width: opts.width, height: opts.height, crop: g.crop, rotation: f.rotation, seed: 1 });
    onProgress({ label: 'Encodage du fichier', percent: 70, detail: profile.label });
    if (opts.format === 'pdf') return await platform.saveImage(path!, 'pdf', output.readPixelsTopDown(), opts.width, opts.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, profile.mime, 0.95));
    if (!blob) throw Error('L’image est trop grande. Choisissez une résolution plus petite.');
    if (platform.isTauri) return await platform.saveImage(path!, opts.format, new Uint8Array(await blob.arrayBuffer()));
    platform.downloadBlob(blob, name);
    return null;
  } finally { output.dispose(); }
}

/** Renders a video through the FFmpeg pipeline. Returns the written path, or null when cancelled. */
export async function renderVideo(f: MediaFile, choice: VideoJob, path: string, onProgress: (p: Progress) => void, cancelled: () => boolean): Promise<string | null> {
  let renderer: ColorRenderer | null = null;
  try {
    onProgress({ label: 'Préparation de l’export', percent: 0, detail: 'Analyse de la vidéo…' });
    const info = await platform.exportStart({ id: f.id, output: path, start: f.start, end: f.end, speed: f.speed, volume: f.volume, audio: f.audio, rotation: f.rotation, aspect: f.aspect, resolution: choice.resolution, fps: choice.fps, quality: choice.quality, format: choice.format, encoder: choice.encoder, bitrate: choice.bitrate });
    renderer = new ColorRenderer(document.createElement('canvas'));
    renderer.update(f.settings, f.enabled, f.lut);
    const started = performance.now();
    let frames = 0, next = platform.exportReadFrame();
    next.catch(() => {});
    for (;;) {
      const buffer = await next;
      if (cancelled()) break;
      if (!buffer || buffer.byteLength === 0) break;
      next = platform.exportReadFrame();
      next.catch(() => {});
      // Frames arrive in order: the renderer pairs each one with the previous for the motion blur.
      renderer.render(new Uint8Array(buffer), info.sourceWidth, info.sourceHeight, {
        width: info.width, height: info.height, crop: info.crop, rotation: f.rotation, seed: 1 + Math.floor((frames * 1000) / info.fps),
        frame: { time: frames / info.fps, duration: 1 / info.fps },
      });
      await platform.exportWriteFrame(renderer.readPixelsTopDown());
      frames++;
      if (frames === 1 || frames % 3 === 0) {
        const elapsed = (performance.now() - started) / 1000, eta = Math.max(0, (elapsed / frames) * (info.total - frames));
        onProgress({ label: `Rendu de votre vidéo · ${info.engine.label}`, percent: Math.min(99, Math.round((frames / info.total) * 100)), detail: `${frames} / ${info.total} images · ${eta < 60 ? Math.ceil(eta) + ' s' : Math.ceil(eta / 60) + ' min'} restantes environ` });
      }
    }
    if (cancelled()) { await platform.exportCancel(); return null; }
    onProgress({ label: 'Finalisation du fichier', percent: 99, detail: `${frames} images encodées` });
    return await platform.exportFinish();
  } catch (error) {
    await platform.exportCancel().catch(() => {});
    throw error;
  } finally { renderer?.dispose(); }
}
