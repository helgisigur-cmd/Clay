import { useEffect, useRef, useState } from 'preact/hooks';
import type { Area } from '../core/area';
import type { Clay } from '../core/clay';
import { TOOL_LABELS } from '../core/clay';
import type { GlbFile } from '../core/exportGlb';
import { FINE_TOOLS, SCULPT_TOOLS, type Tool } from '../core/mesh/brushes';
import { PRESET_LABELS, isHexColor, isPresetName } from '../core/mesh/paint';
import { DETAILS, type Detail } from '../core/model';
import { FILE_EXTENSION } from '../core/project';
import { SHAPES, SHAPE_NAMES } from '../core/shapes';
import { saveAutosave } from '../core/storage';
import { BUDGET_TRIANGLES, type Budget } from '../core/types';
import { NO_GUIDES, type GuideInfo, type GuideSettings } from '../view/ProportionGuide';
import { BONE_TOOL_IDS, DEFAULT_BRUSH, PAINT_TOOL_IDS, Viewport, type BoneToolId, type BrushSettings, type PaintToolId } from '../view/Viewport';
import { BoneSteps, TemplatePicker } from './BonesPanels';
import { ClaudePanel, MakeBox, PartsPanel } from './ClaudePanels';
import { AREA_DEFAULT, CloseUpBar, FINE_TOOL_HINTS, SIMPLE_FINE_TOOLS, fineness } from './CloseUp';
import { Bridge, type BridgeStatus } from '../core/bridge';
import { deliverFile, pickTextFile } from './files';
import { HeightSlider } from './HeightSlider';
import { HistoryBar } from './HistoryBar';
import { BoneToolIcon, PaintToolIcon, ShapeIcon, ToolIcon } from './icons';
import { GodotTips, Palette, RecipePanel, WearPanel } from './PaintPanels';
import { ProportionsPanel, anyGuide } from './Proportions';
import { ExpressionsPanel } from './Expressions';
import { BodyPartsPanel } from './BodyParts';
import { ScriptPanel } from './ScriptPanel';
import { VSlider } from './VSlider';
import {
  GUIDES, GuideCard, GuidePicker, QuickMenu, ReadyMeter, SIMPLE_BONE_TOOLS, SIMPLE_TOOLS, SendPanel, ToolCard, Tips,
  holdProps, loadGuide, loadLevel, saveGuide, saveLevel, type CardTool, type Level, type SendOptions,
} from './Learn';

type SaveState = 'saved' | 'saving' | 'failed';

const WORKSPACES = [
  { id: 'sculpt', label: 'Sculpt' },
  { id: 'closeup', label: 'Close-up' },
  { id: 'paint', label: 'Paint' },
  { id: 'bones', label: 'Bones' },
] as const;

const BONE_TOOL_LABELS: Record<BoneToolId, string> = { joints: 'Move joints', pose: 'Pose test', fixup: 'Fix-up' };
const BONE_TOOL_HINTS: Record<BoneToolId, string> = {
  joints: 'Drag the round handles into the middle of each joint',
  pose: 'Drag a hand or foot to bend the model and check the skin (not saved)',
  fixup: 'Paint where the chosen bone should pull more (or less)',
};

const PAINT_TOOL_LABELS: Record<PaintToolId, string> = { brush: 'Brush', fill: 'Fill', pick: 'Pick colour', soften: 'Soften' };
const PAINT_TOOL_HINTS: Record<PaintToolId, string> = {
  brush: 'Paints where you stroke',
  fill: 'Tap a part to colour all of it, up to its sharp edges',
  pick: 'Tap the model to pick up a colour',
  soften: 'Blurs hard colour edges',
};

type PanelId = 'script' | 'wear' | 'recipe' | 'godot' | 'template' | 'claude' | 'parts' | 'send' | 'learn' | 'proportions' | 'expressions' | 'bodyparts';

const BRIDGE_KEY = 'clay.bridge';

const DETAIL_LABELS: Record<Detail, string> = { low: 'Low', medium: 'Med', high: 'High' };

const TOOL_HINTS: Record<Tool, string> = {
  add: 'Builds the surface up where you stroke',
  carve: 'Digs into the surface',
  smooth: 'Evens out bumps',
  grab: 'Pulls a whole area like taffy',
  flatten: 'Presses the surface flat',
  pinch: 'Pulls the surface into a sharp edge',
  reset: 'Brushes an area back to how the shape started',
  crease: FINE_TOOL_HINTS.crease!,
  ridge: FINE_TOOL_HINTS.ridge!,
  puff: FINE_TOOL_HINTS.puff!,
  strands: FINE_TOOL_HINTS.strands!,
};

const AREA_KEY = 'clay.area';

const BRUSH_KEY = 'clay.brush';

