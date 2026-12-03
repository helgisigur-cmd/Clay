import { useEffect, useRef, useState } from 'preact/hooks';
import type { Clay } from '../core/clay';
import { TOOL_LABELS, describe } from '../core/clay';
import type { GlbFile } from '../core/exportGlb';
import { TOOLS, type Tool } from '../core/mesh/brushes';
import { PRESET_LABELS, isHexColor, isPresetName } from '../core/mesh/paint';
import { DETAILS, type Detail } from '../core/model';
import { FILE_EXTENSION } from '../core/project';
import { SHAPES, SHAPE_NAMES } from '../core/shapes';
import { saveAutosave } from '../core/storage';
import { BUDGET_TRIANGLES, type Budget } from '../core/types';
import { DEFAULT_BRUSH, PAINT_TOOL_IDS, Viewport, type BrushSettings, type PaintToolId } from '../view/Viewport';
import { deliverFile, pickTextFile } from './files';
import { HistoryBar } from './HistoryBar';
import { PaintToolIcon, ShapeIcon, ToolIcon } from './icons';
import { GodotTips, Palette, RecipePanel, WearPanel } from './PaintPanels';
import { ScriptPanel } from './ScriptPanel';
import { VSlider } from './VSlider';

type SaveState = 'saved' | 'saving' | 'failed';

const WORKSPACES = [
  { id: 'sculpt', label: 'Sculpt', note: '' },
  { id: 'paint', label: 'Paint', note: '' },
  { id: 'bones', label: 'Bones', note: 'Bones arrive in phase 3.' },
] as const;

const PAINT_TOOL_LABELS: Record<PaintToolId, string> = { brush: 'Brush', fill: 'Fill', pick: 'Pick colour', soften: 'Soften' };
const PAINT_TOOL_HINTS: Record<PaintToolId, string> = {
  brush: 'Paints where you stroke',
  fill: 'Tap a part to colour all of it, up to its sharp edges',
  pick: 'Tap the model to pick up a colour',
  soften: 'Blurs hard colour edges',
};

type PanelId = 'script' | 'wear' | 'recipe' | 'godot';

const DETAIL_LABELS: Record<Detail, string> = { low: 'Low', medium: 'Med', high: 'High' };

const TOOL_HINTS: Record<Tool, string> = {
  add: 'Builds the surface up where you stroke',
  carve: 'Digs into the surface',
  smooth: 'Evens out bumps',
  grab: 'Pulls a whole area like taffy',
  flatten: 'Presses the surface flat',
  pinch: 'Pulls the surface into a sharp edge',
};

const BRUSH_KEY = 'clay.brush';

function loadBrush(): BrushSettings {
  const fallback = DEFAULT_BRUSH;
  try {
    const saved = JSON.parse(localStorage.getItem(BRUSH_KEY) ?? '{}');
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    return {
      ...fallback,
      mode: saved.mode === 'paint' ? 'paint' : 'sculpt',
      tool: TOOLS.includes(saved.tool) ? saved.tool : fallback.tool,
      paintTool: PAINT_TOOL_IDS.includes(saved.paintTool) ? saved.paintTool : fallback.paintTool,
      paint: isPresetName(saved.paint) || isHexColor(saved.paint) ? saved.paint : fallback.paint,
      paintStrength: num(saved.paintStrength, fallback.paintStrength),
      hardness: num(saved.hardness, fallback.hardness),
      sizePx: num(saved.sizePx, fallback.sizePx),
      strength: num(saved.strength, fallback.strength),
      stylusOnly: saved.stylusOnly === true,
    };
  } catch {
    return fallback;
  }
}

