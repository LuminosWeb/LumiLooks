/*
 * Export settings of one media. Each media keeps its own choices; whatever the user leaves untouched follows the
 * source file: same format family, dimensions, frame rate and bitrate.
 */
import { exportGeometry, geometry, type VideoResolution } from './geometry';
import { imageFormat, videoFormat } from './exportFormats';
import { clampBitrate, estimateBytes, recommendedBitrate, type EncoderKind, type Quality } from './videoEstimate';
import type { MediaFile } from '../state/store';

/** `source`: same bitrate (videos) or same weight per pixel (photos) as the original file. */
export type VideoQuality = 'source' | Quality | 'custom';
export type ImageQuality = 'source' | Quality;
export interface VideoSettings { format: string; resolution: VideoResolution; fps: 'source' | number; quality: VideoQuality; bitrate: number; encoder: EncoderKind }
export interface ImageSettings { format: string; quality: ImageQuality; width: number; height: number; locked: boolean }
/** Only what the user changed. `frame` identifies the crop that `width` and `height` were chosen for. */
export interface ExportChoice { video?: Partial<VideoSettings>; image?: Partial<ImageSettings> & { frame?: string } }

type Source = Pick<MediaFile, 'name' | 'type' | 'size' | 'width' | 'height' | 'video' | 'rotation' | 'aspect' | 'start' | 'end' | 'duration' | 'speed' | 'audio'>;

const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() || '';
const sourceSize = (f: Source) => ({ width: f.width || f.video?.width || 0, height: f.height || f.video?.height || 0 });
export const cropKey = (f: Source) => `${f.rotation}|${f.aspect}`;

/* ---------- Videos ---------- */
export const sourceFps = (f: Source) => Math.max(1, Math.min(240, f.video?.fps || 30));

/** Video bitrate of the original file in kbit/s, or null when it cannot be known. */
export function sourceBitrate(f: Source): number | null {
  if (f.video?.bitrate) return clampBitrate(f.video.bitrate);
  const seconds = f.video?.duration || f.duration;
  if (!f.size || !seconds) return null;
  return clampBitrate((f.size * 8) / seconds / 1000 - (f.video?.audioCodec ? 160 : 0));
}

export function videoSettings(f: Source, choice?: ExportChoice): VideoSettings {
  const settings: VideoSettings = { format: 'mp4', resolution: 'original', fps: 'source', quality: 'source', bitrate: 8000, encoder: 'gpu', ...choice?.video };
  return settings.quality === 'source' && sourceBitrate(f) === null ? { ...settings, quality: 'high' } : settings;
}

export function videoPlan(f: Source, s: VideoSettings) {
  const native = sourceSize(f), { width, height } = exportGeometry(native.width || 2, native.height || 2, f.rotation, f.aspect, s.resolution);
  const fps = s.fps === 'source' ? sourceFps(f) : s.fps, format = videoFormat(s.format);
  const recommended = (quality: Quality) => recommendedBitrate(width, height, fps, quality, s.format);
  const bitrate = s.quality === 'custom' ? clampBitrate(s.bitrate) : s.quality === 'source' ? sourceBitrate(f) ?? recommended('high') : recommended(s.quality);
  const seconds = Math.max(0, f.end - f.start) / f.speed, audioKbps = f.audio && f.video?.audioCodec ? format.audioKbps : 0;
  return { width, height, fps, bitrate, seconds, recommended, encoder: (format.gpu ? s.encoder : 'cpu') as EncoderKind, bytes: estimateBytes(bitrate, audioKbps, seconds) };
}

/* ---------- Photos ---------- */
const lossySources = ['jpg', 'jpeg', 'webp', 'avif'];
const bytesPerPixel: Record<Quality, number> = { compact: 0.15, high: 0.35, maximum: 0.8 };
export const encoderQuality: Record<Quality, number> = { compact: 0.72, high: 0.88, maximum: 0.96 };

/** Weight per pixel of a compressed photo, or null for a lossless original. */
export function sourceWeight(f: Source): number | null {
  const { width, height } = sourceSize(f);
  return f.size && width && height && lossySources.includes(extensionOf(f.name)) ? f.size / (width * height) : null;
}

export function imageSettings(f: Source, choice?: ExportChoice): ImageSettings {
  const extension = extensionOf(f.name), native = sourceSize(f), base = geometry(native.width || 1, native.height || 1, f.rotation, f.aspect);
  const format = extension === 'jpg' || extension === 'jpeg' ? 'jpg' : extension === 'webp' || extension === 'avif' ? 'webp' : 'png';
  const { frame, ...saved } = choice?.image || {};
  // Dimensions chosen for another crop would stretch the photo.
  if (frame !== cropKey(f)) { delete saved.width; delete saved.height; delete saved.locked; }
  const settings: ImageSettings = { format, quality: 'source', width: base.width, height: base.height, locked: true, ...saved };
  return settings.quality === 'source' && sourceWeight(f) === null ? { ...settings, quality: 'maximum' } : settings;
}

export function imagePlan(f: Source, s: ImageSettings) {
  const pixels = s.width * s.height, weight = s.quality === 'source' ? sourceWeight(f) : null;
  if (!imageFormat(s.format).lossy) return { targetBytes: null, bytes: pixels * (s.format === 'pdf' ? 2 : 2.2) };
  const targetBytes = weight === null ? null : weight * pixels;
  return { targetBytes, bytes: targetBytes ?? pixels * bytesPerPixel[s.quality === 'source' ? 'maximum' : s.quality] * (s.format === 'webp' ? 0.7 : 1) };
}

/* ---------- Several media ---------- */
/** Settings of one media reused for another of the same type: sizes follow each photo's own proportions. */
export function copyChoice(from: Source, choice: ExportChoice | undefined, to: Source): ExportChoice {
  if (from.type === 'video') return { video: { ...videoSettings(from, choice) } };
  const settings = imageSettings(from, choice), native = sourceSize(from), base = geometry(native.width || 1, native.height || 1, from.rotation, from.aspect);
  const image: ExportChoice['image'] = { format: settings.format, quality: settings.quality };
  if (settings.width !== base.width || settings.height !== base.height) {
    const size = sourceSize(to), own = geometry(size.width || 1, size.height || 1, to.rotation, to.aspect), scale = Math.max(settings.width, settings.height) / Math.max(own.width, own.height);
    Object.assign(image, { width: Math.max(1, Math.round(own.width * scale)), height: Math.max(1, Math.round(own.height * scale)), locked: true, frame: cropKey(to) });
  }
  return { image };
}
