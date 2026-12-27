/* Bitrate recommendations and file-size estimates for the export dialog. */
export type Quality = 'compact' | 'high' | 'maximum';
export type EncoderKind = 'cpu' | 'gpu';
const bitsPerPixel: Record<Quality, number> = { compact: 0.06, high: 0.12, maximum: 0.24 };
export const MIN_KBPS = 500, MAX_KBPS = 200000;

/** Recommended H.264 video bitrate in kbit/s for a resolution, frame rate and quality preset. */
export function recommendedBitrate(width: number, height: number, fps: number, quality: Quality, format = 'mp4') {
  // VP9/AV1 reach the same quality with roughly 30 % less data than H.264; WMV2 needs much more.
  const efficiency = format === 'webm' ? 0.7 : format === 'wmv' ? 1.8 : 1;
  const kbps = (width * height * fps * bitsPerPixel[quality] * efficiency) / 1000;
  return clampBitrate(Math.round(kbps / 100) * 100);
}
export function clampBitrate(kbps: number) {
  return Math.max(MIN_KBPS, Math.min(MAX_KBPS, Math.round(Number(kbps) || MIN_KBPS)));
}
/** Estimated size in bytes: (video + audio bitrate) × duration, plus ~1.5 % container overhead. */
export function estimateBytes(videoKbps: number, audioKbps: number, seconds: number) {
  return Math.max(0, ((videoKbps + audioKbps) * 1000 * seconds) / 8) * 1.015;
}
export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Ko';
  const units = ['octets', 'Ko', 'Mo', 'Go', 'To'];
  let i = 0, v = bytes;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 })} ${units[i]}`;
}
export function formatBitrate(kbps: number) {
  if (kbps < 1000) return `${Math.round(kbps)} kbit/s`;
  return `${(kbps / 1000).toLocaleString('fr-FR', { maximumFractionDigits: kbps < 100000 ? 1 : 0 })} Mbit/s`;
}