export function App({ clay }: { clay: Clay }) {
  const viewHost = useRef<HTMLDivElement>(null);
  const viewport = useRef<Viewport | null>(null);
  const [, setVersion] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [brush, setBrushState] = useState<BrushSettings>(loadBrush);
  const brushRef = useRef(brush);
  /** Update the brush now, not on the next render: a stroke may start right after a tap. */
  const setBrush = (change: (b: BrushSettings) => BrushSettings) => {
    const next = change(brushRef.current);
    if (next === brushRef.current) return;
    brushRef.current = next;
    if (viewport.current) viewport.current.brush = next;
    setBrushState(next);
  };
  const [penSeen, setPenSeen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shapesOpen, setShapesOpen] = useState(false);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const togglePanel = (id: PanelId) => setPanel((p) => (p === id ? null : id));
  const [customColor, setCustomColor] = useState(() => (isHexColor(brush.paint) ? brush.paint : '#b5643c'));
  const painting = brush.mode === 'paint';

  const showToast = (text: string, error = false) => setToast({ text, error });

  // Mount the 3D view once.
  useEffect(() => {
    const v = new Viewport(viewHost.current!, clay);
    v.brush = brushRef.current;
    v.onPenSeen = () => setPenSeen(true);
    v.onError = (message) => showToast(message, true);
    v.onPick = ({ color, material }) => {
      setCustomColor(color);
      setBrush((b) => ({ ...b, paint: color, paintTool: 'brush' }));
      showToast(`Picked ${color}${material !== 'clay' ? ` (from ${PRESET_LABELS[material as keyof typeof PRESET_LABELS] ?? material})` : ''}. Brush is ready.`);
    };
    viewport.current = v;
    return () => v.dispose();
  }, [clay]);

  // Remember the brush between visits.
  useEffect(() => {
    try {
      localStorage.setItem(BRUSH_KEY, JSON.stringify({ ...brush, invert: false }));
    } catch {
      /* not remembered in private mode */
    }
  }, [brush]);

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

  // Desktop keyboard shortcuts: Ctrl/Cmd+Z, Shift for redo; 1-6 pick a tool; [ ] brush size.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('textarea, input, select')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        act(() => clay.run(e.shiftKey ? 'redo' : 'undo'));
      } else if (!e.ctrlKey && !e.metaKey && /^[1-6]$/.test(e.key)) {
        const n = Number(e.key) - 1;
        setBrush((b) => (b.mode === 'paint'
          ? (n < PAINT_TOOL_IDS.length ? { ...b, paintTool: PAINT_TOOL_IDS[n] } : b)
          : { ...b, tool: TOOLS[n] }));
      } else if (e.key === '[' || e.key === ']') {
        setBrush((b) => ({ ...b, sizePx: Math.min(160, Math.max(8, b.sizePx + (e.key === ']' ? 6 : -6))) }));
      }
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
      if (success) showToast(success);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true);
    }
  }

  async function actAsync(fn: () => Promise<string | null>) {
    setBusy(true);
    try {
      const msg = await fn();
      if (msg) showToast(msg);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusy(false);
    }
  }

  const info = describe(clay);
  const project = clay.project;
  const model = clay.model;
  const lowTriangles = model.triangles / 4 ** DETAILS.indexOf(model.detail);
  const detailAllowed = (d: Detail) => lowTriangles * 4 ** DETAILS.indexOf(d) <= clay.maxTriangles;

  const rename = () => {
    setMenuOpen(false);
    const name = window.prompt('Name this model (the game file takes this name):', project.name);
    if (name !== null && name.trim()) act(() => clay.run('rename', { name }));
  };

  const sendToGame = () =>
    actAsync(async () => {
      const file = (await clay.run('export')) as GlbFile;
      const how = await deliverFile(file.fileName, file.data, 'model/gltf-binary');
      if (how === 'cancelled') return null;
      return `${file.fileName} is ready (${file.triangles.toLocaleString('en')} triangles). Put it in your Godot project's assets folder.`;
    });

  const saveFile = () =>
    actAsync(async () => {
      setMenuOpen(false);
      const { fileName, text } = clay.run('save') as { fileName: string; text: string };
      const how = await deliverFile(fileName, text, 'application/json');
      return how === 'cancelled' ? null : `Saved ${fileName}.`;
    });

  const openFile = () =>
    actAsync(async () => {
      setMenuOpen(false);
      const picked = await pickTextFile(`${FILE_EXTENSION},application/json`);
      if (!picked) return null;
      clay.run('open', { text: picked.text });
      return `Opened ${picked.name}.`;
    });

  const setDetail = (d: Detail) => {
    if (d === model.detail) return;
    if (DETAILS.indexOf(d) < DETAILS.indexOf(model.detail)) {
      showToast('Detail only goes up. Use undo (or the history slider) to go back to a lower level.');
      return;
    }
    act(() => clay.run('detail', { level: d }));
  };

  const invert = (on: boolean) => setBrush((b) => (b.invert === on ? b : { ...b, invert: on }));

  const choosePaint = (paint: string) => {
    if (isHexColor(paint)) setCustomColor(paint);
    setBrush((b) => ({ ...b, paint, paintTool: b.paintTool === 'pick' ? 'brush' : b.paintTool }));
    if (panel === 'recipe' && !isPresetName(paint)) setPanel(null);
  };
  const paintName = isPresetName(brush.paint) ? PRESET_LABELS[brush.paint].toLowerCase() : brush.paint;

  return (
    <div class="app">
      <header class="topbar">
        <div class="brand" aria-label="Clay">Clay</div>
        <nav class="tabs" aria-label="Workspaces">
          {WORKSPACES.map((w) => (
            <button
              key={w.id}
              class={`tab ${w.id === brush.mode ? 'active' : ''}`}
              aria-pressed={w.id === brush.mode}
              aria-disabled={w.id === 'bones' || undefined}
              onClick={() => {
                if (w.id === 'bones') showToast(w.note);
                else {
                  setBrush((b) => ({ ...b, mode: w.id }));
                  if (w.id === 'sculpt' && (panel === 'wear' || panel === 'recipe')) setPanel(null);
                }
              }}
            >
              {w.label}
            </button>
          ))}
        </nav>
        <div class="top-actions">
          <button onClick={() => act(() => clay.run('undo'))} disabled={!clay.canUndo} title="Undo (two-finger tap)">Undo</button>
          <button onClick={() => act(() => clay.run('redo'))} disabled={!clay.canRedo} title="Redo (three-finger tap)">Redo</button>
          <button class={panel === 'script' ? 'on' : ''} onClick={() => togglePanel('script')} aria-pressed={panel === 'script'}>Script</button>
          <div class="menu-wrap">
            <button onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen}>File</button>
            {menuOpen && (
              <div class="menu" role="menu">
                <div class="menu-title">Start from</div>
                <div class="shape-grid">
                  {SHAPE_NAMES.map((s) => (
                    <button
                      key={s}
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        act(() => clay.run('new', { shape: s }));
                      }}
                    >
                      <ShapeIcon shape={s} />
                      <span>{SHAPES[s].label}</span>
                    </button>
                  ))}
                </div>
                <button role="menuitem" onClick={rename}>Rename…</button>
                <label class="budget">
                  <span>Game budget</span>
                  <select
                    value={project.settings.budget}
                    onChange={(e) => act(() => clay.run('budget', { budget: (e.target as HTMLSelectElement).value }))}
                  >
                    {(Object.keys(BUDGET_TRIANGLES) as Budget[]).map((b) => (
                      <option key={b} value={b}>
                        {b[0].toUpperCase() + b.slice(1)} · {BUDGET_TRIANGLES[b].toLocaleString('en')} triangles
                      </option>
                    ))}
                  </select>
                </label>
                <button role="menuitem" onClick={openFile} disabled={busy}>Open .clay…</button>
                <button role="menuitem" onClick={saveFile} disabled={busy}>Save .clay</button>
                <button role="menuitem" onClick={() => { setMenuOpen(false); setPanel('godot'); }}>Godot tips…</button>
              </div>
            )}
          </div>
          <button class="primary" onClick={sendToGame} disabled={busy || !model.mesh}>Send to game</button>
        </div>
        <button class="project-name" onClick={rename} title="Rename">
          <span class="name">{project.name}</span>
          <span class={`save-state ${saveState}`}>
            {saveState === 'saved' ? 'Saved on this device' : saveState === 'saving' ? 'Saving…' : 'Not saved: download a .clay backup'}
          </span>
        </button>
      </header>

      <aside class="toolbar" aria-label={painting ? 'Paint tools' : 'Sculpt tools'}>
        <button
          class={`tool new-shape ${shapesOpen ? 'active' : ''}`}
          aria-expanded={shapesOpen}
          onClick={() => setShapesOpen((o) => !o)}
          title="Start from a basic shape"
        >
          <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
            <g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 8l7-3.5L18 8v7l-7 3.5L4 15z" />
              <path d="M18 15.5v5M15.5 18h5" />
            </g>
          </svg>
          <span>New shape</span>
        </button>
        <div class="toolbar-divider" />
        {painting && PAINT_TOOL_IDS.map((t, i) => (
          <button
            key={t}
            class={`tool ${brush.paintTool === t ? 'active' : ''}`}
            aria-pressed={brush.paintTool === t}
            onClick={() => setBrush((b) => ({ ...b, paintTool: t }))}
            title={`${PAINT_TOOL_LABELS[t]}: ${PAINT_TOOL_HINTS[t]} (${i + 1})`}
          >
            <PaintToolIcon tool={t} />
            <span>{PAINT_TOOL_LABELS[t]}</span>
          </button>
        ))}
        {!painting && TOOLS.map((t, i) => (
          <button
            key={t}
            class={`tool ${brush.tool === t ? 'active' : ''}`}
            aria-pressed={brush.tool === t}
            onClick={() => setBrush((b) => ({ ...b, tool: t }))}
            title={`${TOOL_LABELS[t]}: ${TOOL_HINTS[t]} (${i + 1})`}
          >
            <ToolIcon tool={t} />
            <span>{TOOL_LABELS[t]}</span>
          </button>
        ))}
      </aside>

      <main
        class={`viewport ${painting ? 'painting' : ''}`}
        ref={viewHost}
        onPointerDown={(e) => {
          if (menuOpen) setMenuOpen(false);
          if (shapesOpen && !(e.target as HTMLElement).closest('.shape-picker')) setShapesOpen(false);
        }}
      >
        {!model.mesh && !shapesOpen && <div class="empty-hint">Tap New shape to pick a shape to start from.</div>}
        {(shapesOpen || !model.mesh) && (
          <section class="shape-picker" aria-label="Start from a shape">
            <header class="panel-head">
              <h2>Start from a shape</h2>
              {model.mesh && <button class="close" onClick={() => setShapesOpen(false)}>Close</button>}
            </header>
            <div class="shape-picker-grid">
              {SHAPE_NAMES.map((s) => (
                <button
                  key={s}
                  class={model.shape === s ? 'on' : ''}
                  onClick={() => {
                    setShapesOpen(false);
                    act(() => clay.run('new', { shape: s }));
                  }}
                >
                  <ShapeIcon shape={s} />
                  <span>{SHAPES[s].label}</span>
                </button>
              ))}
            </div>
            {model.mesh && <p class="muted">Your current model stays in the history: undo brings it back.</p>}
          </section>
        )}
        <div class="meter green" title={info.text}>
          <span class="dot" />
          {model.mesh
            ? `${model.triangles.toLocaleString('en')} sculpt · ${info.game_triangles.toLocaleString('en')} in game`
            : 'No model'}
        </div>
        <HistoryBar clay={clay} onError={(m) => showToast(m, true)} />
        {painting && model.mesh && <Palette clay={clay} paint={brush.paint} customColor={customColor} onPaint={choosePaint} />}
        {panel === 'script' && <ScriptPanel clay={clay} onClose={() => setPanel(null)} onToast={showToast} />}
        {panel === 'wear' && <WearPanel clay={clay} act={act} onClose={() => setPanel(null)} />}
        {panel === 'recipe' && isPresetName(brush.paint) && (
          <RecipePanel clay={clay} preset={brush.paint} act={act} onClose={() => setPanel(null)} />
        )}
        {panel === 'godot' && <GodotTips onClose={() => setPanel(null)} />}
      </main>

      <aside class="sidebar" aria-label="Brush">
        {painting ? (
          <>
            <div class="sliders">
              <VSlider
                label="Size"
                value={brush.sizePx}
                min={8}
                max={160}
                step={1}
                format={(v) => `${Math.round(v)}`}
                onChange={(v) => setBrush((b) => ({ ...b, sizePx: v }))}
              />
              <VSlider
                label="Opacity"
                value={brush.paintStrength}
                min={0.05}
                max={1}
                step={0.01}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => setBrush((b) => ({ ...b, paintStrength: v }))}
              />
            </div>
            <button
              class={`side toggle ${brush.hardness >= 0.6 ? 'on' : ''}`}
              aria-pressed={brush.hardness >= 0.6}
              onClick={() => setBrush((b) => ({ ...b, hardness: b.hardness >= 0.6 ? 0.3 : 0.9 }))}
              title="Soft edges blend in; hard edges give crisp lines"
            >
              {brush.hardness >= 0.6 ? 'Hard edge' : 'Soft edge'}
            </button>
            <button
              class="side"
              disabled={!model.mesh}
              onClick={() => act(() => clay.run('paint.all', { color: brush.paint }), `Whole model painted ${paintName}.`)}
              title="Paint the whole model with the chosen material or colour"
            >
              Whole model
            </button>
            <button
              class={`side ${panel === 'recipe' ? 'on' : ''}`}
              disabled={!isPresetName(brush.paint)}
              onClick={() => togglePanel('recipe')}
              title="Change this material's colours and shine"
            >
              Edit material
            </button>
            <button class={`side ${panel === 'wear' ? 'on' : ''}`} disabled={!model.mesh} onClick={() => togglePanel('wear')} title="Dirt, worn edges and grime in one tap">
              Wear…
            </button>
            <button
              class={`side toggle ${project.settings.symmetry ? 'on' : ''}`}
              aria-pressed={project.settings.symmetry}
              onClick={() => act(() => clay.run('symmetry', { on: !project.settings.symmetry }))}
              title="Mirror paint across the middle (left and right)"
            >
              Mirror {project.settings.symmetry ? 'on' : 'off'}
            </button>
            {(penSeen || brush.stylusOnly) && (
              <button
                class={`side toggle ${brush.stylusOnly ? 'on' : ''}`}
                aria-pressed={brush.stylusOnly}
                onClick={() => setBrush((b) => ({ ...b, stylusOnly: !b.stylusOnly }))}
                title="Fingers only move the camera; the pen paints. Stops palm smudges."
              >
                Pen only
              </button>
            )}
            <button class="side" onClick={() => viewport.current?.frameModel()} title="Centre the view on the model">
              Centre
            </button>
          </>
        ) : (
        <>
        <div class="sliders">
          <VSlider
            label="Size"
            value={brush.sizePx}
            min={8}
            max={160}
            step={1}
            format={(v) => `${Math.round(v)}`}
            onChange={(v) => setBrush((b) => ({ ...b, sizePx: v }))}
          />
          <VSlider
            label="Strength"
            value={brush.strength}
            min={0.05}
            max={1}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setBrush((b) => ({ ...b, strength: v }))}
          />
        </div>
        <button
          class={`side invert ${brush.invert ? 'on' : ''}`}
          disabled={brush.tool !== 'add' && brush.tool !== 'carve'}
          title="Hold with your thumb while stroking: Add carves, Carve adds"
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            invert(true);
          }}
          onPointerUp={() => invert(false)}
          onPointerCancel={() => invert(false)}
          onContextMenu={(e) => e.preventDefault()}
        >
          Hold to {brush.tool === 'carve' ? 'add' : 'carve'}
        </button>
        <button
          class={`side toggle ${project.settings.symmetry ? 'on' : ''}`}
          aria-pressed={project.settings.symmetry}
          onClick={() => act(() => clay.run('symmetry', { on: !project.settings.symmetry }))}
          title="Mirror strokes across the middle (left and right)"
        >
          Mirror {project.settings.symmetry ? 'on' : 'off'}
        </button>
        <div class="detail" role="group" aria-label="Detail level">
          <span>Detail</span>
          {DETAILS.map((d) => (
            <button
              key={d}
              class={model.detail === d ? 'on' : ''}
              aria-pressed={model.detail === d}
              disabled={!model.mesh || !detailAllowed(d)}
              title={detailAllowed(d) ? '' : 'Too detailed for this device'}
              onClick={() => setDetail(d)}
            >
              {DETAIL_LABELS[d]}
            </button>
          ))}
        </div>
        {(penSeen || brush.stylusOnly) && (
          <button
            class={`side toggle ${brush.stylusOnly ? 'on' : ''}`}
            aria-pressed={brush.stylusOnly}
            onClick={() => setBrush((b) => ({ ...b, stylusOnly: !b.stylusOnly }))}
            title="Fingers only move the camera; the pen sculpts. Stops palm smudges."
          >
            Pen only
          </button>
        )}
        <button class="side" onClick={() => viewport.current?.frameModel()} title="Centre the view on the model">
          Centre
        </button>
        </>
        )}
      </aside>

      {toast && (
        <div class={`toast ${toast.error ? 'error' : ''}`} role="status" onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