function loadBrush(): BrushSettings {
  const fallback = DEFAULT_BRUSH;
  try {
    const saved = JSON.parse(localStorage.getItem(BRUSH_KEY) ?? '{}');
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    return {
      ...fallback,
      mode: saved.mode === 'paint' || saved.mode === 'bones' || saved.mode === 'closeup' ? saved.mode : 'sculpt',
      boneTool: BONE_TOOL_IDS.includes(saved.boneTool) ? saved.boneTool : fallback.boneTool,
      bone: typeof saved.bone === 'string' ? saved.bone : fallback.bone,
      weightAdd: saved.weightAdd !== false,
      weightStrength: num(saved.weightStrength, fallback.weightStrength),
      tool: SCULPT_TOOLS.includes(saved.tool) ? saved.tool : fallback.tool,
      fineTool: FINE_TOOLS.includes(saved.fineTool) ? saved.fineTool : fallback.fineTool,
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
  /** The same view, as state: parts that need it render once it exists. */
  const [view, setView] = useState<Viewport | null>(null);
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
  const boning = brush.mode === 'bones';
  const closeup = brush.mode === 'closeup';
  /** Close-up: the part being worked on (not saved: pick it again next time). */
  const [focus, setFocusState] = useState<Area | null>(null);
  const focusRef = useRef<Area | null>(null);
  const setFocus = (a: Area | null) => {
    focusRef.current = a;
    setFocusState(a);
    if (viewport.current) viewport.current.focus = a;
  };
  /** Proportion guides over the model (not saved with the model). */
  const [guides, setGuidesState] = useState<GuideSettings>(NO_GUIDES);
  const [guideInfo, setGuideInfo] = useState<GuideInfo | null>(null);
  const setGuides = (g: GuideSettings) => {
    setGuidesState(g);
    if (viewport.current) viewport.current.guide = g;
  };
  /** Close-up area size, as a share of the model's biggest side. */
  const [areaShare, setAreaShareState] = useState(() => {
    try {
      const v = Number(localStorage.getItem(AREA_KEY));
      return v > 0 && v < 1 ? v : AREA_DEFAULT;
    } catch {
      return AREA_DEFAULT;
    }
  });
  const areaShareRef = useRef(areaShare);
  /** A spot area's reach, in metres, for a share of the model's biggest side. */
  function spotRadius(share: number): number {
    const box = clay.model.mesh?.bounds();
    const size = box ? Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) : 1;
    return Math.round(share * size * 10000) / 10000;
  }
  const setAreaShare = (share: number) => {
    areaShareRef.current = share;
    setAreaShareState(share);
    try {
      localStorage.setItem(AREA_KEY, String(share));
    } catch {
      /* not remembered */
    }
    const f = focusRef.current;
    if (f && !('region' in f)) setFocus({ ...f, radius: spotRadius(share) });
  };
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>('off');
  const [bridgeLog, setBridgeLog] = useState<{ text: string; error?: string }[]>([]);
  const bridge = useRef<Bridge | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [level, setLevelState] = useState<Level>(loadLevel);
  const advanced = level === 'advanced';
  const setLevel = (l: Level) => {
    setLevelState(l);
    saveLevel(l);
    if (l === 'simple') {
      setBrush((b) => ({
        ...b,
        tool: SIMPLE_TOOLS.includes(b.tool) ? b.tool : 'add',
        fineTool: SIMPLE_FINE_TOOLS.includes(b.fineTool) ? b.fineTool : 'crease',
        boneTool: SIMPLE_BONE_TOOLS.includes(b.boneTool) ? b.boneTool : 'joints',
      }));
      setPanel((p) => (p === 'script' || p === 'recipe' || p === 'parts' ? null : p));
    }
  };
  const [meterOpen, setMeterOpen] = useState(false);
  const [card, setCard] = useState<CardTool | null>(null);
  const [quick, setQuick] = useState<{ x: number; y: number; point: [number, number, number]; tools: boolean } | null>(null);
  /** Phone (portrait): which bottom sheet is up. */
  const [sheet, setSheet] = useState<'tools' | 'brush' | null>(null);
  const [portraitPhone, setPortraitPhone] = useState(() => window.matchMedia('(max-width: 700px)').matches);
  /** Files sent to the game this visit (guided projects wait for one). */
  const [sent, setSent] = useState(0);
  const [guide, setGuideState] = useState<{ id: string; step: number; since: number; sentAt: number } | null>(() => {
    const g = loadGuide();
    return g ? { ...g, since: clay.project.steps.length, sentAt: 0 } : null;
  });
  const setGuide = (g: { id: string; step: number } | null) => {
    setGuideState(g ? { ...g, since: clay.project.steps.length, sentAt: sent } : null);
    saveGuide(g);
  };

  const showToast = (text: string, error = false) => setToast({ text, error });

  // Mount the 3D view once.
  useEffect(() => {
    const v = new Viewport(viewHost.current!, clay);
    v.brush = brushRef.current;
    v.onPenSeen = () => setPenSeen(true);
    v.onError = (message) => showToast(message, true);
    v.onSelectBone = (bone) => setBrush((b) => ({ ...b, bone }));
    v.onPick = ({ color, material }) => {
      setCustomColor(color);
      setBrush((b) => ({ ...b, paint: color, paintTool: 'brush' }));
      showToast(`Picked ${color}${material !== 'clay' ? ` (from ${PRESET_LABELS[material as keyof typeof PRESET_LABELS] ?? material})` : ''}. Brush is ready.`);
    };
    v.onLongPress = (at) => setQuick({ ...at, tools: false });
    v.onGuideInfo = setGuideInfo;
    v.onFocusPick = (at) => {
      const area: Area = { at, radius: spotRadius(areaShareRef.current), symmetry: clay.project.settings.symmetry };
      setFocus(area);
      v.lookAtFocus();
    };
    viewport.current = v;
    setView(v);
    (window as unknown as { clayViewport: Viewport }).clayViewport = v;
    return () => v.dispose();
  }, [clay]);

  // The connection to Claude on this computer (MCP server), remembered between visits.
  useEffect(() => {
    const b = new Bridge(clay);
    b.onStatus = setBridgeStatus;
    b.onJob = (text, error) => setBridgeLog((l) => [{ text, error }, ...l].slice(0, 30));
    bridge.current = b;
    try {
      if (localStorage.getItem(BRIDGE_KEY) === 'on') b.start();
    } catch {
      /* private mode */
    }
    return () => b.stop();
  }, [clay]);
  const toggleBridge = (on: boolean) => {
    if (on) bridge.current?.start();
    else bridge.current?.stop();
    try {
      localStorage.setItem(BRIDGE_KEY, on ? 'on' : 'off');
    } catch {
      /* private mode */
    }
  };

  // Naming a part: the next tap on the model picks it.
  useEffect(() => {
    const v = viewport.current;
    if (!v) return;
    v.tapOnce = naming
      ? (at) => {
        const name = naming;
        setNaming(null);
        act(() => clay.run('region.part', { name, at }), `"${name}" named. Paint it from the Parts list.`);
      }
      : null;
  }, [naming]);

  // A spot area mirrors with the Mirror setting.
  const symmetryOn = clay.project.settings.symmetry;
  useEffect(() => {
    const f = focusRef.current;
    if (f && !('region' in f) && f.symmetry !== symmetryOn) setFocus({ ...f, symmetry: symmetryOn });
  }, [symmetryOn]);

  // Remember the brush between visits.
  useEffect(() => {
    try {
      localStorage.setItem(BRUSH_KEY, JSON.stringify({ ...brush, invert: false }));
    } catch {
      /* not remembered in private mode */
    }
  }, [brush]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 700px)');
    const on = () => setPortraitPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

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
    const off = clay.onChange((reason) => {
      const last = clay.project.steps[clay.project.steps.length - 1];
      if (reason === 'open' || (reason === 'step' && last?.cmd === 'new') || !clay.model.mesh) setFocus(null);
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
      } else if (!e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key)) {
        const n = Number(e.key) - 1;
        setBrush((b) => (b.mode === 'paint'
          ? (n < PAINT_TOOL_IDS.length ? { ...b, paintTool: PAINT_TOOL_IDS[n] } : b)
          : b.mode === 'bones'
            ? (n < BONE_TOOL_IDS.length ? { ...b, boneTool: BONE_TOOL_IDS[n] } : b)
            : b.mode === 'closeup'
              ? (n < fineTools.length ? { ...b, fineTool: fineTools[n] } : b)
              : (n < sculptTools.length ? { ...b, tool: sculptTools[n] } : b)));
      } else if (e.key === '[' || e.key === ']') {
        setBrush((b) => ({ ...b, sizePx: Math.min(160, Math.max(8, b.sizePx + (e.key === ']' ? 6 : -6))) }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clay, level]);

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

  const project = clay.project;
  const model = clay.model;
  const lowTriangles = model.triangles / 4 ** DETAILS.indexOf(model.detail);

  // Close-up: how fine the clay is in the area (worked out again after each change).
  const areaCache = useRef<{ key: string; edge: number; radius: number } | null>(null);
  let fine: { text: string; coarse: boolean } | null = null;
  if (closeup && focus && model.mesh) {
    const key = `${project.steps.length}|${clay.canRedo}|${model.triangles}|${JSON.stringify(focus)}`;
    if (areaCache.current?.key !== key) {
      try {
        const info = clay.areaInfo(focus);
        const b = info.box;
        const radius = 'region' in focus ? Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) / 2 : focus.radius;
        areaCache.current = { key, edge: info.edge, radius };
      } catch {
        areaCache.current = null;
      }
    }
    if (areaCache.current) fine = fineness(areaCache.current.edge, areaCache.current.radius);
  }
  const moreDetail = () => act(() => {
    const r = clay.run('detail.local', { area: focusRef.current }) as { added: number };
    showToast(`More detail here: ${r.added.toLocaleString('en')} triangles added. Small tools now have more clay to work with.`);
  });
  const detailAllowed = (d: Detail) => lowTriangles * 4 ** DETAILS.indexOf(d) <= clay.maxTriangles;

  const rename = () => {
    setMenuOpen(false);
    const name = window.prompt('Name this model (the game file takes this name):', project.name);
    if (name !== null && name.trim()) act(() => clay.run('rename', { name }));
  };

  const sendToGame = (opts: SendOptions) =>
    actAsync(async () => {
      const file = (await clay.run('export', { ...(opts.bake ? { bake: opts.bake } : {}), ...(opts.lods ? { lods: true } : {}) })) as GlbFile;
      const files = [file, ...(file.lods ?? [])];
      for (const f of files) {
        const how = await deliverFile(f.fileName, f.data, 'model/gltf-binary');
        if (how === 'cancelled') return null;
      }
      setSent((n) => n + 1);
      setPanel(null);
      const names = files.length > 1 ? `${file.fileName} and ${files.length - 1} lighter versions are` : `${file.fileName} is`;
      return `${names} ready (${file.triangles.toLocaleString('en')} triangles). Put it in your Godot project's folder.`;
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
  const sculptTools = advanced ? SCULPT_TOOLS : SIMPLE_TOOLS;
  const fineTools = advanced ? FINE_TOOLS : SIMPLE_FINE_TOOLS;
  const boneTools = advanced ? BONE_TOOL_IDS : SIMPLE_BONE_TOOLS;
  const currentTool = painting ? PAINT_TOOL_LABELS[brush.paintTool] : boning ? BONE_TOOL_LABELS[brush.boneTool]
    : TOOL_LABELS[closeup ? brush.fineTool : brush.tool];
  const pickWorkspace = (id: BrushSettings['mode']) => {
    setBrush((b) => ({ ...b, mode: id }));
    if (id !== 'paint' && (panel === 'wear' || panel === 'recipe' || panel === 'parts')) setPanel(null);
    if (id !== 'bones' && panel === 'template') setPanel(null);
  };
  const guideCtx = guide && {
    clay,
    brush,
    newSteps: project.steps.slice(guide.since),
    sent: sent - guide.sentAt,
    panel,
    focus,
    guides,
  };

  /** The tool buttons of the current workspace (toolbar, phone sheet and quick menu). */
  const toolButtons = (after?: () => void) => (
    <>
      {painting && PAINT_TOOL_IDS.map((t, i) => (
        <button
          key={t}
          data-guide={`tool-${t}`}
          class={`tool ${brush.paintTool === t ? 'active' : ''}`}
          aria-pressed={brush.paintTool === t}
          onClick={() => { setBrush((b) => ({ ...b, paintTool: t })); after?.(); }}
          title={`${PAINT_TOOL_LABELS[t]}: ${PAINT_TOOL_HINTS[t]} (${i + 1}). Hold to see it.`}
          {...holdProps(() => setCard({ kind: 'paint', tool: t }))}
        >
          <PaintToolIcon tool={t} />
          <span>{PAINT_TOOL_LABELS[t]}</span>
        </button>
      ))}
      {boning && boneTools.map((t, i) => (
        <button
          key={t}
          data-guide={`tool-${t}`}
          class={`tool ${brush.boneTool === t ? 'active' : ''}`}
          aria-pressed={brush.boneTool === t}
          onClick={() => { setBrush((b) => ({ ...b, boneTool: t })); after?.(); }}
          title={`${BONE_TOOL_LABELS[t]}: ${BONE_TOOL_HINTS[t]} (${i + 1}). Hold to see it.`}
          {...holdProps(() => setCard({ kind: 'bones', tool: t }))}
        >
          <BoneToolIcon tool={t} />
          <span>{BONE_TOOL_LABELS[t]}</span>
        </button>
      ))}
      {closeup && fineTools.map((t, i) => (
        <button
          key={t}
          data-guide={`fine-${t}`}
          class={`tool ${brush.fineTool === t ? 'active' : ''}`}
          aria-pressed={brush.fineTool === t}
          onClick={() => { setBrush((b) => ({ ...b, fineTool: t })); after?.(); }}
          title={`${TOOL_LABELS[t]}: ${TOOL_HINTS[t]} (${i + 1}). Hold to see it.`}
          {...holdProps(() => setCard({ kind: 'sculpt', tool: t }))}
        >
          <ToolIcon tool={t} />
          <span>{TOOL_LABELS[t]}</span>
        </button>
      ))}
      {!painting && !boning && !closeup && sculptTools.map((t, i) => (
        <button
          key={t}
          data-guide={`tool-${t}`}
          class={`tool ${brush.tool === t ? 'active' : ''}`}
          aria-pressed={brush.tool === t}
          onClick={() => { setBrush((b) => ({ ...b, tool: t })); after?.(); }}
          title={`${TOOL_LABELS[t]}: ${TOOL_HINTS[t]} (${i + 1}). Hold to see it.`}
          {...holdProps(() => setCard({ kind: 'sculpt', tool: t }))}
        >
          <ToolIcon tool={t} />
          <span>{TOOL_LABELS[t]}</span>
        </button>
      ))}
    </>
  );

  return (
    <div class={`app ${sheet ? `sheet-${sheet}` : ''} ${level}`}>
      <header class="topbar">
        <div class="brand" aria-label="Clay">Clay</div>
        <nav class="tabs" aria-label="Workspaces">
          {WORKSPACES.map((w) => (
            <button
              key={w.id}
              data-guide={`tab-${w.id}`}
              class={`tab ${w.id === brush.mode ? 'active' : ''}`}
              aria-pressed={w.id === brush.mode}
              onClick={() => pickWorkspace(w.id)}
            >
              {w.label}
            </button>
          ))}
        </nav>
        <div class="top-actions">
          <button onClick={() => act(() => clay.run('undo'))} disabled={!clay.canUndo} title="Undo (two-finger tap)">Undo</button>
          <button onClick={() => act(() => clay.run('redo'))} disabled={!clay.canRedo} title="Redo (three-finger tap)">Redo</button>
          {advanced && <button class={panel === 'script' ? 'on' : ''} onClick={() => togglePanel('script')} aria-pressed={panel === 'script'}>Script</button>}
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
                <button role="menuitem" onClick={() => { setMenuOpen(false); setPanel('learn'); }}>Learn: projects, lessons, handbook…</button>
                <button role="menuitem" onClick={() => { setMenuOpen(false); setPanel('claude'); }}>Connect to Claude…</button>
                <div class="level-switch" role="group" aria-label="Simple or Advanced">
                  {(['simple', 'advanced'] as const).map((l) => (
                    <button key={l} class={level === l ? 'on' : ''} aria-pressed={level === l} onClick={() => setLevel(l)}>
                      {l === 'simple' ? 'Simple' : 'Advanced'}
                    </button>
                  ))}
                </div>
                <p class="muted small menu-note">{advanced ? 'All tools, the script, material editing and export options.' : 'Fewer tools, nothing to get lost in. Advanced shows everything.'}</p>
              </div>
            )}
          </div>
          <button class="primary" data-guide="send" onClick={() => togglePanel('send')} disabled={busy || !model.mesh}>Send to game</button>
        </div>
        {bridgeStatus === 'connected' && (
          <button class="claude-chip" onClick={() => setPanel('claude')} title="Claude Desktop or Claude Code can use Clay">Claude connected</button>
        )}
        <button class="project-name" onClick={rename} title="Rename">
          <span class="name">{project.name}</span>
          <span class={`save-state ${saveState}`}>
            {saveState === 'saved' ? 'Saved on this device' : saveState === 'saving' ? 'Saving…' : 'Not saved: download a .clay backup'}
          </span>
        </button>
      </header>

      <aside class="toolbar" aria-label={painting ? 'Paint tools' : boning ? 'Bones tools' : 'Sculpt tools'}>
        <button
          class={`tool new-shape ${shapesOpen ? 'active' : ''}`}
          data-guide="new-shape"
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
        {toolButtons(() => setSheet(null))}
      </aside>

      <main
        class={`viewport ${painting ? 'painting' : ''} ${boning ? 'boning' : ''} ${closeup ? 'closeup' : ''}`}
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
            <MakeBox clay={clay} act={act} onDone={() => setShapesOpen(false)} />
            <div class="shape-picker-grid">
              {SHAPE_NAMES.map((s) => (
                <button
                  key={s}
                  data-guide={`shape-${s}`}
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
            {!guide && (
              <div class="learn-cta">
                <span class="muted">New here?</span>
                <button data-guide="learn" onClick={() => { setShapesOpen(false); setPanel('learn'); }}>Learn with a project</button>
              </div>
            )}
          </section>
        )}
        <ReadyMeter clay={clay} act={act} open={meterOpen} onOpen={setMeterOpen} />
        {closeup && model.mesh && !shapesOpen && (
          <CloseUpBar
            clay={clay}
            focus={focus}
            share={areaShare}
            symmetry={project.settings.symmetry}
            onShare={setAreaShare}
            onPart={(region) => {
              setFocus({ region });
              viewport.current?.lookAtFocus();
            }}
            onRepick={() => setFocus(null)}
            onWhole={() => {
              setFocus(null);
              viewport.current?.frameModel();
            }}
          />
        )}
        {view && model.mesh && <HeightSlider viewport={view} />}
        <HistoryBar clay={clay} viewport={view} onError={(m) => showToast(m, true)} />
        {boning && model.mesh && (!model.rig || panel === 'template') && !shapesOpen && (
          <TemplatePicker
            clay={clay}
            act={act}
            onClose={model.rig ? () => setPanel(null) : undefined}
            onPicked={(t) => {
              setPanel(null);
              const rig = clay.model.rig;
              if (rig && !rig.names.includes(brush.bone)) setBrush((b) => ({ ...b, bone: t === 'prop' ? 'Lid' : rig.names[1], boneTool: 'joints' }));
              else setBrush((b) => ({ ...b, boneTool: 'joints' }));
            }}
          />
        )}
        {boning && model.mesh && <BoneSteps clay={clay} />}
        {painting && model.mesh && <Palette clay={clay} paint={brush.paint} customColor={customColor} onPaint={choosePaint} />}
        {panel === 'script' && <ScriptPanel clay={clay} onClose={() => setPanel(null)} onToast={showToast} />}
        {panel === 'wear' && <WearPanel clay={clay} act={act} onClose={() => setPanel(null)} />}
        {panel === 'recipe' && isPresetName(brush.paint) && (
          <RecipePanel clay={clay} preset={brush.paint} act={act} onClose={() => setPanel(null)} />
        )}
        {panel === 'godot' && <GodotTips onClose={() => setPanel(null)} />}
        {panel === 'expressions' && (
          <ExpressionsPanel
            clay={clay}
            act={act}
            low={closeup}
            onSculpt={() => { if (painting || boning) pickWorkspace('sculpt'); }}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'bodyparts' && (
          <BodyPartsPanel
            clay={clay}
            act={act}
            onWorkOn={(region) => {
              setPanel(null);
              pickWorkspace('closeup');
              setFocus({ region });
              setTimeout(() => viewport.current?.lookAtFocus(), 60);
            }}
            onClose={() => setPanel(null)}
          />
        )}
        {model.editing && panel !== 'expressions' && (
          <div class="expr-banner" role="status">
            <span>Sculpting expression <strong>{model.editing}</strong></span>
            <button class="primary-btn" data-guide="expression-done" onClick={() => act(() => clay.run('expression.done'), `"${model.editing}" kept.`)}>Done</button>
          </div>
        )}
        {panel === 'proportions' && <ProportionsPanel settings={guides} info={guideInfo} low={closeup} onChange={setGuides} onClose={() => setPanel(null)} />}
        {panel === 'claude' && <ClaudePanel status={bridgeStatus} log={bridgeLog} onToggle={toggleBridge} onClose={() => setPanel(null)} />}
        {panel === 'send' && model.mesh && (
          <SendPanel clay={clay} act={act} level={level} busy={busy} onSend={sendToGame} onClose={() => setPanel(null)} />
        )}
        {panel === 'learn' && (
          <GuidePicker
            onClose={() => setPanel(null)}
            onStart={(id) => {
              setPanel(null);
              setGuide({ id, step: 0 });
            }}
          />
        )}
        {guide && guideCtx && (
          <GuideCard
            guideId={guide.id}
            step={guide.step}
            ctx={guideCtx}
            onStep={(step) => setGuide({ id: guide.id, step: Math.max(0, Math.min(step, GUIDES.find((g) => g.id === guide.id)!.steps.length)) })}
            onStop={() => setGuide(null)}
          />
        )}
        {card && <ToolCard tool={card} onClose={() => setCard(null)} />}
        {quick && (
          <QuickMenu
            x={quick.x}
            y={quick.y}
            tools={quick.tools ? <div class="quick-tools">{toolButtons(() => setQuick(null))}</div> : null}
            onPick={() => {
              setQuick(null);
              act(() => {
                const picked = clay.run('paint.pick', { at: quick.point }) as { color: string; material: string };
                const paint = isPresetName(picked.material) && picked.material !== 'clay' ? picked.material : picked.color;
                if (isHexColor(paint)) setCustomColor(paint);
                setBrush((b) => ({ ...b, paint }));
                showToast(`Picked ${isPresetName(paint) ? PRESET_LABELS[paint] : paint}. Paint with it in Paint.`);
              });
            }}
            onTools={() => setQuick({ ...quick, tools: true })}
            onCentre={() => {
              viewport.current?.lookAt(quick.point);
              setQuick(null);
            }}
            onClose={() => setQuick(null)}
          />
        )}
        <Tips ctx={{ mode: brush.mode, hasModel: !!model.mesh, portraitPhone, steps: project.steps.length }} paused={!!guide || !!panel || shapesOpen || !!card || !!quick || closeup} />
        {panel === 'parts' && model.mesh && (
          <PartsPanel clay={clay} act={act} paint={brush.paint} naming={naming} onNamePart={setNaming} onClose={() => { setNaming(null); setPanel(null); }} />
        )}
      </main>

      <aside class="sidebar" aria-label="Brush">
        {boning ? (
          <BonesSidebar clay={clay} brush={brush} setBrush={setBrush} act={act} panel={panel} togglePanel={togglePanel} onCentre={() => viewport.current?.frameModel()} />
        ) : closeup ? (
          <>
            <div class="sliders">
              <VSlider label="Size" value={brush.sizePx} min={8} max={160} step={1} format={(v) => `${Math.round(v)}`} onChange={(v) => setBrush((b) => ({ ...b, sizePx: v }))} />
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
            {(brush.fineTool === 'add' || brush.fineTool === 'carve') && (
              <button
                class={`side invert ${brush.invert ? 'on' : ''}`}
                title="Hold with your thumb while stroking: Add carves, Carve adds"
                onPointerDown={(e) => {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  invert(true);
                }}
                onPointerUp={() => invert(false)}
                onPointerCancel={() => invert(false)}
                onContextMenu={(e) => e.preventDefault()}
              >
                Hold to {brush.fineTool === 'carve' ? 'add' : 'carve'}
              </button>
            )}
            <button
              class={`side ${fine?.coarse ? 'primary-side' : ''}`}
              data-guide="more-detail"
              disabled={!focus}
              onClick={moreDetail}
              title="Split the triangles in this area only, so small tools have clay to work with"
            >
              More detail here
            </button>
            {fine && <p class={`side-note ${fine.coarse ? 'warn' : ''}`}>{fine.text}{fine.coarse ? ': add detail for small work' : ''}</p>}
            <button
              class={`side toggle ${project.settings.symmetry ? 'on' : ''}`}
              data-guide="mirror"
              aria-pressed={project.settings.symmetry}
              onClick={() => act(() => clay.run('symmetry', { on: !project.settings.symmetry }))}
              title="Mirror strokes (and the area) across the middle"
            >
              Mirror {project.settings.symmetry ? 'on' : 'off'}
            </button>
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
            <button class="side" disabled={!focus} onClick={() => viewport.current?.lookAtFocus()} title="Close in on the area again">
              Look at it
            </button>
            <button
              class={`side ${panel === 'proportions' || anyGuide(guides) ? 'on' : ''}`}
              data-guide="proportions"
              disabled={!model.mesh}
              onClick={() => {
                if (panel !== 'proportions' && !anyGuide(guides)) setGuides({ ...guides, face: true, shapes: true });
                setSheet(null);
                togglePanel('proportions');
              }}
              title="Lines and shapes that show where eyes, nose, ears go, and how tall a body is in heads"
            >
              Proportions…
            </button>
            <ExpressionsButton on={panel === 'expressions' || !!model.editing} disabled={!model.mesh} onClick={() => { setSheet(null); togglePanel('expressions'); }} />
          </>
        ) : painting ? (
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
              data-guide="whole-model"
              disabled={!model.mesh}
              onClick={() => act(() => clay.run('paint.all', { color: brush.paint }), `Whole model painted ${paintName}.`)}
              title="Paint the whole model with the chosen material or colour"
            >
              Whole model
            </button>
            {advanced && <button
              class={`side ${panel === 'recipe' ? 'on' : ''}`}
              disabled={!isPresetName(brush.paint)}
              onClick={() => togglePanel('recipe')}
              title="Change this material's colours and shine"
            >
              Edit material
            </button>}
            <button class={`side ${panel === 'wear' ? 'on' : ''}`} data-guide="wear" disabled={!model.mesh} onClick={() => togglePanel('wear')} title="Dirt, worn edges and grime in one tap">
              Wear…
            </button>
            {advanced && <button class={`side ${panel === 'parts' ? 'on' : ''}`} disabled={!model.mesh} onClick={() => togglePanel('parts')} title="Named parts: paint a whole part in one tap">
              Parts…
            </button>}
            <button
              class={`side toggle ${project.settings.symmetry ? 'on' : ''}`}
              data-guide="mirror"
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
              data-guide="mirror"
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
              data-guide={`detail-${d}`}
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
        <button
          class={`side ${panel === 'proportions' || anyGuide(guides) ? 'on' : ''}`}
          data-guide="proportions"
          disabled={!model.mesh}
          onClick={() => {
            if (panel !== 'proportions' && !anyGuide(guides)) setGuides({ ...guides, face: true, shapes: true });
            setSheet(null);
            togglePanel('proportions');
          }}
          title="Lines and shapes that show where eyes, nose, ears go, and how tall a body is in heads"
        >
          Proportions…
        </button>
        <ExpressionsButton on={panel === 'expressions' || !!model.editing} disabled={!model.mesh} onClick={() => { setSheet(null); togglePanel('expressions'); }} />
        <button class={`side ${panel === 'bodyparts' ? 'on' : ''}`} data-guide="bodyparts" disabled={!model.mesh} onClick={() => { setSheet(null); togglePanel('bodyparts'); }} title="Put a ready-made head or hands on a figure">
          Body parts…
        </button>
        <button class="side" onClick={() => viewport.current?.frameModel()} title="Centre the view on the model">
          Centre
        </button>
        </>
        )}
      </aside>

      <nav class="phonebar" aria-label="Workspaces and tool">
        {WORKSPACES.map((w) => (
          <button key={w.id} data-guide={`tab-${w.id}`} class={`tab ${w.id === brush.mode ? 'active' : ''}`} aria-pressed={w.id === brush.mode} onClick={() => { pickWorkspace(w.id); setSheet(null); }}>
            {w.label}
          </button>
        ))}
        <button class={`phone-tool ${sheet === 'tools' ? 'on' : ''}`} aria-expanded={sheet === 'tools'} onClick={() => setSheet((x) => (x === 'tools' ? null : 'tools'))}>
          {currentTool} ▴
        </button>
        <button class={`phone-brush ${sheet === 'brush' ? 'on' : ''}`} aria-expanded={sheet === 'brush'} onClick={() => setSheet((x) => (x === 'brush' ? null : 'brush'))}>
          More ▴
        </button>
      </nav>

      {toast && (
        <div class={`toast ${toast.error ? 'error' : ''}`} role="status" onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </div>
  );
}

function BonesSidebar({ clay, brush, setBrush, act, panel, togglePanel, onCentre }: {
  clay: Clay;
  brush: BrushSettings;
  setBrush(change: (b: BrushSettings) => BrushSettings): void;
  act: (fn: () => unknown, success?: string) => void;
  panel: PanelId | null;
  togglePanel(id: PanelId): void;
  onCentre(): void;
}) {
  const { rig, mesh } = clay.model;
  const symmetry = clay.project.settings.symmetry;
  const skinFresh = !!rig?.weights && !rig.stale;
  return (
    <>
      {brush.boneTool === 'fixup' && (
        <div class="sliders">
          <VSlider label="Size" value={brush.sizePx} min={8} max={160} step={1} format={(v) => `${Math.round(v)}`} onChange={(v) => setBrush((b) => ({ ...b, sizePx: v }))} />
          <VSlider
            label="Strength"
            value={brush.weightStrength}
            min={0.05}
            max={1}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setBrush((b) => ({ ...b, weightStrength: v }))}
          />
        </div>
      )}
      {rig && (
        <label class="bone-pick">
          <span>Bone</span>
          <select value={brush.bone} onChange={(e) => setBrush((b) => ({ ...b, bone: (e.target as HTMLSelectElement).value }))}>
            {!rig.names.includes(brush.bone) && <option value={brush.bone}>Tap a handle</option>}
            {rig.names.map((n) => <option key={n} value={n}>{boneLabel(n)}</option>)}
          </select>
        </label>
      )}
      {brush.boneTool === 'fixup' && (
        <button
          class={`side toggle ${brush.weightAdd ? 'on' : ''}`}
          aria-pressed={brush.weightAdd}
          onClick={() => setBrush((b) => ({ ...b, weightAdd: !b.weightAdd }))}
          title="More: the painted area follows the bone more. Less: it follows the bone less."
        >
          {brush.weightAdd ? 'Follow more' : 'Follow less'}
        </button>
      )}
      <button class={`side ${panel === 'template' || !rig ? 'on' : ''}`} disabled={!mesh} onClick={() => togglePanel('template')} title="Human, four-legged animal, simple prop, or none">
        Skeleton…
      </button>
      <button class="side" disabled={!rig || rig.template === 'prop'} onClick={() => act(() => clay.run('bones.fit'), 'Joints moved to the middle of each body part.')} title="Move every joint to the middle of the body part around it">
        Fit joints
      </button>
      <button
        class={`side ${rig && !skinFresh ? 'primary-side' : ''}`}
        data-guide="autoskin"
        disabled={!rig}
        onClick={() => act(() => clay.run('bones.autoskin'), 'Skin ready. Try Pose test: drag a hand or foot.')}
        title="Work out which bone moves which part of the model (adds a checkpoint first)"
      >
        Auto-skin
      </button>
      {brush.boneTool === 'pose' && (
        <button class="side" disabled={clay.pose.size === 0} onClick={() => act(() => clay.run('bones.rest'))} title="Put every bone back">
          Reset pose
        </button>
      )}
      <button
        class={`side toggle ${symmetry ? 'on' : ''}`}
        aria-pressed={symmetry}
        onClick={() => act(() => clay.run('symmetry', { on: !symmetry }))}
        title="Moving a left joint moves the right one too; the fix-up brush works on both sides"
      >
        Mirror {symmetry ? 'on' : 'off'}
      </button>
      <button class="side" onClick={onCentre} title="Centre the view on the model">Centre</button>
    </>
  );
}

/** "LeftLowerArm" → "Left lower arm". */
function boneLabel(name: string): string {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
}

function ExpressionsButton({ on, disabled, onClick }: { on: boolean; disabled: boolean; onClick(): void }) {
  return (
    <button class={`side ${on ? 'on' : ''}`} data-guide="expressions" disabled={disabled} onClick={onClick} title="Smile, open mouth, raised brows: shapes the game can mix in (blend shapes)">
      Expressions…
    </button>
  );
}
