import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui/Icon';
import { Check, Dialog, NumberField, Progress, Select, Slider } from './ui/controls';
import { getState, setState, toast, useStore, type MediaFile } from '../state/store';
import { renderImage, renderVideo, type Progress as Step } from './exportRender';
import { exportGeometry, geometry, linkedSize } from '../lib/geometry';
import { imageFormat, imageFormats, videoFormat, videoFormats } from '../lib/exportFormats';
import { clampBitrate, formatBitrate, formatBytes, MAX_KBPS, MIN_KBPS, type EncoderKind } from '../lib/videoEstimate';
import { copyChoice, cropKey, encoderQuality, imagePlan, imageSettings, sourceBitrate, sourceFps, sourceWeight, videoPlan, videoSettings, type ExportChoice, type ImageQuality, type ImageSettings, type VideoQuality, type VideoSettings } from '../lib/exportSettings';
import * as platform from '../lib/platform';
import * as engine from '../engine/engine';
import { duration as formatDuration } from './time';

type Phase =
  | { kind: 'options' }
  | ({ kind: 'progress'; index: number; count: number; name: string } & Step)
  | { kind: 'done'; written: string[]; errors: string[]; cancelled: boolean };

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`;
const formatFps = (fps: number) => `${fps.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ips`;
const setChoice = (id: string, change: (choice: ExportChoice) => ExportChoice) => setState((s) => ({ exportChoices: { ...s.exportChoices, [id]: change(s.exportChoices[id] || {}) } }));

function ImageOptions({ file, choice }: { file: MediaFile; choice?: ExportChoice }) {
  const settings = imageSettings(file, choice), { width, height, locked } = settings;
  const base = geometry(file.width || 1, file.height || 1, file.rotation, file.aspect), ratio = base.width / base.height, long = Math.max(base.width, base.height), max = 16384;
  const set = (patch: Partial<ImageSettings>) => setChoice(file.id, (c) => ({ ...c, image: { ...settings, ...patch, frame: cropKey(file) } }));
  const resize = (key: 'width' | 'height', value: number) => set(locked ? linkedSize(key, value, ratio, max) : { [key]: Math.max(1, Math.min(max, Math.round(value))) });
  const longest = (target: number) => set({ width: Math.max(1, Math.round((base.width * target) / long)), height: Math.max(1, Math.round((base.height * target) / long)), locked: true });
  const weight = sourceWeight(file);
  const qualities: { value: ImageQuality; label: string }[] = [
    ...(weight === null ? [] : [{ value: 'source' as const, label: `Comme l’original · ${formatBytes(weight * width * height)}` }]),
    { value: 'maximum', label: 'Maximale' }, { value: 'high', label: 'Haute' }, { value: 'compact', label: 'Compacte' },
  ];
  return (
    <>
      <label>Format <Select id="export-format" ariaLabel="Format image" value={settings.format} options={imageFormats.map((f) => ({ value: f.value, label: f.label }))} onChange={(format) => set({ format })} /></label>
      {imageFormat(settings.format).lossy && <label>Qualité <Select id="export-quality" ariaLabel="Qualité de l’image" value={settings.quality} options={qualities} onChange={(v) => set({ quality: v as ImageQuality })} /></label>}
      <div className="export-size" role="group" aria-label="Dimensions">
        <span>Dimensions</span>
        <NumberField id="export-width" min={1} max={max} value={width} ariaLabel="Largeur en pixels" onChange={(v) => resize('width', v)} />
        <button type="button" className={'icon-button link-toggle' + (locked ? ' active' : '')} id="export-link" aria-pressed={locked} aria-label={locked ? 'Délier largeur et hauteur' : 'Lier largeur et hauteur'} title={locked ? 'Proportions conservées' : 'Proportions libres'}
          onClick={() => set(locked ? { locked: false } : { locked: true, ...linkedSize('width', width, ratio, max) })}>
          <Icon name={locked ? 'link' : 'unlink'} />
        </button>
        <NumberField id="export-height" min={1} max={max} value={height} ariaLabel="Hauteur en pixels" onChange={(v) => resize('height', v)} />
      </div>
      <div className="export-presets" role="group" aria-label="Tailles rapides">
        {[[long, 'Origine'], [3840, '3840 px'], [1920, '1920 px'], [1080, '1080 px']].map(([target, label]) => (
          <button type="button" key={label} className={'chip' + (Math.max(width, height) === target ? ' active' : '')} onClick={() => longest(Number(target))}>{label}</button>
        ))}
      </div>
    </>
  );
}

function VideoOptions({ file, choice }: { file: MediaFile; choice?: ExportChoice }) {
  const settings = videoSettings(file, choice), plan = videoPlan(file, settings), format = videoFormat(settings.format), original = sourceBitrate(file);
  const set = (patch: Partial<VideoSettings>) => setChoice(file.id, (c) => ({ ...c, video: { ...c.video, ...patch } }));
  const [support, setSupport] = useState<platform.EncoderSupport | null>(null);
  const { width, height, fps } = plan;
  useEffect(() => {
    setSupport(null);
    if (!platform.isTauri || !format.gpu) return;
    let live = true;
    platform.detectEncoders({ format: settings.format, width, height, fps }).then((s) => live && setSupport(s)).catch(() => live && setSupport({ cpu: { name: '', label: '', hardware: false }, gpu: null }));
    return () => { live = false; };
  }, [settings.format, format.gpu, width, height, fps]);
  const noGpu = !format.gpu || (!!support && !support.gpu), custom = (bitrate: number) => set({ quality: 'custom', bitrate: clampBitrate(bitrate) });
  const sizes = (['original', '2160', '1080', '720'] as const).map((value) => {
    const size = exportGeometry(file.width || file.video?.width || 2, file.height || file.video?.height || 2, file.rotation, file.aspect, value);
    return { value, label: `${value === 'original' ? 'Originale' : value === '2160' ? '4K' : value + 'p'} · ${size.width} × ${size.height}` };
  });
  const qualities: { value: VideoQuality; label: string }[] = [
    ...(original === null ? [] : [{ value: 'source' as const, label: `Comme l’original · ${formatBitrate(original)}` }]),
    ...([['maximum', 'Maximale'], ['high', 'Haute'], ['compact', 'Compacte']] as const).map(([value, label]) => ({ value, label: `${label} · ${formatBitrate(plan.recommended(value))}` })),
    { value: 'custom', label: 'Personnalisée' },
  ];
  return (
    <>
      <label>Format <Select id="export-format" ariaLabel="Format vidéo" value={settings.format} options={videoFormats.map((f) => ({ value: f.value, label: f.label }))} onChange={(v) => set({ format: v })} /></label>
      <label>Résolution <Select id="export-size" ariaLabel="Résolution vidéo" value={settings.resolution} options={sizes} onChange={(v) => set({ resolution: v as VideoSettings['resolution'] })} /></label>
      <label>Images par seconde <Select id="export-fps" ariaLabel="Images par seconde" value={String(settings.fps)} options={[{ value: 'source', label: `Comme l’original · ${formatFps(sourceFps(file))}` }, ...[24, 25, 30, 50, 60].map((p) => ({ value: String(p), label: `${p} ips` }))]} onChange={(v) => set({ fps: v === 'source' ? v : Number(v) })} /></label>
      <label>Qualité <Select id="export-quality" ariaLabel="Qualité vidéo" value={settings.quality} options={qualities} onChange={(v) => set({ quality: v as VideoQuality, bitrate: plan.bitrate })} /></label>
      <div className="bitrate-control">
        <span>Débit vidéo</span>
        <Slider id="export-bitrate-slider" min={MIN_KBPS} max={Math.max(50000, (original || 0) * 1.5, plan.bitrate)} step={100} value={plan.bitrate} ariaLabel="Débit vidéo" ariaValueText={`${plan.bitrate} kilobits par seconde`} onChange={custom} />
        <NumberField id="export-bitrate" min={MIN_KBPS} max={MAX_KBPS} step={100} value={plan.bitrate} ariaLabel="Débit vidéo en kilobits par seconde" onChange={custom} /><small>kbit/s</small>
      </div>
      <label>Encodage <Select id="export-encoder" ariaLabel="Moteur d’encodage" value={noGpu ? 'cpu' : settings.encoder}
        options={[{ value: 'gpu', label: noGpu ? 'Carte graphique · indisponible' : support?.gpu ? `Carte graphique · ${support.gpu.label}` : 'Carte graphique', disabled: noGpu }, { value: 'cpu', label: 'Processeur' }]}
        onChange={(v) => set({ encoder: v as EncoderKind })} /></label>
    </>
  );
}

const planOf = (f: MediaFile, choice?: ExportChoice) => (f.type === 'video' ? videoPlan(f, videoSettings(f, choice)) : imagePlan(f, imageSettings(f, choice)));

/** One line of the list: format and size of the exported file. */
function summary(f: MediaFile, choice?: ExportChoice) {
  if (f.type === 'image') return imageSettings(f, choice).format.toUpperCase();
  const settings = videoSettings(f, choice);
  return `${settings.format.toUpperCase()} · ${formatBitrate(videoPlan(f, settings).bitrate)}`;
}

function sourceDetails(f: MediaFile) {
  const size = `${f.width || f.video?.width || 0} × ${f.height || f.video?.height || 0}`, bitrate = f.type === 'video' ? sourceBitrate(f) : null;
  if (f.type === 'image') return [size, f.size ? formatBytes(f.size) : ''];
  return [size, formatFps(sourceFps(f)), bitrate ? formatBitrate(bitrate) : '', formatDuration((f.end - f.start) / f.speed)];
}

export function ExportDialog() {
  const open = useStore((s) => s.dialog === 'export'), files = useStore((s) => s.files), thumbs = useStore((s) => s.fileThumbs), choices = useStore((s) => s.exportChoices);
  const selection = useStore((s) => s.exportSelection), activeId = useStore((s) => s.activeId);
  const [phase, setPhase] = useState<Phase>({ kind: 'options' });
  const [focusId, setFocusId] = useState<string | null>(null);
  const cancelled = useRef(false);
  useEffect(() => { if (open) { setPhase({ kind: 'options' }); setFocusId(getState().activeId); cancelled.current = false; } }, [open]);
  const focus = files.find((f) => f.id === focusId) || files.find((f) => f.id === activeId) || files[0];
  if (!focus) return null;
  const selected = files.filter((f) => selection.includes(f.id)), several = files.length > 1, busy = phase.kind === 'progress';
  const siblings = files.filter((f) => f.id !== focus.id && f.type === focus.type);
  const total = selected.reduce((sum, f) => sum + planOf(f, choices[f.id]).bytes, 0);
  const desktopOnly = !platform.isTauri && (selected.length > 1 || selected.some((f) => f.type === 'video'));
  const close = () => { if (!busy) setState({ dialog: null }); };
  const toggle = (id: string) => { setFocusId(id); setState((s) => ({ exportSelection: s.exportSelection.includes(id) ? s.exportSelection.filter((x) => x !== id) : [...s.exportSelection, id] })); };
  const applyToAll = () => {
    setState((s) => ({ exportChoices: { ...s.exportChoices, ...Object.fromEntries(siblings.map((f) => [f.id, copyChoice(focus, s.exportChoices[focus.id], f)])) } }));
    toast(`Réglages appliqués à ${plural(siblings.length, focus.type === 'video' ? 'vidéo' : 'photo')}.`);
  };

  async function run() {
    const ids = selected.map((f) => f.id), single = selected.length === 1 ? selected[0] : null, state = getState();
    if (!ids.length) return;
    const formatOf = (f: MediaFile) => (f.type === 'video' ? videoFormat(videoSettings(f, state.exportChoices[f.id]).format) : imageFormat(imageSettings(f, state.exportChoices[f.id]).format));
    let file: string | null = null, folder: string | null = null;
    if (platform.isTauri) {
      if (single) {
        const format = formatOf(single);
        file = await platform.pickSavePath('Exporter', platform.stem(single.name) + '-LumiLooks.' + format.extension, [{ name: format.label, extensions: [format.extension] }]).catch(() => null);
      } else folder = await platform.pickFolder('Choisir le dossier d’export').catch(() => null);
      if (!file && !folder) return;
    }
    cancelled.current = false;
    engine.stopPlayback();
    setState({ exporting: true });
    const written: string[] = [], errors: string[] = [];
    try {
      for (let i = 0; i < ids.length && !cancelled.current; i++) {
        let f = getState().files.find((x) => x.id === ids[i]);
        if (!f) continue;
        const { name } = f, progress = (step: Step) => setPhase({ kind: 'progress', index: i, count: ids.length, name, ...step });
        progress({ label: 'Chargement', percent: 0, detail: '' });
        try {
          await engine.loadSource(f);
          f = getState().files.find((x) => x.id === ids[i])!;
          const choice = state.exportChoices[f.id];
          const path = file ?? (folder ? await platform.uniquePath(folder, platform.stem(name) + '-LumiLooks', formatOf(f).extension) : null);
          let output: string | null;
          if (f.type === 'image') {
            const settings = imageSettings(f, choice), { targetBytes } = imagePlan(f, settings);
            output = await renderImage(f, { format: settings.format, width: settings.width, height: settings.height, quality: encoderQuality[settings.quality === 'source' ? 'maximum' : settings.quality], targetBytes }, path, progress);
          } else {
            const settings = videoSettings(f, choice), { fps, bitrate, encoder } = videoPlan(f, settings);
            output = await renderVideo(f, { format: settings.format, resolution: settings.resolution, fps, quality: settings.quality, bitrate, encoder }, path!, progress, () => cancelled.current);
          }
          if (output) written.push(output);
        } catch (error) {
          if (!cancelled.current) errors.push(`${name} : ${(error as Error)?.message || String(error)}`);
        }
      }
    } finally {
      setState({ exporting: false });
      engine.scheduleRender();
    }
    setPhase({ kind: 'done', written, errors, cancelled: cancelled.current });
  }

  return (
    <Dialog open={open} onClose={close} id="export-dialog" className={several && phase.kind === 'options' ? 'with-list' : ''} label="Exporter" canClose={!busy}>
      <div className="dialog-heading"><h2>Exporter</h2>
        <button type="button" className="icon-button" aria-label="Fermer" disabled={busy} onClick={close}><Icon name="x" /></button></div>
      {phase.kind === 'options' && (
        <>
          <div className="export-layout">
            {several && (
              <div className="export-media">
                <Check id="export-all" checked={selected.length === files.length} label={`${selected.length} / ${files.length}`} title="Tout sélectionner"
                  onChange={(v) => setState({ exportSelection: v ? files.map((f) => f.id) : [] })} />
                <div className="export-list" role="group" aria-label="Médias à exporter">
                  {files.map((f) => (
                    <div key={f.id} className={'export-item' + (f.id === focus.id ? ' focused' : '') + (selection.includes(f.id) ? ' selected' : '')}>
                      <Check checked={selection.includes(f.id)} label={<span className="sr-only">Exporter {f.name}</span>} onChange={() => toggle(f.id)} />
                      <button type="button" className="export-item-main" aria-pressed={f.id === focus.id} title={f.name} onClick={() => setFocusId(f.id)}>
                        {thumbs[f.id] ? <img src={thumbs[f.id]} alt="" draggable={false} /> : <span className="export-placeholder"><Icon name={f.type === 'video' ? 'clapperboard' : 'image'} /></span>}
                        <span><b>{f.name}</b><small>{summary(f, choices[f.id])}</small></span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="export-options" id="export-options">
              <div className="export-source" id="export-summary"><b title={focus.name}>{focus.name}</b><span>{sourceDetails(focus).filter(Boolean).join(' · ')}</span></div>
              {focus.type === 'video' ? <VideoOptions key={focus.id} file={focus} choice={choices[focus.id]} /> : <ImageOptions key={focus.id} file={focus} choice={choices[focus.id]} />}
              {siblings.length > 0 && <button type="button" className="text-link" id="export-apply-all" onClick={applyToAll}><Icon name="layers" /> Appliquer à {siblings.length > 1 ? `toutes les ${focus.type === 'video' ? 'vidéos' : 'photos'}` : `l’autre ${focus.type === 'video' ? 'vidéo' : 'photo'}`}</button>}
              {desktopOnly && <small className="export-warning"><Icon name="info" />Cet export demande l’application de bureau.</small>}
            </div>
          </div>
          <div className="dialog-actions">
            <output id="export-estimate" title="Taille estimée">≈ {formatBytes(total)}</output>
            <button type="button" className="button secondary" id="export-cancel" onClick={close}>Annuler</button>
            <button type="button" className="button primary" id="export-confirm" disabled={!selected.length || desktopOnly} onClick={() => run()}><Icon name="export" /> Exporter{several && selected.length > 1 ? ` ${selected.length} médias` : ''}</button>
          </div>
        </>
      )}
      {phase.kind === 'progress' && (
        <>
          <div className="export-progress" id="export-progress">
            <div><span id="export-state">{phase.count > 1 ? `${phase.index + 1} / ${phase.count} · ` : ''}{phase.name}</span><b id="export-percent">{Math.round(((phase.index + phase.percent / 100) / phase.count) * 100)} %</b></div>
            <Progress value={((phase.index + phase.percent / 100) / phase.count) * 100} />
            <small id="export-detail">{[phase.label, phase.detail].filter(Boolean).join(' · ')}</small>
          </div>
          <div className="dialog-actions">
            <button type="button" className="button secondary" id="export-cancel" onClick={() => { cancelled.current = true; platform.exportCancel().catch(() => {}); }}>Arrêter</button>
          </div>
        </>
      )}
      {phase.kind === 'done' && (
        <>
          {(phase.written.length > 0 || !phase.errors.length) && (
            <div className="export-success" id="export-success"><Icon name={phase.cancelled ? 'info' : 'circle-check'} />
              <strong>{phase.cancelled ? 'Export arrêté' : 'Export terminé'}{phase.written.length > 1 || (phase.cancelled && phase.written.length) ? ` · ${plural(phase.written.length, 'fichier')}` : ''}</strong>
              {phase.written.length > 0 && <button type="button" className="button secondary" id="reveal-export" onClick={() => platform.revealFile(phase.written.at(-1)!).catch((e) => toast(String(e), true))}><Icon name="folder" /> {phase.written.length > 1 ? 'Ouvrir le dossier' : 'Afficher le fichier'}</button>}
            </div>
          )}
          {phase.errors.length > 0 && <ul className="export-errors" role="alert">{phase.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          <div className="dialog-actions">
            {phase.errors.length > 0 && <button type="button" className="button secondary" onClick={() => setPhase({ kind: 'options' })}>Retour</button>}
            <button type="button" className="button primary" id="export-close" onClick={close}>Fermer</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
