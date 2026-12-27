import { activeFile, getState, setState } from '../state/store';
import { stopPlayback } from '../engine/engine';

/** Opens the export dialog with the active media, or every media, ticked. */
export function showExport(all = false) {
  const active = activeFile();
  if (!active || getState().exporting) return;
  stopPlayback();
  setState({ dialog: 'export', exportSelection: all ? getState().files.map((f) => f.id) : [active.id] });
}
