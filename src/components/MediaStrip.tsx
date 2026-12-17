import { Icon } from './ui/Icon';
import { setState, useStore, writeStored } from '../state/store';
import * as actions from '../state/actions';
import { showBatchExport } from './BatchExportDialog';

export function MediaStrip() {
  const files = useStore((s) => s.files), activeId = useStore((s) => s.activeId), thumbs = useStore((s) => s.fileThumbs), collapsed = useStore((s) => s.mediaCollapsed);
  const toggle = () => { setState({ mediaCollapsed: !collapsed }); writeStored('lumilooks.mediaCollapsed', !collapsed); };
  return (
    <section className={'media-strip' + (collapsed ? ' collapsed' : '')} aria-label="Médias importés">
      <div className="strip-label">
        <button type="button" className="strip-toggle" id="toggle-media" aria-expanded={!collapsed} aria-controls="media-list"
          title={collapsed ? 'Afficher les médias' : 'Réduire les médias'} onClick={toggle}>
          <Icon name="folder" /><span>Médias <b id="media-count">{files.length}</b></span><Icon name={collapsed ? 'chevron-up' : 'chevron-down'} className="strip-chevron" />
        </button>
      </div>
      {!collapsed && (
        <div id="media-list" className="media-list">
          {files.map((f) => (
            <div key={f.id} className={'media-item' + (f.id === activeId ? ' selected' : '')}>
              <button data-media={f.id} aria-label={`Sélectionner ${f.name}`} aria-pressed={f.id === activeId} onClick={() => actions.attempt(() => actions.selectMedia(f.id))}>
                {thumbs[f.id] ? <img src={thumbs[f.id]} alt="" draggable={false} /> : <span className="media-placeholder"><Icon name={f.type === 'video' ? 'clapperboard' : 'image'} /></span>}
                <span className="media-type">{f.type === 'video' ? 'VIDÉO' : 'PHOTO'}</span>
              </button>
              <button className="remove-media" data-remove-media={f.id} aria-label={`Retirer ${f.name} du projet`} onClick={() => actions.removeMedia(f.id)}><Icon name="x" /></button>
              <span className="name" title={f.name}>{f.name}</span>
            </div>
          ))}
        </div>
      )}
      {collapsed && <div className="media-list-collapsed">{files.length} média{files.length > 1 ? 's' : ''} dans le projet</div>}
      <div className="strip-actions">
        {files.length > 1 && <button className="strip-batch" id="batch-export" title="Exporter plusieurs médias · Ctrl Maj E" onClick={showBatchExport}><Icon name="export" /><span>Tout exporter</span></button>}
        <button className="add-media" id="add-media" aria-label="Ajouter des médias" title="Ajouter des médias" onClick={() => actions.attempt(actions.importMedia)}><Icon name="plus" /></button>
      </div>
    </section>
  );
}
