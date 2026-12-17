import { useEffect, useRef } from 'react';
import { Icon, type IconName } from './ui/Icon';
import { Check, NumberField, Select, Slider } from './ui/controls';
import { useActive, useStore, setState, updateActive, type MediaFile, type Tab } from '../state/store';
import * as actions from '../state/actions';
import { defaults, hslBands, curveChannels } from '../lib/color';
import { geometry } from '../lib/geometry';
import { attachHistogram, drawHistogram } from '../engine/engine';

const tabs: [Tab, string, IconName][] = [
  ['light', 'Lumière', 'sun'], ['color', 'Couleur', 'droplets'], ['mixer', 'Mélangeur', 'mixer'], ['curves', 'Courbes', 'curve'],
  ['wheels', 'Colorimétrie', 'paintbrush'], ['lens', 'Détails', 'focus'], ['optics', 'Effets', 'lens'], ['film', 'Pellicule', 'film'], ['crop', 'Cadrage', 'crop'],
];
const titles: Record<Tab, string> = { light: 'Lumière', color: 'Couleur', mixer: 'Mélangeur de couleurs', curves: 'Courbes de tonalité', wheels: 'Colorimétrie', lens: 'Détails & optique', optics: 'Effets d’objectif', film: 'Pellicule & LUT', crop: 'Cadrage' };

function Adjust({ file, k, label, min = -100, max = 100, step = 1, className = '' }: { file: MediaFile; k: string; label: string; min?: number; max?: number; step?: number; className?: string }) {
  const value = file.settings[k] ?? defaults[k];
  return (
    <div className={`slider-control ${k} ${className}`}>
      <label className="slider-label"><span>{label}</span>
        <NumberField min={min} max={max} step={step} value={value} ariaLabel={`Valeur ${label}`} onChange={(v) => { actions.setSetting(k, v); actions.commit(); }} />
      </label>
      <Slider id={`setting-${k}`} min={min} max={max} step={step} value={value} ariaLabel={label} onChange={(v) => actions.setSetting(k, v)} onCommit={actions.commit}
        onReset={() => { actions.setSetting(k, defaults[k]); actions.commit(); }} />
    </div>
  );
}

/**
 * Colour circle (same control as « Colorimétrie »): the angle sets the hue, the distance from the centre the strength.
 * Used for every colour setting instead of a hue slider.
 */
function HueWheel({ file, hueKey, amountKey, name, amountLabel = 'Force', id }: { file: MediaFile; hueKey: string; amountKey: string; name: string; amountLabel?: string; id?: string }) {
  const h = file.settings[hueKey] ?? defaults[hueKey], a = file.settings[amountKey] ?? defaults[amountKey];
  const move = (event: { clientX: number; clientY: number }, rect: DOMRect) => {
    const x = event.clientX - (rect.left + rect.width / 2), y = rect.top + rect.height / 2 - event.clientY;
    actions.setSettings({ [hueKey]: Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360), [amountKey]: Math.min(100, Math.round((Math.hypot(x, y) / (rect.width * 0.43)) * 100)) });
  };
  return (
    <div className="wheel-row" id={id}>
      <div className="color-wheel" data-wheel={hueKey} tabIndex={0} role="slider" aria-label={`Teinte ${name}`} aria-valuemin={0} aria-valuemax={360} aria-valuenow={h}
        aria-valuetext={`Teinte ${h}°, ${amountLabel.toLowerCase()} ${a}`} title="Glissez pour choisir la teinte (angle) et la force (distance). Double-clic : remettre à zéro."
        onPointerDown={(event) => {
          event.preventDefault();
          const el = event.currentTarget, rect = el.getBoundingClientRect();
          el.setPointerCapture(event.pointerId); move(event, rect);
          const pm = (e: PointerEvent) => move(e, rect);
          const up = () => { el.removeEventListener('pointermove', pm); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); actions.commit(); };
          el.addEventListener('pointermove', pm); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        }}
        onDoubleClick={() => { actions.setSetting(amountKey, 0); actions.commit(); }}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') actions.setSetting(hueKey, (h + (event.key === 'ArrowRight' ? 5 : 355)) % 360);
          else actions.setSetting(amountKey, Math.max(0, Math.min(100, a + (event.key === 'ArrowUp' ? 5 : -5))));
          actions.commit();
        }}>
        <span className="wheel-handle" style={{ left: `${50 + Math.cos((h * Math.PI) / 180) * a * 0.43}%`, top: `${50 - Math.sin((h * Math.PI) / 180) * a * 0.43}%` }} />
      </div>
      <div className="wheel-info">
        <strong>{name}</strong>
        <label>Teinte <NumberField min={0} max={360} value={h} ariaLabel={`Teinte ${name.toLowerCase()}`} onChange={(v) => { actions.setSetting(hueKey, v); actions.commit(); }} /></label>
        <label>{amountLabel} <NumberField min={0} max={100} value={a} ariaLabel={`${amountLabel} ${name.toLowerCase()}`} onChange={(v) => { actions.setSetting(amountKey, v); actions.commit(); }} /></label>
      </div>
    </div>
  );
}

