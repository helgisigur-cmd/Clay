import { render } from 'preact';
import { Clay } from './core/clay';
import { DeviceLibrary, loadAutosave, requestPersistentStorage } from './core/storage';
import { App } from './ui/App';
import './ui/styles.css';

declare global {
  interface Window {
    /** The command layer, for scripts and for Claude: clay.run('help') lists the commands. */
    clay: Clay;
  }
}

/**
 * How many triangles this device can sculpt smoothly. The doc's budgets:
 * tablets about 500,000, recent phones 200,000, older phones 80,000.
 */
function deviceTriangleCap(): number {
  const shortSide = Math.min(window.screen.width, window.screen.height);
  const phone = navigator.maxTouchPoints > 0 && shortSide < 600;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const cores = navigator.hardwareConcurrency || 4;
  if (phone && (memory <= 3 || cores <= 2)) return 80_000;
  if (phone) return 200_000;
  return 500_000;
}

async function start() {
  const options = { maxTriangles: deviceTriangleCap() };
  let clay: Clay | null = null;
  try {
    const saved = await loadAutosave();
    if (saved) clay = new Clay(saved, options);
  } catch (err) {
    console.warn('Could not reopen the autosaved project; starting fresh.', err);
  }
  if (!clay) {
    clay = new Clay(undefined, options);
    clay.run('rename', { name: 'my crate' });
    clay.run('new', { shape: 'crate' });
  }
  clay.library = await DeviceLibrary.load();
  window.clay = clay;
  void requestPersistentStorage();
  render(<App clay={clay} />, document.getElementById('app')!);

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Offline mode unavailable:', err));
  }
}

void start();
