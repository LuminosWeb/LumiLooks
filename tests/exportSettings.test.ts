import { describe, expect, it } from 'vitest';
import { copyChoice, encoderQuality, imagePlan, imageSettings, sourceBitrate, sourceWeight, videoPlan, videoSettings } from '../src/lib/exportSettings';

const video = { name: 'a.mp4', type: 'video', size: 50_000_000, width: 1920, height: 1080, rotation: 0, aspect: 'original', start: 0, end: 10, duration: 10, speed: 1, audio: true,
  video: { width: 1920, height: 1080, fps: 29.97, duration: 10, bitrate: 38000, audioCodec: 'aac' } } as never;
const photo = { name: 'a.jpg', type: 'image', size: 3_000_000, width: 3000, height: 2000, rotation: 0, aspect: 'original', start: 0, end: 0, duration: 0, speed: 1, audio: false, video: null } as never;
const png = { ...(photo as object), name: 'a.png' } as never;

describe('export settings', () => {
  it('follows the bitrate, size and frame rate of the source video', () => {
    const plan = videoPlan(video, videoSettings(video));
    expect(plan).toMatchObject({ width: 1920, height: 1080, fps: 29.97, bitrate: 38000, encoder: 'gpu' });
    expect(Math.abs(plan.bytes / 1e6 - 48)).toBeLessThan(1);
  });
  it('deduces the bitrate from the file size, or recommends one', () => {
    const unknown = { ...(video as object), video: { width: 1920, height: 1080, fps: 30, duration: 10, audioCodec: 'aac' } };
    expect(sourceBitrate(unknown as never)).toBe(39840);
    expect(videoSettings({ ...unknown, size: 0 } as never).quality).toBe('high');
  });
  it('keeps the choices of each video separate', () => {
    const choice = { video: { quality: 'custom' as const, bitrate: 3000, resolution: '720' as const } };
    expect(videoPlan(video, videoSettings(video, choice))).toMatchObject({ width: 1280, height: 720, bitrate: 3000 });
    expect(videoPlan(video, videoSettings(video)).bitrate).toBe(38000);
  });
  it('encodes WMV on the processor', () => {
    expect(videoPlan(video, videoSettings(video, { video: { format: 'wmv' } })).encoder).toBe('cpu');
  });
  it('aims at the weight per pixel of a compressed photo', () => {
    expect(sourceWeight(photo)).toBe(0.5);
    const settings = imageSettings(photo);
    expect(settings).toMatchObject({ format: 'jpg', quality: 'source', width: 3000, height: 2000 });
    expect(imagePlan(photo, settings).targetBytes).toBe(3_000_000);
    expect(imagePlan(photo, { ...settings, width: 1500, height: 1000 }).targetBytes).toBe(750_000);
  });
  it('keeps a lossless photo lossless', () => {
    expect(sourceWeight(png)).toBeNull();
    expect(imageSettings(png)).toMatchObject({ format: 'png', quality: 'maximum' });
    expect(encoderQuality.maximum).toBeGreaterThan(encoderQuality.high);
  });
  it('forgets dimensions chosen for another crop', () => {
    const choice = { image: { width: 100, height: 100, locked: false, frame: '1|original' } };
    expect(imageSettings(photo, choice)).toMatchObject({ width: 3000, height: 2000, locked: true });
  });
  it('copies the settings of a photo without its dimensions when the ratio differs', () => {
    const square = { ...(photo as object), width: 1000, height: 1000 } as never;
    const copy = copyChoice(photo, { image: { format: 'webp', quality: 'high' } }, square);
    const settings = imageSettings(square, copy);
    expect(settings).toMatchObject({ format: 'webp', quality: 'high' });
    expect(settings.width / settings.height).toBeCloseTo(1, 1);
  });
});