/** White balance circle: horizontal = temperature (blue ↔ amber), vertical = tint (green ↔ magenta). */
function BalanceWheel({ file }: { file: MediaFile }) {
  const t = file.settings.temperature, n = file.settings.tint;
  const len = Math.hypot(t, n), k = len > 100 ? 100 / len : 1;
  const move = (event: { clientX: number; clientY: number }, rect: DOMRect) => {
    let x = (event.clientX - (rect.left + rect.width / 2)) / (rect.width * 0.43), y = (rect.top + rect.height / 2 - event.clientY) / (rect.height * 0.43);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    actions.setSettings({ temperature: Math.round(x * 100), tint: Math.round(y * 100) });
  };
  return (
    <div className="wheel-row" id="balance-wheel">
      <div className="color-wheel balance-wheel" tabIndex={0} role="slider" aria-label="Balance des blancs" aria-valuemin={-100} aria-valuemax={100} aria-valuenow={t}
        aria-valuetext={`Température ${t}, teinte ${n}`} title="Horizontal : température (froid ↔ chaud). Vertical : teinte (vert ↔ magenta). Double-clic : neutre."
        onPointerDown={(event) => {
          event.preventDefault();
          const el = event.currentTarget, rect = el.getBoundingClientRect();
          el.setPointerCapture(event.pointerId); move(event, rect);
          const pm = (e: PointerEvent) => move(e, rect);
          const up = () => { el.removeEventListener('pointermove', pm); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); actions.commit(); };
          el.addEventListener('pointermove', pm); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        }}
        onDoubleClick={() => { actions.setSettings({ temperature: 0, tint: 0 }); actions.commit(); }}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          const step = event.shiftKey ? 10 : 2;
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') actions.setSetting('temperature', Math.max(-100, Math.min(100, t + (event.key === 'ArrowRight' ? step : -step))));
          else actions.setSetting('tint', Math.max(-100, Math.min(100, n + (event.key === 'ArrowUp' ? step : -step))));
          actions.commit();
        }}>
        <span className="wheel-handle" style={{ left: `${50 + t * k * 0.43}%`, top: `${50 - n * k * 0.43}%` }} />
      </div>
      <div className="wheel-info">
        <strong>Balance des blancs</strong>
        <label>Température <NumberField min={-100} max={100} value={t} ariaLabel="Valeur Température" onChange={(v) => { actions.setSetting('temperature', v); actions.commit(); }} /></label>
        <label>Teinte <NumberField min={-100} max={100} value={n} ariaLabel="Valeur Teinte" onChange={(v) => { actions.setSetting('tint', v); actions.commit(); }} /></label>
      </div>
    </div>
  );
}

function Wheels({ file }: { file: MediaFile }) {
  return (
    <>
      <p className="control-tip">Teintez séparément les ombres, les tons moyens et les hautes lumières.</p>
      {([['shadow', 'Ombres'], ['mid', 'Tons moyens'], ['high', 'Hautes lumières']] as const).map(([key, name]) => (
        <HueWheel key={key} file={file} hueKey={key + 'Hue'} amountKey={key + 'Amount'} name={name} />
      ))}
    </>
  );
}

