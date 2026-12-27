import { create } from 'zustand';
import * as platform from '../lib/platform';
import { saveProject } from './actions';
import { getState, toast } from './store';

/* The application asks for a new version by itself. The header shows a button only when there is one. */
const FIRST_CHECK = 6000, INTERVAL = 3 * 60 * 60 * 1000;
interface Updates { version: string | null; phase: 'idle' | 'downloading' | 'waiting'; percent: number | null }
export const useUpdates = create<Updates>(() => ({ version: null, phase: 'idle', percent: null }));
const pause = (duration: number) => new Promise((resolve) => setTimeout(resolve, duration));
let lastCheck = 0;

/** Silent by default: a failed check is tried again later and never disturbs the work in progress. */
export async function checkForUpdate(silent = true) {
  if (!platform.isTauri || useUpdates.getState().phase !== 'idle') return;
  lastCheck = Date.now();
  try {
    const found = await platform.checkUpdate();
    if (useUpdates.getState().phase !== 'idle') return;
    useUpdates.setState({ version: found?.version || null });
    if (silent) return;
    if (found) await installUpdate(); else toast('LumiLooks est à jour.');
  } catch (error) {
    if (!silent) toast(String(error), true);
  }
}

/** Downloads, waits for the end of an export, keeps the project safe, then installs and reopens the application. */
export async function installUpdate() {
  const { version, phase } = useUpdates.getState();
  if (!version || phase !== 'idle') return;
  if (!(await platform.askConfirm('LumiLooks va se fermer, se mettre à jour, puis se rouvrir.', `Installer la version ${version}`, 'Mettre à jour', 'Plus tard'))) return;
  if (useUpdates.getState().phase !== 'idle') return;
  useUpdates.setState({ phase: 'downloading', percent: null });
  try {
    await platform.downloadUpdate();
    useUpdates.setState({ phase: 'waiting' });
    while (getState().exporting || document.querySelector('.ll-dialog[data-open]')) await pause(400);
    if (getState().dirty && getState().files.length) {
      if (!(await platform.askConfirm('Le projet contient des modifications non enregistrées.', 'Mise à jour prête', 'Enregistrer et installer', 'Plus tard'))) return;
      await saveProject();
      if (getState().dirty) return;
    }
    // On Windows the application closes before this call returns.
    await platform.installUpdate();
  } catch (error) {
    toast(String(error), true);
  } finally {
    useUpdates.setState({ phase: 'idle', percent: null });
  }
}

export function watchUpdates() {
  if (!platform.isTauri) return () => {};
  let stop = () => {}, live = true;
  platform.onUpdateProgress((percent) => useUpdates.setState({ percent })).then((unlisten) => { if (live) stop = unlisten; else unlisten(); });
  const first = setTimeout(checkForUpdate, FIRST_CHECK), timer = setInterval(checkForUpdate, INTERVAL);
  // A computer that slept all night missed the interval.
  const focus = () => { if (lastCheck && Date.now() - lastCheck > INTERVAL) void checkForUpdate(); };
  window.addEventListener('focus', focus);
  return () => { live = false; stop(); clearTimeout(first); clearInterval(timer); window.removeEventListener('focus', focus); };
}
