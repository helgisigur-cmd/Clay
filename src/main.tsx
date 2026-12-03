import { render } from 'preact';
import { Clay } from './core/clay';
import { loadAutosave, requestPersistentStorage } from './core/storage';
import { App } from './ui/App';
import './ui/styles.css';

declare global {
  interface Window {
    /** The command layer, for scripts and for Claude: clay.run('help') lists the commands. */
    clay: Clay;
  }
}

async function start() {
  let clay: Clay | null = null;
  try {
    const saved = await loadAutosave();
    if (saved) clay = new Clay(saved);
  } catch (err) {
    console.warn('Could not reopen the autosaved project; starting fresh.', err);
  }
  if (!clay) {
    clay = new Clay();
    clay.run('rename', { name: 'my crate' });
    clay.run('new', { shape: 'crate' });
  }
  window.clay = clay;
  void requestPersistentStorage();
  render(<App clay={clay} />, document.getElementById('app')!);

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Offline mode unavailable:', err));
  }
}

void start();