function Curves({ file }: { file: MediaFile }) {
  const channel = useStore((s) => s.curveChannel), plot = useRef<HTMLDivElement>(null);
  const names: Record<string, string> = { Master: 'RVB', Red: 'Rouge', Green: 'Vert', Blue: 'Bleu' };
  const points = (['Low', 'Mid', 'High'] as const).map((point, i) => {
    const key = 'curve' + channel + point, value = file.settings[key], x = (i + 1) * 25, y = 100 - (x + value / 4);
    return { key, value, x, y, i };
  });
  const d = [[0, 100], ...points.map((p) => [p.x, p.y]), [100, 0]].map(([x, y], i) => (i ? 'L' : 'M') + x + ' ' + y).join('');
  return (
    <>
      <div className="curve-channels" role="group" aria-label="Canal de la courbe">
        {curveChannels.map((c) => <button key={c} data-curve-channel={c} aria-pressed={c === channel} onClick={() => setState({ curveChannel: c })}>{names[c]}</button>)}
      </div>
      <p className="control-tip">Déplacez les points verticalement. Double-cliquez pour les rétablir.</p>
      <div className="curve-plot" id="curve-plot" ref={plot} style={{ ['--curve-color' as string]: ({ Red: '#df6b76', Green: '#76b68c', Blue: '#729bd7' } as Record<string, string>)[channel] || 'var(--site-accent)' }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="curve-grid" fill="none" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100" /><path className="curve-guide" d="M0 100L100 0" /><path className="curve-line" id="curve-line" d={d} />
        </svg>
        {points.map((p) => (
          <button key={p.key} className="curve-handle" data-curve-key={p.key} role="slider" aria-orientation="vertical" aria-valuemin={-100} aria-valuemax={100} aria-valuenow={p.value}
            aria-label={`Courbe ${names[channel]}, ${['basses lumières', 'tons moyens', 'hautes lumières'][p.i]}`} style={{ left: p.x + '%', top: p.y + '%' }}
            onPointerDown={(event) => {
              event.preventDefault(); event.currentTarget.focus();
              const el = event.currentTarget, rect = plot.current!.getBoundingClientRect();
              el.setPointerCapture(event.pointerId);
              const move = (e: { clientY: number }) => actions.setSetting(p.key, Math.max(-100, Math.min(100, Math.round((1 - (e.clientY - rect.top) / rect.height - (p.i + 1) / 4) * 400))));
              move(event);
              const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); actions.commit(); };
              el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
            }}
            onDoubleClick={() => { actions.setSetting(p.key, 0); actions.commit(); }}
            onKeyDown={(event) => {
              if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault(); event.stopPropagation();
              const step = event.shiftKey ? 10 : 1, value = event.key === 'Home' ? -100 : event.key === 'End' ? 100 : p.value + (['ArrowUp', 'ArrowRight'].includes(event.key) ? step : -step);
              actions.setSetting(p.key, Math.max(-100, Math.min(100, value))); actions.commit();
            }} />
        ))}
      </div>
      <Adjust file={file} k={`curve${channel}Low`} label="Basses lumières" />
      <Adjust file={file} k={`curve${channel}Mid`} label="Tons moyens" />
      <Adjust file={file} k={`curve${channel}High`} label="Hautes lumières" />
    </>
  );
}

/** A titled group of settings with its own eye toggle: hidden effects keep their values but are not applied (preview and export). */
function OpticsSection({ file, icon, title, tip, active, toggle, children }: { file: MediaFile; icon: IconName; title: string; tip?: string; active: boolean; toggle: string; children: React.ReactNode }) {
  const visible = (file.settings[toggle] ?? 1) >= 0.5;
  return (
    <section className={'optics-section' + (active && visible ? ' active' : '') + (visible ? '' : ' hidden-effect')} data-effect={toggle}>
      <h4 className="control-section-title"><Icon name={icon} />{title}
        {active && <small>{visible ? 'Actif' : 'Masqué'}</small>}
        <button type="button" className={'effect-eye' + (visible ? '' : ' off')} data-effect-toggle={toggle} aria-pressed={visible}
          aria-label={`${visible ? 'Masquer' : 'Afficher'} l’effet ${title}`} title={visible ? 'Masquer cet effet (ses réglages sont conservés)' : 'Afficher cet effet'}
          onClick={() => { actions.setSetting(toggle, visible ? 0 : 1); actions.commit(); }}>
          <Icon name={visible ? 'eye' : 'eye-off'} />
        </button>
      </h4>
      {tip && <p className="control-tip">{tip}</p>}
      <div className="optics-body">{children}</div>
    </section>
  );
}

