import { Icon, type IconName } from './ui/Icon';
import { useActive, useStore, type MediaFile, type Tab } from '../state/store';
import * as actions from '../state/actions';
import { allPresets } from '../engine/engine';
import { defaults, effectToggles, effectiveSettings, groups, type GroupKey, type Settings } from '../lib/color';

const count = (n: number, word: string) => (n ? `${n} ${word}${n > 1 ? 's' : ''}` : '');
const used = (s: Settings, keys: string[]) => keys.filter((k) => s[k] !== defaults[k]).length;

/** What each block currently does, in one or two words. Empty when the block changes nothing. */
function activity(f: MediaFile): Record<Exclude<GroupKey, 'crop'>, string> {
  const s = effectiveSettings(f.settings);
  const wheels = [['shadowAmount', 'Ombres'], ['midAmount', 'Tons'], ['highAmount', 'Lumières']].filter(([k]) => s[k] > 0).map(([, name]) => name);
  return {
    color: count(used(s, groups.color.filter((k) => !(k in effectToggles))), 'réglage'),
    wheels: wheels.join(' · '),
    lens: count(used(s, ['sharpness', 'clarity', 'texture', 'denoise', 'glow', 'vignette']), 'effet'),
    optics: count(used(s, ['mblurAmount', 'hazeAmount', 'flareAmount', 'aberration', 'distortion', 'diffusionAmount']), 'effet'),
    film: s.grain > 0 ? `Grain ${Math.round(s.grain)}` : '',
    lut: f.lut ? f.lutName || 'Personnalisée' : '',
  };
}

const nodes: { key: Exclude<GroupKey, 'crop'>; name: string; icon: IconName; target: Tab; tabs: Tab[] }[] = [
  { key: 'color', name: 'Couleur', icon: 'sliders', target: 'light', tabs: ['light', 'color', 'mixer', 'curves'] },
  { key: 'wheels', name: 'Colorimétrie', icon: 'palette', target: 'wheels', tabs: ['wheels'] },
  { key: 'lens', name: 'Détails', icon: 'focus', target: 'lens', tabs: ['lens'] },
  { key: 'optics', name: 'Objectif', icon: 'lens', target: 'optics', tabs: ['optics'] },
  { key: 'film', name: 'Pellicule', icon: 'film', target: 'film', tabs: ['film'] },
  { key: 'lut', name: 'LUT 3D', icon: 'layers', target: 'film', tabs: [] },
];

export function ChainPanel() {
  const f = useActive(), tab = useStore((s) => s.tab), visible = useStore((s) => s.chainVisible);
  const source = useStore((s) => (s.activeId ? s.fileThumbs[s.activeId] : undefined)), looks = useStore((s) => s.lookThumbs);
  useStore((s) => s.bundled.length + s.customLooks.length);
  if (!f) return null;
  const preset = allPresets().find((p) => p.id === f.preset), state = activity(f), result = (f.preset && looks[f.preset]) || source;
  return (
    <section className={'chain-panel' + (visible ? '' : ' collapsed')} id="chain-panel" aria-label="Chaîne d’effets">
      <div className="chain-heading">
        <h2><Icon name="workflow" />Chaîne d’effets</h2>
        {visible && (
          <div className="chain-actions" id="chain-actions" role="group" aria-label="Correction">
            <button id="import-correction" title="Importer une correction .cube ou .lumilook" onClick={() => actions.attempt(actions.importCorrection)}><Icon name="upload" />Importer</button>
            <button id="export-cube" title="Exporter une LUT 3D universelle. Réimportée dans LumiLooks, elle restaure tous les réglages." onClick={() => actions.attempt(() => actions.exportCorrection('cube'))}><Icon name="download" />.cube</button>
            <button id="export-lumilook" title="Exporter les réglages LumiLooks" onClick={() => actions.attempt(() => actions.exportCorrection('lumilook'))}><Icon name="download" />.lumilook</button>
          </div>
        )}
        <button className="icon-button chain-collapse" id="toggle-chain" aria-expanded={visible} aria-label={visible ? 'Réduire la chaîne d’effets' : 'Développer la chaîne d’effets'} title={visible ? 'Réduire' : 'Développer'} onClick={() => actions.setChainVisible(!visible)}>
          <Icon name={visible ? 'chevron-down' : 'chevron-up'} />
        </button>
      </div>
      {visible && (
        <div className="effect-chain" id="effect-chain">
          <div className="chain-end" title="Média d’origine">
            {source ? <img src={source} alt="" draggable={false} /> : <Icon name={f.type === 'video' ? 'clapperboard' : 'image'} />}
            <span>Source</span>
          </div>
          {nodes.map(({ key, name, icon, target, tabs }) => {
            const on = f.enabled[key] !== false, detail = state[key];
            return (
              <div key={key} className={'effect-node' + (tabs.includes(tab) ? ' selected' : '') + (on ? '' : ' disabled') + (detail ? ' in-use' : '')} data-node={key}>
                <button className="node-main" aria-label={`Régler ${name}`} aria-pressed={tabs.includes(tab)} onClick={() => actions.activateTab(target)}>
                  <Icon name={icon} />
                  <span><b>{name}</b>{detail && <small title={detail}>{detail}</small>}</span>
                </button>
                <button className="node-toggle" role="switch" data-toggle={key} aria-label={name} title={on ? `Désactiver ${name}` : `Activer ${name}`} aria-checked={on} onClick={() => actions.toggleGroup(key)}><span /></button>
              </div>
            );
          })}
          <div className={'chain-end result' + (Object.values(state).some(Boolean) ? ' in-use' : '')} title={preset?.name || 'Original'}>
            {result ? <img src={result} alt="" draggable={false} /> : <Icon name="sparkle" />}
            <span>{preset?.name || 'Original'}</span>
          </div>
        </div>
      )}
    </section>
  );
}
