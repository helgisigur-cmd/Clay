import { useEffect, useRef, useState } from 'preact/hooks';
import type { Clay } from '../core/clay';
import { describe } from '../core/clay';
import type { GlbFile } from '../core/exportGlb';
import { FILE_EXTENSION } from '../core/project';
import { SHAPES, SHAPE_NAMES } from '../core/shapes';
import { saveAutosave } from '../core/storage';
import { BUDGET_TRIANGLES, type Budget } from '../core/types';
import { Viewport } from '../view/Viewport';
import { deliverFile, pickTextFile } from './files';
import { ShapeIcon } from './icons';

type SaveState = 'saved' | 'saving' | 'failed';

const WORKSPACES = [
  { id: 'sculpt', label: 'Sculpt', ready: true, note: 'Sculpt tools arrive in phase 1.' },
  { id: 'paint', label: 'Paint', ready: false, note: 'Paint arrives in phase 2.' },
  { id: 'bones', label: 'Bones', ready: false, note: 'Bones arrive in phase 3.' },
] as const;

export function App({ clay }: { clay: Clay }) {
  const viewHost = useRef<HTMLDivElement>(null);
  const viewport = useRef<Viewport | null>(null);
  const [, setVersion] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // Mount the 3D view once.
  useEffect(() => {
    viewport.current = new Viewport(viewHost.current!, clay);
    return () => viewport.current?.dispose();
  }, [clay]);

  // Re-render on every change, and autosave a moment after it.
  useEffect(() => {
    let timer: number | undefined;
    const save = async () => {
      timer = undefined;
      try {
        await saveAutosave(clay.project);
        setSaveState('saved');
      } catch {
        setSaveState('failed');
      }
    };
    const flush = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        void save();
      }
    };
    const off = clay.onChange(() => {
      setVersion((v) => v + 1);
      setSaveState('saving');
      clearTimeout(timer);
      timer = window.setTimeout(save, 1200);
    });
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    };
  }, [clay]);

  // Desktop keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
      e.preventDefault();
      act(() => clay.run(e.shiftKey ? 'redo' : 'undo'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clay]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.error ? 6000 : 3000);
    return () => clearTimeout(t);
  }, [toast]);

  function act(fn: () => unknown, success?: string) {
    try {
      fn();
      if (success) setToast({ text: success });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err), error: true });
    }
  }

  async function actAsync(fn: () => Promise<string | null>) {
    setBusy(true);
    try {
      const msg = await fn();
      if (msg) setToast({ text: msg });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      setBusy(false);
    }
  }

  const info = describe(clay);
  const project = clay.project;

  const rename = () => {
    const name = window.prompt('Name this model (the game file takes this name):', project.name);
    if (name !== null && name.trim()) act(() => clay.run('rename', { name }));
  };

  const sendToGame = () =>
    actAsync(async () => {
      const file = (await clay.run('export')) as GlbFile;
      const how = await deliverFile(file.fileName, file.data, 'model/gltf-binary');
      if (how === 'cancelled') return null;
      return `${file.fileName} is ready. Put it in your Godot project's assets folder.`;
    });

  const saveFile = () =>
    actAsync(async () => {
      const { fileName, text } = clay.run('save') as { fileName: string; text: string };
      const how = await deliverFile(fileName, text, 'application/json');
      return how === 'cancelled' ? null : `Saved ${fileName}.`;
    });

  const openFile = () =>
    actAsync(async () => {
      const picked = await pickTextFile(`${FILE_EXTENSION},application/json`);
      if (!picked) return null;
      clay.run('open', { text: picked.text });
      return `Opened ${picked.name}.`;
    });

  return (
    <div class="app">
      <header class="topbar">
        <div class="brand" aria-label="Clay">Clay</div>
        <nav class="tabs" aria-label="Workspaces">
          {WORKSPACES.map((w) => (
            <button
              key={w.id}
              class={`tab ${w.id === 'sculpt' ? 'active' : ''}`}
              aria-pressed={w.id === 'sculpt'}
              onClick={() => w.id !== 'sculpt' && setToast({ text: w.note })}
              aria-disabled={!w.ready || undefined}
            >
              {w.label}
            </button>
          ))}
        </nav>
        <button class="project-name" onClick={rename} title="Rename">
          <span class="name">{project.name}</span>
          <span class={`save-state ${saveState}`}>
            {saveState === 'saved' ? 'Saved on this device' : saveState === 'saving' ? 'Saving…' : 'Not saved: download a .clay backup'}
          </span>
        </button>
      </header>

      <aside class="toolbar" aria-label="Start from a shape">
        <div class="toolbar-title">Start from</div>
        {SHAPE_NAMES.map((s) => (
          <button
            key={s}
            class={`tool ${info.shape === s ? 'active' : ''}`}
            onClick={() => act(() => clay.run('new', { shape: s }))}
            title={`Start from a ${SHAPES[s].label.toLowerCase()}`}
          >
            <ShapeIcon shape={s} />
            <span>{SHAPES[s].label}</span>
          </button>
        ))}
      </aside>

      <main class="viewport" ref={viewHost}>
        {!clay.model.geometry && <div class="empty-hint">Pick a shape to start from.</div>}
        <div class={`meter ${info.game_ready}`} title={info.text}>
          <span class="dot" />
          {info.game_ready === 'empty' ? 'No model' : `${info.triangles.toLocaleString('en')} / ${info.budget_triangles.toLocaleString('en')} triangles`}
        </div>
      </main>

      <aside class="sidebar" aria-label="History and files">
        <button class="side" onClick={() => act(() => clay.run('undo'))} disabled={!clay.canUndo} title="Undo (two-finger tap)">
          Undo
        </button>
        <button class="side" onClick={() => act(() => clay.run('redo'))} disabled={!clay.canRedo} title="Redo (three-finger tap)">
          Redo
        </button>
        <button class="side" onClick={() => viewport.current?.frameModel()} title="Centre the view on the model">
          Centre
        </button>
        <div class="spacer" />
        <label class="budget">
          <span>Budget</span>
          <select
            value={project.settings.budget}
            onChange={(e) => act(() => clay.run('budget', { budget: (e.target as HTMLSelectElement).value }))}
          >
            {(Object.keys(BUDGET_TRIANGLES) as Budget[]).map((b) => (
              <option key={b} value={b}>
                {b[0].toUpperCase() + b.slice(1)} · {BUDGET_TRIANGLES[b].toLocaleString('en')}
              </option>
            ))}
          </select>
        </label>
        <button class="side" onClick={openFile} disabled={busy}>Open</button>
        <button class="side" onClick={saveFile} disabled={busy}>Save .clay</button>
        <button class="side primary" onClick={sendToGame} disabled={busy || !clay.model.geometry}>
          Send to game
        </button>
      </aside>

      {toast && (
        <div class={`toast ${toast.error ? 'error' : ''}`} role="status" onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