function MotionBlur({ file }: { file: MediaFile }) {
  const s = file.settings, showVectors = useStore((st) => st.showVectors);
  const presets: [string, Record<string, number>][] = [
    ['Obturateur 180°', { mblurAmount: 50 }], ['360°', { mblurAmount: 100 }], ['Rapide', { mblurAmount: 50, mblurQuality: 25, mblurPrecision: 25 }],
    ['Haute qualité', { mblurAmount: 50, mblurQuality: 90, mblurPrecision: 85, mblurSmoothness: 65 }], ['Exagéré', { mblurAmount: 180, mblurMaxDisplacement: 85 }],
  ];
  return (
    <OpticsSection file={file} icon="motion" title="Flou de mouvement (RSMB)" toggle="mblurOn" active={s.mblurAmount > 0}
      tip="Comme RSMB : le mouvement de chaque pixel est mesuré entre les images voisines (flux optique), puis l’image est floutée le long de ces vecteurs, comme avec un obturateur plus lent.">
      {file.type === 'image' && <p className="effect-explainer">Ce flou mesure le mouvement entre deux images successives : il s’applique aux vidéos, pas aux photos.</p>}
      <div className="effect-presets" role="group" aria-label="Préréglages du flou de mouvement">
        {presets.map(([label, values]) => <button type="button" key={label} className="chip" onClick={() => { actions.setSettings(values); actions.commit(); }}>{label}</button>)}
      </div>
      <Adjust file={file} k="mblurAmount" label="Quantité de flou" min={0} max={200} />
      <p className="control-tip mblur-shutter">Obturateur équivalent : {Math.round((s.mblurAmount / 100) * 360)}° · 100 = image entière (360°)</p>
      <Adjust file={file} k="mblurQuality" label="Qualité du flou (échantillons)" min={0} max={100} />
      <Adjust file={file} k="mblurPrecision" label="Précision des vecteurs" min={0} max={100} />
      <Adjust file={file} k="mblurSmoothness" label="Lissage des vecteurs" min={0} max={100} />
      <Adjust file={file} k="mblurMaxDisplacement" label="Déplacement maximal" min={0} max={100} />
      <Adjust file={file} k="mblurThreshold" label="Seuil de mouvement" min={0} max={100} />
      <Adjust file={file} k="mblurSeparation" label="Séparation premier plan / fond" min={0} max={100} />
      <Check id="show-vectors" checked={showVectors} label="Afficher les vecteurs de mouvement (aperçu)" onChange={(v) => setState({ showVectors: v })} />
      <p className="control-tip">Précision et déplacement règlent l’analyse ; lissage et séparation évitent les bavures sur les contours. Couleur des vecteurs = direction, intensité = vitesse.</p>
    </OpticsSection>
  );
}

