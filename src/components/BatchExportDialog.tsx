import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui/Icon';
import { Check, Dialog, Progress, Select } from './ui/controls';
import { getState, setState, toast, useStore, type MediaFile } from '../state/store';
import { exportGeometry, geometry } from '../lib/geometry';
import { imageFormat, imageFormats, videoFormat, videoFormats } from '../lib/exportFormats';
import { qualityLabels, recommendedBitrate, type EncoderKind, type Quality } from '../lib/videoEstimate';
import * as platform from '../lib/platform';
import * as engine from '../engine/engine';
import { renderImage, renderVideo } from './exportRender';

type Phase =
  | { kind: 'options' }
  | { kind: 'progress'; index: number; count: number; name: string; label: string; percent: number; detail: string }
  | { kind: 'done'; written: string[]; errors: string[]; cancelled: boolean };

const sizes = [['original', 'Taille d’origine'], ['3840', '3840 px (côté long)'], ['1920', '1920 px (côté long)'], ['1080', '1080 px (côté long)']] as const;

export function showBatchExport() {
  const s = getState();
  if (!s.files.length) return;
  engine.stopPlayback();
  setState({ dialog: 'batch', exportSelection: s.files.map((f) => f.id) });
}

export function BatchExportDialog() {
  const open = useStore((s) => s.dialog === 'batch'), files = useStore((s) => s.files), thumbs = useStore((s) => s.fileThumbs), selection = useStore((s) => s.exportSelection);
  const [phase, setPhase] = useState<Phase>({ kind: 'options' });
  const [image, setImage] = useState({ format: 'png', size: 'original' });
  const [video, setVideo] = useState({ format: 'mp4', resolution: 'original', fps: 'source', quality: 'high' as Quality, encoder: 'cpu' as EncoderKind });
  const cancelled = useRef(false);
  useEffect(() => { if (open) { setPhase({ kind: 'options' }); cancelled.current = false; } }, [open]);
  const selected = files.filter((f) => selection.includes(f.id));
  const photos = selected.filter((f) => f.type === 'image').length, videos = selected.length - photos;
  const busy = phase.kind === 'progress';
  const close = () => { if (!busy) setState({ dialog: null }); };
  const toggle = (id: string) => setState((s) => ({ exportSelection: s.exportSelection.includes(id) ? s.exportSelection.filter((x) => x !== id) : [...s.exportSelection, id] }));

  async function run() {
    if (!selected.length) return;
    if (!platform.isTauri) { toast('L’export groupé est disponible dans l’application de bureau.', true); return; }
    const folder = await platform.pickFolder('Choisir le dossier d’export').catch(() => null);
    if (!folder) return;
    cancelled.current = false;
    engine.stopPlayback();
    setState({ exporting: true });
    const written: string[] = [], errors: string[] = [], ids = selected.map((f) => f.id);
    try {
      for (let i = 0; i < ids.length && !cancelled.current; i++) {
        let f = getState().files.find((x) => x.id === ids[i]);
        if (!f) continue;
        const progress = (p: { label: string; percent: number; detail: string }) => setPhase({ kind: 'progress', index: i, count: ids.length, name: f!.name, ...p });
        progress({ label: 'Chargement du média', percent: 0, detail: '' });
        try {
          await engine.loadSource(f);
          f = getState().files.find((x) => x.id === ids[i])!;
          if (f.type === 'image') {
            const profile = imageFormat(image.format), base = geometry(f.width, f.height, f.rotation, f.aspect);
            const scale = image.size === 'original' ? 1 : Number(image.size) / Math.max(base.width, base.height);
            const width = Math.max(1, Math.round(base.width * scale)), height = Math.max(1, Math.round(base.height * scale));
            const path = await platform.uniquePath(folder, platform.stem(f.name) + '-LumiLooks', profile.extension);
            const out = await renderImage(f, { format: image.format, width, height }, path, progress);
            if (out) written.push(out);
          } else {
            const fmt = videoFormat(video.format), sourceFps = f.video?.fps || 30;
            const fps = video.fps === 'source' ? [24, 25, 30, 60].reduce((best, p) => (Math.abs(p - sourceFps) < Math.abs(best - sourceFps) ? p : best)) : Number(video.fps);
            const g = exportGeometry(f.width, f.height, f.rotation, f.aspect, video.resolution);
            let encoder: EncoderKind = 'cpu';
            if (video.encoder === 'gpu' && fmt.gpu) {
              const support = await platform.detectEncoders({ format: video.format, width: g.width, height: g.height, fps }).catch(() => null);
              if (support?.gpu) encoder = 'gpu';
            }
            const path = await platform.uniquePath(folder, platform.stem(f.name) + '-LumiLooks', fmt.extension);
            const out = await renderVideo(f, { format: video.format, resolution: video.resolution, fps, quality: video.quality, bitrate: recommendedBitrate(g.width, g.height, fps, video.quality, video.format), encoder }, path, progress, () => cancelled.current);
            if (out) written.push(out);
          }
        } catch (error) {
          if (!cancelled.current) errors.push(`${f.name} : ${(error as Error)?.message || String(error)}`);
        }
      }
    } finally {
      setState({ exporting: false });
      engine.scheduleRender();
    }
    setPhase({ kind: 'done', written, errors, cancelled: cancelled.current });
    if (cancelled.current) toast('Export groupé interrompu.');
    else toast(errors.length ? `${written.length} fichier${written.length > 1 ? 's' : ''} exporté${written.length > 1 ? 's' : ''}, ${errors.length} erreur${errors.length > 1 ? 's' : ''}.` : `${written.length} fichier${written.length > 1 ? 's' : ''} exporté${written.length > 1 ? 's' : ''}.`, errors.length > 0);
  }

  const optionsOf = <T extends string>(list: readonly (readonly [T, string])[]) => list.map(([value, label]) => ({ value, label }));
  return (
    <Dialog open={open} onClose={close} id="batch-export-dialog" label="Exporter plusieurs médias" canClose={!busy}>
      <div className="dialog-heading"><div><h2>Exporter plusieurs médias</h2></div>
        <button type="button" className="icon-button" aria-label="Fermer" disabled={busy} onClick={close}><Icon name="x" /></button></div>
      {phase.kind === 'options' && (
        <>
          <p>Chaque média est exporté avec son propre étalonnage, ses effets, son cadrage et sa découpe.</p>
          <div className="batch-head">
            <Check id="batch-all" checked={selected.length === files.length} label={`Tout sélectionner · ${selected.length} / ${files.length}`}
              onChange={(v) => setState({ exportSelection: v ? files.map((f) => f.id) : [] })} />
          </div>
          <div className="batch-list" role="group" aria-label="Médias à exporter">
            {files.map((f: MediaFile) => (
              <button type="button" key={f.id} className={'batch-item' + (selection.includes(f.id) ? ' selected' : '')} role="checkbox" aria-checked={selection.includes(f.id)} onClick={() => toggle(f.id)} title={f.name}>
                {thumbs[f.id] ? <img src={thumbs[f.id]} alt="" draggable={false} /> : <span className="batch-placeholder"><Icon name={f.type === 'video' ? 'clapperboard' : 'image'} /></span>}
                <span className="batch-check"><Icon name="check" /></span>
                <span className="batch-name">{f.name}</span>
                <span className="batch-type">{f.type === 'video' ? 'VIDÉO' : 'PHOTO'}</span>
              </button>
            ))}
          </div>
          <div className="export-options batch-options">
            {photos > 0 && <>
              <h3 className="batch-section"><Icon name="image" /> Photos · {photos}</h3>
              <label>Format <Select id="batch-image-format" ariaLabel="Format des photos" value={image.format} options={imageFormats.map((f) => ({ value: f.value, label: f.label }))} onChange={(v) => setImage((s) => ({ ...s, format: v }))} /></label>
              <label>Taille <Select id="batch-image-size" ariaLabel="Taille des photos" value={image.size} options={optionsOf(sizes)} onChange={(v) => setImage((s) => ({ ...s, size: v }))} /></label>
            </>}
            {videos > 0 && <>
              <h3 className="batch-section"><Icon name="clapperboard" /> Vidéos · {videos}</h3>
              <label>Format <Select id="batch-video-format" ariaLabel="Format des vidéos" value={video.format} options={videoFormats.map((f) => ({ value: f.value, label: f.label }))} onChange={(v) => setVideo((s) => ({ ...s, format: v }))} /></label>
              <label>Résolution <Select id="batch-video-size" ariaLabel="Résolution des vidéos" value={video.resolution} options={optionsOf([['original', 'Originale'], ['2160', '4K · 2160p'], ['1080', '1080p'], ['720', '720p']] as const)} onChange={(v) => setVideo((s) => ({ ...s, resolution: v }))} /></label>
              <label>Images par seconde <Select id="batch-video-fps" ariaLabel="Images par seconde" value={video.fps} options={optionsOf([['source', 'Comme la source'], ['24', '24 ips'], ['25', '25 ips'], ['30', '30 ips'], ['60', '60 ips']] as const)} onChange={(v) => setVideo((s) => ({ ...s, fps: v }))} /></label>
              <label>Qualité <Select id="batch-video-quality" ariaLabel="Qualité des vidéos" value={video.quality} options={(Object.keys(qualityLabels) as Quality[]).map((q) => ({ value: q, label: qualityLabels[q] }))} onChange={(v) => setVideo((s) => ({ ...s, quality: v as Quality }))} /></label>
              <label>Rendu <Select id="batch-video-encoder" ariaLabel="Moteur d’encodage" value={video.encoder} options={[{ value: 'cpu', label: 'Processeur (CPU)' }, { value: 'gpu', label: 'Carte graphique (GPU) si disponible' }]} onChange={(v) => setVideo((s) => ({ ...s, encoder: v as EncoderKind }))} /></label>
            </>}
            <small>Les fichiers sont enregistrés dans le dossier choisi, suffixés « -LumiLooks ». Aucun fichier existant n’est remplacé.</small>
            {!platform.isTauri && <small className="export-warning"><Icon name="info" />L’export groupé est disponible dans l’application de bureau.</small>}
          </div>
          <div className="dialog-actions">
            <button type="button" className="button secondary" onClick={close}>Annuler</button>
            <button type="button" className="button primary" id="batch-confirm" disabled={!selected.length || !platform.isTauri} onClick={() => run()}><Icon name="export" /> Exporter {selected.length} média{selected.length > 1 ? 's' : ''}…</button>
          </div>
        </>
      )}
      {phase.kind === 'progress' && (
        <>
          <div className="export-progress" id="batch-progress">
            <div><span>Média {phase.index + 1} / {phase.count} · {phase.name}</span><b>{Math.round(((phase.index + phase.percent / 100) / phase.count) * 100)} %</b></div>
            <Progress value={((phase.index + phase.percent / 100) / phase.count) * 100} label="Progression de l’export groupé" />
            <small>{phase.label}{phase.detail ? ' · ' + phase.detail : ''}</small>
          </div>
          <div className="dialog-actions">
            <button type="button" className="button secondary" onClick={() => { cancelled.current = true; platform.exportCancel().catch(() => {}); }}>Arrêter l’export</button>
          </div>
        </>
      )}
      {phase.kind === 'done' && (
        <>
          <div className="export-success"><Icon name="circle-check" /><strong>{phase.written.length} fichier{phase.written.length > 1 ? 's' : ''} exporté{phase.written.length > 1 ? 's' : ''}{phase.cancelled ? ' avant l’arrêt' : ''}.</strong>
            {phase.written.length > 0 && <button type="button" className="button secondary" onClick={() => platform.revealFile(phase.written[phase.written.length - 1]).catch((e) => toast(String(e), true))}><Icon name="folder" /> Afficher le dossier</button>}
          </div>
          {phase.errors.length > 0 && <ul className="batch-errors">{phase.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          <div className="dialog-actions"><button type="button" className="button primary" onClick={() => setState({ dialog: null })}>Fermer</button></div>
        </>
      )}
    </Dialog>
  );
}