function Optics({ file }: { file: MediaFile }) {
  const s = file.settings;
  return (
    <>
      <p className="control-tip">Des effets d’objectif inspirés de Magic Bullet Looks, appliqués à l’aperçu et à l’export. L’œil affiche ou masque chaque effet.</p>
      <MotionBlur file={file} />
      <div className="control-divider" />
      <OpticsSection file={file} icon="haze" title="Haze / Flare" toggle="hazeOn" tip="Un voile lumineux venu d’une source hors champ : il adoucit le contraste et colore la lumière." active={s.hazeAmount > 0}>
        <HueWheel file={file} hueKey="hazeHue" amountKey="hazeAmount" name="Couleur du voile" amountLabel="Intensité" id="haze-wheel" />
        <Adjust file={file} k="hazeSize" label="Étendue" min={0} max={100} />
        <Adjust file={file} k="hazeX" label="Position horizontale" min={0} max={100} />
        <Adjust file={file} k="hazeY" label="Position verticale" min={0} max={100} />
      </OpticsSection>
      <div className="control-divider" />
      <OpticsSection file={file} icon="flare" title="Flare anamorphique" toggle="flareOn" tip="Des traînées horizontales naissent des hautes lumières, comme avec un objectif anamorphique." active={s.flareAmount > 0}>
        <HueWheel file={file} hueKey="flareHue" amountKey="flareAmount" name="Couleur du flare" amountLabel="Intensité" id="flare-wheel" />
        <Adjust file={file} k="flareThreshold" label="Seuil des hautes lumières" min={0} max={100} />
        <Adjust file={file} k="flareLength" label="Longueur des traînées" min={0} max={100} />
      </OpticsSection>
      <div className="control-divider" />
      <OpticsSection file={file} icon="aberration" title="Aberration chromatique" toggle="aberrationOn" tip="Décale les canaux rouge et bleu vers les bords de l’image. Les valeurs négatives inversent les franges." active={s.aberration !== 0}>
        <Adjust file={file} k="aberration" label="Aberration" />
      </OpticsSection>
      <div className="control-divider" />
      <OpticsSection file={file} icon="distortion" title="Distorsion de l’objectif" toggle="distortionOn" tip="Positif : barillet (image bombée), recadré automatiquement. Négatif : coussinet." active={s.distortion !== 0}>
        <Adjust file={file} k="distortion" label="Distorsion" />
      </OpticsSection>
      <div className="control-divider" />
      <OpticsSection file={file} icon="diffusion" title="Diffusion optique" toggle="diffusionOn" tip="Un halo doux autour des hautes lumières, façon filtre Pro-Mist : peau adoucie, contraste plus tendre." active={s.diffusionAmount > 0}>
        <Adjust file={file} k="diffusionAmount" label="Intensité de la diffusion" min={0} max={100} />
        <Adjust file={file} k="diffusionSize" label="Taille du halo" min={0} max={100} />
        <Adjust file={file} k="diffusionThreshold" label="Hautes lumières seulement" min={0} max={100} />
      </OpticsSection>
    </>
  );
}

function Crop({ file }: { file: MediaFile }) {
  const g = file.width ? geometry(file.width, file.height, file.rotation, file.aspect) : null;
  return (
    <>
      <label className="select-control">Format
        <Select id="aspect" ariaLabel="Format du cadrage" value={file.aspect} onChange={(v) => { updateActive({ aspect: v as MediaFile['aspect'] }); actions.commit(); }}
          options={[['original', 'Format original'], ['16:9', 'Paysage · 16:9'], ['9:16', 'Vertical · 9:16'], ['1:1', 'Carré · 1:1'], ['4:5', 'Portrait · 4:5'], ['4:3', 'Photo · 4:3']].map(([value, label]) => ({ value, label }))} />
      </label>
      <div className="rotation-controls">
        <button className="button secondary" id="rotate-left" onClick={() => actions.rotate(-1)}><Icon name="rotate-ccw" /> −90°</button>
        <button className="button secondary" id="rotate-right" onClick={() => actions.rotate(1)}><Icon name="rotate-cw" /> +90°</button>
      </div>
      <div className="flip-controls">
        <button className="button secondary" id="flip-horizontal" aria-pressed={file.settings.flipHorizontal >= 0.5} onClick={() => { actions.setSetting('flipHorizontal', file.settings.flipHorizontal >= 0.5 ? 0 : 1); actions.commit(); }}><Icon name="flip-horizontal" /> Miroir H</button>
        <button className="button secondary" id="flip-vertical" aria-pressed={file.settings.flipVertical >= 0.5} onClick={() => { actions.setSetting('flipVertical', file.settings.flipVertical >= 0.5 ? 0 : 1); actions.commit(); }}><Icon name="flip-vertical" /> Miroir V</button>
      </div>
      <p className="control-tip">Le recadrage conserve les proportions. Le zoom de consultation ne modifie pas le fichier exporté.</p>
      {g && <div className="effect-explainer" id="crop-size">Sortie : {g.width} × {g.height} px · Rotation : {file.rotation * 90}°</div>}
    </>
  );
}

function Histogram() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { attachHistogram(ref.current); drawHistogram(); return () => attachHistogram(null); }, []);
  return (
    <section className="histogram-panel">
      <div><span>HISTOGRAMME RVB</span><span className="live-dot" /></div>
      <canvas id="histogram" ref={ref} width={560} height={130} role="img" aria-label="Histogramme des couleurs de l’image" />
      <div className="histogram-scale"><span>0</span><span>64</span><span>128</span><span>192</span><span>255</span></div>
    </section>
  );
}

export function ControlsPanel() {
  const file = useActive(), tab = useStore((s) => s.tab), collapsed = useStore((s) => s.rightCollapsed), hslBand = useStore((s) => s.hslBand);
  if (collapsed) return (
    <aside className="controls-panel collapsed" aria-label="Réglages (réduit)">
      <button className="icon-button rail-toggle" id="expand-right" aria-label="Afficher les réglages" title="Afficher les réglages" onClick={actions.toggleRight}><Icon name="expand-right" /></button>
      <span className="rail-label">Réglages</span>
    </aside>
  );
  if (!file) return null;
  const title = titles[tab], band = hslBands.find((b) => b.id === hslBand) || hslBands[0];
  return (
    <aside className="controls-panel" aria-label="Réglages">
      <div className="controls-heading">
        <button className="icon-button" id="collapse-right" aria-label="Réduire le panneau des réglages" title="Réduire le panneau des réglages" onClick={actions.toggleRight}><Icon name="collapse-right" /></button>
        <div><h2>Réglages</h2></div>
        <button className="icon-button" id="reset" aria-label="Réinitialiser tous les réglages" title="Réinitialiser les réglages" onClick={actions.resetAll}><Icon name="reset" /></button>
      </div>
      <div className="intensity-control">
        <label htmlFor="intensity">Intensité du look <output id="intensity-value">{file.settings.intensity} <span>%</span></output></label>
        <Slider id="intensity" min={0} max={100} value={file.settings.intensity} ariaLabel="Intensité du look" onChange={actions.setIntensity} onCommit={actions.commit} onReset={() => { actions.setIntensity(100); actions.commit(); }} />
      </div>
      <div className="control-tabs" role="group" aria-label="Outils de réglage">
        {tabs.map(([key, label, icon]) => (
          <button key={key} className={tab === key ? 'active' : ''} data-tab={key} aria-pressed={tab === key} aria-label={label} title={label} onClick={() => actions.activateTab(key)}>
            <Icon name={icon} /><span>{label}</span>
          </button>
        ))}
      </div>
      <div className="controls-scroll" id="controls-scroll">
        <div className="panel-title"><h3>{title}</h3><button id="reset-panel" title="Réinitialiser cet outil" aria-label={`Réinitialiser ${title}`} onClick={() => actions.resetPanel(tab)}><Icon name="reset" /></button></div>
        {tab === 'light' && <>
          <div className="panel-tools"><button className="button secondary" id="auto-exposure" onClick={() => actions.autoAdjust('exposure')}><Icon name="sun" />Exposition auto</button></div>
          <Adjust file={file} k="exposure" label="Exposition" min={-4} max={4} step={0.01} />
          <Adjust file={file} k="brightness" label="Luminosité" /><Adjust file={file} k="contrast" label="Contraste" />
          <Adjust file={file} k="highlights" label="Hautes lumières" /><Adjust file={file} k="shadows" label="Ombres" />
          <Adjust file={file} k="whites" label="Blancs" /><Adjust file={file} k="blacks" label="Noirs" />
          <Adjust file={file} k="gamma" label="Tons moyens" /><Adjust file={file} k="fade" label="Noirs délavés" min={0} max={100} />
        </>}
        {tab === 'color' && <>
          <div className="panel-tools"><button className="button secondary" id="auto-balance" onClick={() => actions.autoAdjust('balance')}><Icon name="thermometer" />Balance auto</button></div>
          <BalanceWheel file={file} />
          <Adjust file={file} k="vibrance" label="Vibrance" /><Adjust file={file} k="saturation" label="Saturation" />
          <Adjust file={file} k="hueShift" label="Rotation de teinte" min={-180} max={180} /><Adjust file={file} k="dehaze" label="Correction du voile" />
          <div className="control-divider" /><p className="control-tip">Balance des canaux</p>
          <Adjust file={file} k="redGain" label="Gain rouge" /><Adjust file={file} k="greenGain" label="Gain vert" /><Adjust file={file} k="blueGain" label="Gain bleu" />
        </>}
        {tab === 'mixer' && <>
          <p className="control-tip">Ajustez une plage de couleur sans modifier les autres.</p>
          <div className="hsl-bands" role="group" aria-label="Plages de couleur">
            {hslBands.map((b) => <button key={b.id} className="hsl-band" data-hsl-band={b.id} style={{ ['--swatch' as string]: b.color }} aria-label={b.name} title={b.name} aria-pressed={band.id === b.id} onClick={() => setState({ hslBand: b.id })} />)}
          </div>
          <p className="control-tip">{band.name}</p>
          <Adjust file={file} k={`hsl${band.id}H`} label={`Teinte des ${band.name.toLowerCase()}`} min={-45} max={45} />
          <Adjust file={file} k={`hsl${band.id}S`} label={`Saturation des ${band.name.toLowerCase()}`} />
          <Adjust file={file} k={`hsl${band.id}L`} label={`Luminance des ${band.name.toLowerCase()}`} />
        </>}
        {tab === 'curves' && <Curves file={file} />}
        {tab === 'wheels' && <Wheels file={file} />}
        {tab === 'lens' && <>
          <OpticsSection file={file} icon="focus" title="Netteté & texture" toggle="detailOn" active={file.settings.sharpness > 0 || file.settings.clarity !== 0 || file.settings.texture !== 0 || file.settings.denoise > 0}
            tip="La réduction du bruit lisse les zones uniformes en préservant les contours marqués.">
            <Adjust file={file} k="sharpness" label="Netteté" min={0} max={100} /><Adjust file={file} k="clarity" label="Clarté" />
            <Adjust file={file} k="texture" label="Texture" /><Adjust file={file} k="denoise" label="Réduction du bruit" min={0} max={100} />
          </OpticsSection>
          <div className="control-divider" />
          <OpticsSection file={file} icon="sparkle" title="Diffusion lumineuse" toggle="glowOn" active={file.settings.glow > 0}>
            <Adjust file={file} k="glow" label="Diffusion lumineuse" min={0} max={100} /><Adjust file={file} k="glowRadius" label="Rayon de diffusion" min={0} max={100} />
          </OpticsSection>
          <div className="control-divider" />
          <OpticsSection file={file} icon="target" title="Vignettage" toggle="vignetteOn" active={file.settings.vignette > 0}>
            <Adjust file={file} k="vignette" label="Vignettage" min={0} max={100} /><Adjust file={file} k="vignetteMidpoint" label="Taille du vignettage" min={0} max={100} />
            <Adjust file={file} k="vignetteSoftness" label="Progressivité" min={0} max={100} /><Adjust file={file} k="vignetteRoundness" label="Forme du vignettage" min={0} max={100} />
          </OpticsSection>
        </>}
        {tab === 'optics' && <Optics file={file} />}
        {tab === 'film' && <>
          <OpticsSection file={file} icon="film" title="Grain argentique" toggle="grainOn" active={file.settings.grain > 0}>
            <Adjust file={file} k="grain" label="Grain de pellicule" min={0} max={100} /><Adjust file={file} k="grainSize" label="Taille du grain" min={0} max={100} />
            <Adjust file={file} k="grainColor" label="Couleur du grain" min={0} max={100} />
          </OpticsSection>
          <div className="control-divider" />
          {file.lut ? (
            <div className="lut-name"><Icon name="file-image" /><span>{file.lutName}</span><button className="icon-button" id="remove-lut" aria-label="Retirer la LUT" onClick={actions.removeLut}><Icon name="x" /></button></div>
          ) : (
            <div className="lut-box"><Icon name="upload" /><strong>LUT 3D ou correction</strong><p>Importez un fichier .cube ou .lumilook. Un .cube exporté par LumiLooks restaure tous vos réglages.</p>
              <button className="button secondary" onClick={() => actions.attempt(actions.importCorrection)}><Icon name="upload" /> Importer…</button></div>
          )}
        </>}
        {tab === 'crop' && <Crop file={file} />}
      </div>
      <Histogram />
    </aside>
  );
}
