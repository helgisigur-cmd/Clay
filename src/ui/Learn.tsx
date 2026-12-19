import { useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { describe, type Clay } from '../core/clay';
import type { Tool } from '../core/mesh/brushes';
import type { Step } from '../core/types';
import type { Area } from '../core/area';
import type { GuideSettings } from '../view/ProportionGuide';
import type { BoneToolId, BrushSettings, PaintToolId } from '../view/Viewport';
import { Handbook } from './Handbook';
import { BlockingPic, ClothLayerPic, ClothTensionPic, FaceFrontPic, FaceSidePic, FoldPic, ExpressionPic, HandStylePic, HairStagesPic, HandStagesPic, FootStylePic, LimbStylePic, TorsoStylePic } from './Pictures';

/* ==== Simple / Advanced =========================================================== */

export type Level = 'simple' | 'advanced';
const LEVEL_KEY = 'clay.level';

/** New people start in Simple: fewer tools, no script, no material editing. */
export function loadLevel(): Level {
  try {
    return localStorage.getItem(LEVEL_KEY) === 'advanced' ? 'advanced' : 'simple';
  } catch {
    return 'simple';
  }
}

export function saveLevel(level: Level): void {
  try {
    localStorage.setItem(LEVEL_KEY, level);
  } catch {
    /* private mode: Simple next time */
  }
}

/** Sculpt tools in Simple: the ones that are hard to get wrong. */
export const SIMPLE_TOOLS: Tool[] = ['add', 'carve', 'smooth', 'flatten', 'pinch', 'reset'];
export const SIMPLE_BONE_TOOLS: BoneToolId[] = ['joints', 'pose'];

/* ==== Holding a button: tool cards ================================================ */

/**
 * Props for a button that does one thing on a tap and another when held
 * (the tool card). The tap after a hold is swallowed.
 */
// Kept outside the buttons: showing the card re-renders them before the finger lifts.
let holdTimer = 0;
let held = false;

export function holdProps(onHold: () => void, ms = 450) {
  const clear = () => {
    clearTimeout(holdTimer);
    holdTimer = 0;
  };
  return {
    onPointerDown: () => {
      held = false;
      clear();
      holdTimer = window.setTimeout(() => {
        held = true;
        onHold();
      }, ms);
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu: (e: Event) => e.preventDefault(),
    onClickCapture: (e: Event) => {
      if (held) {
        held = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
  };
}

export type CardTool = { kind: 'sculpt'; tool: Tool } | { kind: 'paint'; tool: PaintToolId } | { kind: 'bones'; tool: BoneToolId };

const CARD_TEXT: Record<string, { title: string; text: string }> = {
  'sculpt:add': { title: 'Add clay', text: 'Stroke to build the surface up, a little more each time you go over it.' },
  'sculpt:carve': { title: 'Carve', text: 'Stroke to dig into the surface: cracks, eye sockets, the gaps between boards.' },
  'sculpt:smooth': { title: 'Smooth', text: 'Stroke over lumps and scratches to even them out.' },
  'sculpt:grab': { title: 'Grab', text: 'Drag to pull a whole area along with your finger, like soft taffy.' },
  'sculpt:flatten': { title: 'Flatten', text: 'Stroke to press the surface flat: cut faces on a rock, the top of a heap.' },
  'sculpt:pinch': { title: 'Pinch', text: 'Stroke along a ridge to pull it into a sharp edge.' },
  'sculpt:reset': { title: 'Reset area', text: 'Stroke over a part you spoiled to bring it back to the starting shape.' },
  'sculpt:crease': { title: 'Crease', text: 'Stroke to cut a sharp groove: an eyelid, the line between the lips, the folds of a knuckle.' },
  'sculpt:ridge': { title: 'Ridge', text: 'Stroke to raise a sharp line: a brow, a vein, the rim of a lip.' },
  'sculpt:puff': { title: 'Puff', text: 'Stroke to swell the surface gently outwards: full lips, round cheeks, fingertips.' },
  'sculpt:strands': { title: 'Strands', text: 'Stroke along the hair\'s direction: three fine grooves follow your finger, like combed hair.' },
  'paint:brush': { title: 'Brush', text: 'Paint where you stroke, with the material or colour picked below.' },
  'paint:fill': { title: 'Fill', text: 'Tap a part to colour all of it, up to its sharp edges: one board, the lid.' },
  'paint:pick': { title: 'Pick colour', text: 'Tap the model to pick up the colour there, then paint with it.' },
  'paint:soften': { title: 'Soften', text: 'Stroke over a hard line between two colours to blend it.' },
  'bones:joints': { title: 'Move joints', text: 'Drag the round handles into the middle of each elbow, knee and neck.' },
  'bones:pose': { title: 'Pose test', text: 'Drag a hand or a foot to bend the model and see that the skin follows. Nothing is saved.' },
  'bones:fixup': { title: 'Fix-up', text: 'Paint where the chosen bone should pull more, or less, when the bend looks wrong.' },
};

/** A loop of 3 seconds showing what a tool does, and one sentence. */
export function ToolCard({ tool, onClose }: { tool: CardTool; onClose(): void }) {
  const key = `${tool.kind}:${tool.tool}`;
  const t = CARD_TEXT[key];
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.tool-card')) onClose();
    };
    // Wait for the finger that opened the card to lift.
    const timer = setTimeout(() => window.addEventListener('pointerdown', close), 50);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', close);
    };
  }, [onClose]);
  return (
    <div class="tool-card" role="dialog" aria-label={t.title}>
      <ToolClip tool={tool} />
      <strong>{t.title}</strong>
      <p>{t.text}</p>
      <button class="close" onClick={onClose}>Got it</button>
    </div>
  );
}

const W = 200, H = 110, BASE = 72;

/** A surface profile as an SVG path (same commands every time, so it can animate between shapes). */
function surface(f: (x: number) => number): string {
  const pts: string[] = [];
  for (let x = 0; x <= W; x += 5) pts.push(`${x},${(BASE + f(x)).toFixed(1)}`);
  return `M0,${H} L${pts.join(' L')} L${W},${H} Z`;
}

const bump = (c: number, w: number, h: number) => (x: number) => h * Math.exp(-(((x - c) / w) ** 2));
const lumpy = (x: number) => 5 * Math.sin(x / 9) + 3 * Math.sin(x / 4.3 + 1);

const SCULPT_CLIPS: Record<Tool, [(x: number) => number, (x: number) => number]> = {
  add: [() => 0, bump(100, 28, -22)],
  carve: [() => 0, bump(100, 22, 16)],
  smooth: [lumpy, (x) => lumpy(x) * (1 - Math.exp(-(((x - 100) / 45) ** 2)))],
  grab: [() => 0, (x) => bump(120, 30, -34)(x) + bump(90, 30, -6)(x)],
  flatten: [bump(100, 45, -30), (x) => Math.max(-18, bump(100, 45, -30)(x))],
  pinch: [bump(100, 40, -18), (x) => -26 * Math.max(0, 1 - Math.abs(x - 100) / 45) ** 1.6],
  reset: [(x) => bump(70, 14, 14)(x) + bump(125, 18, -16)(x), (x) => 0.15 * (bump(70, 14, 14)(x) + bump(125, 18, -16)(x))],
  crease: [() => 0, (x) => 20 * Math.max(0, 1 - Math.abs(x - 100) / 14) ** 1.5],
  ridge: [() => 0, (x) => -20 * Math.max(0, 1 - Math.abs(x - 100) / 14) ** 1.5],
  puff: [bump(100, 30, -10), bump(100, 34, -26)],
  strands: [() => 0, (x) => [76, 100, 124].reduce((s, c) => s + 9 * Math.max(0, 1 - Math.abs(x - c) / 8) ** 1.5, 0)],
};

function ToolClip({ tool }: { tool: CardTool }) {
  const loop = { dur: '3s', repeatCount: 'indefinite' };
  const brushPath = tool.kind === 'sculpt' && tool.tool === 'grab' ? { values: '90;90;125;125;90', keyTimes: '0;0.15;0.5;0.85;1' } : { values: '40;40;160;160;40', keyTimes: '0;0.1;0.55;0.85;1' };
  let body: JSX.Element;
  if (tool.kind === 'sculpt') {
    const [before, after] = SCULPT_CLIPS[tool.tool];
    const a = surface(before), b = surface(after);
    body = (
      <>
        <path d={a} fill="#b8a48c" stroke="#e8dccb" stroke-width="1.5">
          <animate attributeName="d" values={`${a};${a};${b};${b};${a}`} keyTimes="0;0.1;0.55;0.85;1" {...loop} />
        </path>
        <circle cy={BASE - 26} r="13" fill="none" stroke="#fff" stroke-width="2" opacity="0.9">
          <animate attributeName="cx" {...brushPath} {...loop} />
        </circle>
      </>
    );
  } else if (tool.kind === 'paint') {
    const t = tool.tool;
    body = (
      <>
        <defs>
          <linearGradient id="soft" x1="0" x2="1">
            <stop offset="0.5" stop-color="#8b5e34">
              {t === 'soften' && <animate attributeName="offset" values="0.5;0.5;0.3;0.3;0.5" keyTimes="0;0.1;0.55;0.85;1" {...loop} />}
            </stop>
            <stop offset="0.5" stop-color="#2f6b4f">
              {t === 'soften' && <animate attributeName="offset" values="0.5;0.5;0.7;0.7;0.5" keyTimes="0;0.1;0.55;0.85;1" {...loop} />}
            </stop>
          </linearGradient>
        </defs>
        <rect x="20" y="30" width="160" height="60" rx="6" fill={t === 'soften' ? 'url(#soft)' : '#8b5e34'}>
          {t === 'fill' && <animate attributeName="fill" values="#8b5e34;#8b5e34;#2f6b4f;#2f6b4f;#8b5e34" keyTimes="0;0.3;0.32;0.85;1" {...loop} />}
        </rect>
        {t === 'brush' && (
          <rect x="30" y="52" height="16" rx="8" fill="#2f6b4f">
            <animate attributeName="width" values="0;0;140;140;0" keyTimes="0;0.1;0.55;0.85;1" {...loop} />
          </rect>
        )}
        {t === 'pick' && (
          <circle cx="160" cy="18" r="10" stroke="#fff" stroke-width="2">
            <animate attributeName="fill" values="#ffffff;#ffffff;#8b5e34;#8b5e34;#ffffff" keyTimes="0;0.4;0.42;0.85;1" {...loop} />
          </circle>
        )}
        <circle cy="60" r={t === 'fill' || t === 'pick' ? 6 : 12} fill="none" stroke="#fff" stroke-width="2">
          <animate
            attributeName="cx"
            {...(t === 'fill' || t === 'pick' ? { values: '100;100;100', keyTimes: '0;0.5;1' } : brushPath)}
            {...loop}
          />
        </circle>
      </>
    );
  } else {
    const t = tool.tool;
    body = (
      <>
        {t === 'fixup' && (
          <rect x="105" y="20" width="60" height="70" rx="10" fill="#ff6a3d" opacity="0.2">
            <animate attributeName="opacity" values="0.15;0.15;0.75;0.75;0.15" keyTimes="0;0.1;0.55;0.85;1" {...loop} />
          </rect>
        )}
        <g stroke="#e8dccb" stroke-width="10" stroke-linecap="round">
          <line x1="30" y1="55" x2="100" y2="55" />
          <g>
            <line x1="100" y1="55" x2="170" y2="55" />
            {t === 'pose' && <animateTransform attributeName="transform" type="rotate" values="0 100 55;0 100 55;-55 100 55;-55 100 55;0 100 55" keyTimes="0;0.1;0.55;0.85;1" {...loop} />}
          </g>
        </g>
        <circle cy="55" r="8" fill="#ffd23f" stroke="#222" stroke-width="2" cx={t === 'joints' ? undefined : 100}>
          {t === 'joints' && <animate attributeName="cx" values="125;125;100;100;125" keyTimes="0;0.1;0.55;0.85;1" {...loop} />}
        </circle>
        <circle cx="30" cy="55" r="8" fill="#ffd23f" stroke="#222" stroke-width="2" />
      </>
    );
  }
  return (
    <svg class="tool-clip" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <rect width={W} height={H} rx="10" fill="#2b2a33" />
      {body}
    </svg>
  );
}

/* ==== Tips that fade ============================================================== */

interface Tip {
  id: string;
  text: string;
  when(ctx: TipContext): boolean;
}

export interface TipContext {
  mode: BrushSettings['mode'];
  hasModel: boolean;
  portraitPhone: boolean;
  steps: number;
}

const TIPS: Tip[] = [
  { id: 'sideways', text: 'Turn your phone sideways: there is more room for the model.', when: (c) => c.portraitPhone },
  { id: 'orbit', text: 'Drag off the model to turn it. Pinch to zoom, two fingers to move.', when: (c) => c.hasModel && c.steps < 3 },
  { id: 'hold-tool', text: 'Hold a tool button to see what it does.', when: (c) => c.hasModel },
  { id: 'undo', text: 'Tap with two fingers to undo, three to redo.', when: (c) => c.hasModel && c.steps >= 2 },
  { id: 'hold-model', text: 'Hold a finger still on the model for a quick menu.', when: (c) => c.hasModel && c.steps >= 4 },
  { id: 'fill', text: 'Fill colours a whole part at once, up to its sharp edges.', when: (c) => c.mode === 'paint' },
  { id: 'bones', text: 'Pick a skeleton, check the joints sit in the middle, then Auto-skin.', when: (c) => c.mode === 'bones' },
];

const TIPS_KEY = 'clay.tips';
/** Each tip shows this many times, then never again. */
const TIP_SHOWS = 2;

function tipCounts(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(TIPS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

/** One short tip at a time, shown a couple of times ever, fading out by itself. */
export function Tips({ ctx, paused }: { ctx: TipContext; paused: boolean }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const seen = useRef(new Set<string>());
  const key = `${ctx.mode}|${ctx.hasModel}|${ctx.portraitPhone}|${Math.min(ctx.steps, 5)}`;
  useEffect(() => {
    if (paused || tip) return;
    const counts = tipCounts();
    const next = TIPS.find((t) => !seen.current.has(t.id) && (counts[t.id] ?? 0) < TIP_SHOWS && t.when(ctx));
    if (!next) return;
    const delay = setTimeout(() => {
      seen.current.add(next.id);
      counts[next.id] = (counts[next.id] ?? 0) + 1;
      try {
        localStorage.setItem(TIPS_KEY, JSON.stringify(counts));
      } catch {
        /* shown again next time */
      }
      setTip(next);
    }, 1500);
    return () => clearTimeout(delay);
  }, [key, paused, tip]);
  useEffect(() => {
    if (!tip) return;
    const t = setTimeout(() => setTip(null), 6500);
    return () => clearTimeout(t);
  }, [tip]);
  if (!tip || paused) return null;
  return (
    <div class="tip" role="status" key={tip.id} onClick={() => setTip(null)}>
      {tip.text}
    </div>
  );
}

/* ==== The game-ready meter ======================================================== */

export function ReadyMeter({ clay, act, open, onOpen }: { clay: Clay; act: (fn: () => unknown, success?: string) => void; open: boolean; onOpen(open: boolean): void }) {
  const info = describe(clay);
  const level = info.game_ready;
  const label = level === 'empty' ? 'No model' : level === 'green' ? 'Game-ready' : level === 'yellow' ? 'Check' : 'Not ready';
  return (
    <div class="meter-wrap" data-guide="meter">
      <button class={`meter ${level}`} onClick={() => onOpen(!open)} aria-expanded={open} title={info.text} disabled={level === 'empty'}>
        <span class="dot" />
        <span class="meter-label">{label}</span>
        {level !== 'empty' && <span class="meter-count">{info.game_triangles.toLocaleString('en')} triangles in game</span>}
      </button>
      {open && level !== 'empty' && (
        <div class="meter-pop" role="dialog" aria-label="Game-ready check">
          {level === 'green' ? (
            <p>Ready for the game: it stands on the ground, is centred, and fits the {info.budget} budget ({info.budget_triangles.toLocaleString('en')} triangles).</p>
          ) : (
            <ul>
              {info.issues.map((issue, i) => (
                <li key={i} class={issue.level}>
                  <span class="dot" />
                  <span>{issue.text}</span>
                  {issue.fix && (
                    <button class="primary-btn" onClick={() => act(() => clay.run(issue.fix!.command, issue.fix!.args), 'Fixed.')}>{issue.fix.label}</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p class="muted small">{info.triangles.toLocaleString('en')} triangles in the sculpt; the game file gets {info.game_triangles.toLocaleString('en')}.</p>
        </div>
      )}
    </div>
  );
}

/* ==== Send to game ================================================================ */

export interface SendOptions {
  bake: number;
  lods: boolean;
  /** Simple: keep close-up detail (bakes a 1024 texture and normal map). */
  fine?: boolean;
}

/** Was any of the model made in Close-up (more detail in one area, or strokes kept to an area)? */
export function usedCloseUp(clay: Clay): boolean {
  return clay.project.steps.some((s) => s.cmd === 'detail.local' || (s.cmd === 'sculpt' && s.args.area !== undefined));
}

const SEND_KEY = 'clay.send';

export function loadSendOptions(): SendOptions {
  try {
    const s = JSON.parse(localStorage.getItem(SEND_KEY) ?? '{}');
    return { bake: [0, 512, 1024, 2048].includes(s.bake) ? s.bake : 0, lods: s.lods === true, fine: s.fine !== false };
  } catch {
    return { bake: 0, lods: false };
  }
}

export function SendPanel({ clay, act, level, busy, onSend, onClose }: {
  clay: Clay;
  act: (fn: () => unknown, success?: string) => void;
  level: Level;
  busy: boolean;
  onSend(options: SendOptions): void;
  onClose(): void;
}) {
  const [opts, setOpts] = useState<SendOptions>(loadSendOptions);
  const info = describe(clay);
  const fineWork = usedCloseUp(clay);
  const simpleOptions: SendOptions = { bake: fineWork && opts.fine !== false ? 1024 : 0, lods: false };
  const set = (o: SendOptions) => {
    setOpts(o);
    try {
      localStorage.setItem(SEND_KEY, JSON.stringify(o));
    } catch {
      /* not remembered */
    }
  };
  return (
    <section class="panel side-panel send-panel" aria-label="Send to game">
      <header class="panel-head">
        <h2>Send to game</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <div class={`send-status ${info.game_ready}`}>
        <span class="dot" />
        {info.game_ready === 'green' ? 'Game-ready.' : info.game_ready === 'red' ? 'Not ready yet:' : 'Worth a look:'}
      </div>
      {info.issues.length > 0 && (
        <ul class="send-issues">
          {info.issues.map((issue, i) => (
            <li key={i} class={issue.level}>
              <span>{issue.text}</span>
              {issue.fix && <button onClick={() => act(() => clay.run(issue.fix!.command, issue.fix!.args), 'Fixed.')}>{issue.fix.label}</button>}
            </li>
          ))}
        </ul>
      )}
      <label class="budget">
        <span>Game budget</span>
        <select value={info.budget} onChange={(e) => act(() => clay.run('budget', { budget: (e.target as HTMLSelectElement).value }))}>
          <option value="prop">Prop · 3,000 triangles</option>
          <option value="character">Character · 10,000 triangles</option>
          <option value="hero">Hero · 25,000 triangles</option>
        </select>
      </label>
      {level === 'advanced' && (
        <>
          <label class="budget">
            <span>Paint</span>
            <select value={opts.bake} onChange={(e) => set({ ...opts, bake: Number((e.target as HTMLSelectElement).value) })}>
              <option value={0}>On the corners (small file)</option>
              <option value={512}>Baked into 512 textures</option>
              <option value={1024}>Baked into 1024 textures</option>
              <option value={2048}>Baked into 2048 textures</option>
            </select>
          </label>
          <label class="check">
            <input type="checkbox" checked={opts.lods} onChange={(e) => set({ ...opts, lods: (e.target as HTMLInputElement).checked })} />
            <span>Two lighter versions too (_lod1, _lod2), for far away</span>
          </label>
          <p class="muted small">
            Baking keeps detail the lighter game mesh would lose: the paint in one picture, and fine sculpted
            shape (creases, wrinkles, strands) in a second one, a normal map. Godot also makes its own lighter versions on import.
          </p>
        </>
      )}
      {level === 'simple' && fineWork && (
        <label class="check" data-guide="send-fine">
          <input type="checkbox" checked={opts.fine !== false} onChange={(e) => set({ ...opts, fine: (e.target as HTMLInputElement).checked })} />
          <span>Keep the fine detail from Close-up (adds two pictures to the file)</span>
        </label>
      )}
      <button class="primary-btn big" data-guide="send-save" disabled={busy || info.game_ready === 'empty'} onClick={() => onSend(level === 'advanced' ? opts : simpleOptions)}>
        Save the .glb file
      </button>
      <p class="muted small">Put it in your Godot project's folder; Godot imports it by itself.</p>
    </section>
  );
}

/* ==== The quick menu (finger held on the model) =================================== */

export function QuickMenu({ x, y, tools, onPick, onTools, onCentre, onClose }: {
  x: number;
  y: number;
  /** The tool buttons, once "Change tool" was tapped. */
  tools: JSX.Element | null;
  onPick(): void;
  onTools(): void;
  onCentre(): void;
  onClose(): void;
}) {
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.quick-menu')) onClose();
    };
    const timer = setTimeout(() => window.addEventListener('pointerdown', close), 50);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', close);
    };
  }, [onClose]);
  const left = Math.max(8, Math.min(x - 90, window.innerWidth - 188));
  const top = Math.max(8, Math.min(y - 150, window.innerHeight - 170));
  return (
    <div class={`quick-menu ${tools ? 'with-tools' : ''}`} role="menu" style={{ left: `${left}px`, top: `${top}px` }}>
      {tools ?? (
        <>
          <button role="menuitem" onClick={onPick}>Pick colour here</button>
          <button role="menuitem" onClick={onTools}>Change tool</button>
          <button role="menuitem" onClick={onCentre}>Centre view here</button>
        </>
      )}
    </div>
  );
}

/* ==== Guided projects ============================================================= */

export interface GuideContext {
  clay: Clay;
  brush: BrushSettings;
  /** Steps of the project from where this guide step started. */
  newSteps: Step[];
  /** Files sent to the game since this guide step started. */
  sent: number;
  panel: string | null;
  /** The Close-up area, if one is picked. */
  focus: Area | null;
  /** Proportion guides shown on the model. */
  guides: GuideSettings;
}

interface GuideStep {
  text: string;
  /** data-guide names of the buttons to light up (the first one found shows). */
  show: string[];
  /** When the step is done. Steps without it are for reading: they have a Next button. */
  done?: (c: GuideContext) => boolean;
  /** A picture that explains the step. */
  pic?: () => JSX.Element;
}

interface Guide {
  id: string;
  title: string;
  blurb: string;
  /** Projects make a whole model; techniques teach one way of sculpting. */
  kind: 'project' | 'technique';
  steps: GuideStep[];
}

const did = (c: GuideContext, cmd: string, pred: (args: Record<string, unknown>) => boolean = () => true, n = 1) =>
  c.newSteps.filter((s) => s.cmd === cmd && pred(s.args)).length >= n;
const stroke = (tool: string, n = 1) => (c: GuideContext) => did(c, 'sculpt', (a) => a.tool === tool, n);
const painted = (preset: string) => (c: GuideContext) =>
  c.newSteps.some((s) => s.cmd.startsWith('paint.') && s.args.preset === preset);

const shapeStep = (shape: string, label: string): GuideStep => ({
  text: `Tap New shape, then ${label}.`,
  show: [`shape-${shape}`, 'new-shape'],
  done: (c) => c.clay.model.shape === shape && c.newSteps.some((s) => s.cmd === 'new'),
});
const tabStep = (mode: 'sculpt' | 'closeup' | 'paint' | 'bones', text: string): GuideStep => ({
  text,
  show: [`tab-${mode}`],
  done: (c) => c.brush.mode === mode,
});
/** Technique lessons work on any figure: the one already there, or a new one. */
const figureStep: GuideStep = {
  text: 'Start from a figure: tap New shape, then Figure. (Already have a figure? It counts.)',
  show: ['shape-figure', 'new-shape'],
  done: (c) => c.clay.model.shape === 'figure',
};
const mirrorStep: GuideStep = {
  text: 'Turn Mirror on, so both sides match.',
  show: ['mirror'],
  done: (c) => c.clay.project.settings.symmetry,
};
/** Where on a standing figure a Close-up area is, as fractions of the model's box (x: 0 middle .. 1 side, y: 0 feet .. 1 top). */
type Spot = (x: number, y: number) => boolean;
const SPOTS: Record<string, { regions: string[]; spot: Spot }> = {
  head: { regions: ['head'], spot: (_x, y) => y > 0.84 },
  torso: { regions: [], spot: (x, y) => x < 0.15 && y > 0.45 && y < 0.8 },
  arm: { regions: [], spot: (x, y) => x > 0.2 && x < 0.75 && y > 0.7 },
  leg: { regions: [], spot: (_x, y) => y < 0.4 },
  hand: { regions: ['hands', 'left hand', 'right hand'], spot: (x, y) => x > 0.75 && y > 0.7 },
};
/** Pick a Close-up area on one part of a figure (by its chip, or by tapping there). */
const focusStep = (part: keyof typeof SPOTS, text: string, show: string[] = []): GuideStep => ({
  text,
  show: [...SPOTS[part].regions.map((r) => `part-${r.replace(/ /g, '-')}`), ...show],
  done: (c) => {
    const f = c.focus;
    if (!f) return false;
    if ('region' in f) return SPOTS[part].regions.includes(f.region);
    const box = c.clay.model.mesh?.bounds();
    if (!box) return false;
    const half = Math.max(1e-6, (box.max.x - box.min.x) / 2);
    const cx = (box.max.x + box.min.x) / 2;
    return SPOTS[part].spot(Math.abs(f.at[0] - cx) / half, (f.at[1] - box.min.y) / Math.max(1e-6, box.max.y - box.min.y));
  },
});
const detailStep = (n: number): GuideStep => ({
  text: `Tap More detail here${n > 1 ? `, ${n === 2 ? 'twice' : `${n} times`}` : ''}: small tools need small triangles.`,
  show: ['more-detail'],
  done: (c) => did(c, 'detail.local', () => true, n),
});
const sendStep: GuideStep = {
  text: 'Tap Send to game, then Save the .glb file. That is your game model.',
  show: ['send-save', 'send'],
  done: (c) => c.sent > 0,
};

export const GUIDES: Guide[] = [
  {
    id: 'rock',
    kind: 'project',
    title: '1. A rock',
    blurb: 'Five minutes. Flatten, carve and paint a stone for the ground.',
    steps: [
      shapeStep('sphere', 'Sphere'),
      { text: 'Pick Flatten. Press a few flat faces onto it, from different sides, like broken stone.', show: ['tool-flatten'], done: stroke('flatten', 3) },
      { text: 'Pick Carve. Scratch two or three cracks.', show: ['tool-carve'], done: stroke('carve', 2) },
      tabStep('paint', 'Go to Paint.'),
      { text: 'Tap Stone, then Whole model.', show: ['paint-stone', 'whole-model'], done: painted('stone') },
      { text: 'Tap Wear… and add Dirt in cracks.', show: ['wear-dirt_in_cracks', 'wear'], done: (c) => did(c, 'paint.wear') },
      sendStep,
    ],
  },
  {
    id: 'crate',
    kind: 'project',
    title: '2. A crate full of earth',
    blurb: 'Ten minutes. Dig into a crate, heap up earth, paint it and make it dirty.',
    steps: [
      shapeStep('crate', 'Crate'),
      { text: 'Under Detail, tap Med: more clay to dig into.', show: ['detail-medium'], done: (c) => c.clay.model.detail !== 'low' },
      { text: 'Pick Carve. Push Strength up on the right, then go back and forth over the top until a hollow shows (about 6 strokes).', show: ['tool-carve'], done: stroke('carve', 5) },
      { text: 'Pick Add clay. Stroke in the middle of the hollow until the earth heaps up (about 6 strokes).', show: ['tool-add'], done: stroke('add', 5) },
      { text: 'Pick Smooth. Stroke over the heap so it looks soft.', show: ['tool-smooth'], done: stroke('smooth') },
      tabStep('paint', 'Go to Paint.'),
      { text: 'Tap Earth, below the model.', show: ['paint-earth'], done: (c) => c.brush.paint === 'earth' },
      { text: 'Pick Brush and paint the earth over the heap.', show: ['tool-brush'], done: painted('earth') },
      { text: 'Tap Wear… and add Dirt in cracks: the boards get dirty between them.', show: ['wear-dirt_in_cracks', 'wear'], done: (c) => did(c, 'paint.wear') },
      { text: 'Look at the dot at the top left: green means game-ready. If not, tap it and tap the fix.', show: ['meter'], done: (c) => describe(c.clay).game_ready === 'green' },
      sendStep,
    ],
  },
  {
    id: 'face',
    kind: 'project',
    title: '3. A simple face',
    blurb: 'Fifteen minutes. Eyes, nose and mouth, mirrored.',
    steps: [
      shapeStep('sphere', 'Sphere'),
      { text: 'Turn Mirror on: what you do on one side happens on the other.', show: ['mirror'], done: (c) => c.clay.project.settings.symmetry },
      { text: 'Under Detail, tap Med.', show: ['detail-medium'], done: (c) => c.clay.model.detail !== 'low' },
      { text: 'Pick Carve. Make an eye socket on one side of the front; the other appears.', show: ['tool-carve'], done: stroke('carve') },
      { text: 'Pick Add clay. Build a nose down the middle, and brows over the eyes.', show: ['tool-add'], done: stroke('add', 2) },
      { text: 'Pick Carve again and draw a mouth.', show: ['tool-carve'], done: stroke('carve') },
      { text: 'Pick Smooth and soften anything too rough.', show: ['tool-smooth'], done: stroke('smooth') },
      tabStep('paint', 'Go to Paint.'),
      { text: 'Tap Pale skin, then Whole model.', show: ['paint-pale_skin', 'whole-model'], done: painted('pale_skin') },
      sendStep,
    ],
  },
  {
    id: 'sailor',
    kind: 'project',
    title: '4. A sailor with bones',
    blurb: 'Twenty minutes. Dress a figure, give it a skeleton, and bend it.',
    steps: [
      shapeStep('figure', 'Figure'),
      tabStep('paint', 'Go to Paint.'),
      { text: 'Tap Cloth and brush on a shirt and trousers.', show: ['paint-cloth'], done: painted('cloth') },
      { text: 'Tap Pale skin and brush the face and hands.', show: ['paint-pale_skin'], done: painted('pale_skin') },
      tabStep('bones', 'Go to Bones.'),
      { text: 'Pick Human.', show: ['template-human'], done: (c) => c.clay.model.rig?.template === 'human' },
      { text: 'Check the yellow handles sit in the middle of the elbows and knees (drag any that do not). Then tap Auto-skin.', show: ['autoskin'], done: (c) => !!c.clay.model.rig?.weights && !c.clay.model.rig.stale },
      { text: 'Pick Pose test and drag a hand: the arm should bend cleanly.', show: ['tool-pose'], done: (c) => c.clay.pose.size > 0 },
      { text: 'A figure needs the Character budget: if the dot at the top left is yellow, tap it and tap the fix.', show: ['meter'], done: (c) => c.clay.project.settings.budget !== 'prop' },
      sendStep,
    ],
  },
  /* ---- Techniques: how sculptors shape clay, one subject at a time ---- */
  {
    id: 'blocking',
    kind: 'technique',
    title: 'Big shapes first',
    blurb: 'How every sculptor starts: the whole shape from all sides, before any detail.',
    steps: [
      {
        text: 'Sculptors work from big to small. Get the overall shape right from every side first; detail on a wrong shape is wasted work.',
        show: [],
        pic: () => <BlockingPic />,
      },
      shapeStep('sphere', 'Sphere'),
      mirrorStep,
      { text: 'Pick Add clay and make the brush big (Size, on the right). Build the big masses: a brow across the front, cheeks, a jaw underneath.', show: ['tool-add'], done: stroke('add', 3) },
      { text: 'Pick Pinch and pull the jaw in a little towards the chin, so the head narrows downwards.', show: ['tool-pinch'], done: stroke('pinch') },
      { text: 'Use the Turn slider at the bottom: look from the side and from above. Fix what looks wrong with big strokes. Then tap Next.', show: [] },
      { text: 'Pick Smooth and blend the masses together. Smooth often: lumpy clay hides the shape.', show: ['tool-smooth'], done: stroke('smooth') },
      { text: 'Only now go small: features belong in Close-up. Try the lesson "A face in proportion" next.', show: [] },
    ],
  },
  {
    id: 'face-guides',
    kind: 'technique',
    title: 'A face in proportion',
    blurb: 'Use the proportion guides to place eyes, nose, mouth and ears, then sculpt them with the fine tools.',
    steps: [
      figureStep,
      mirrorStep,
      tabStep('closeup', 'Go to Close-up.'),
      focusStep('head', 'Tap Head (or tap the face) to work on it.'),
      detailStep(2),
      {
        text: 'Tap Proportions… and turn on Face lines and Eyes, nose, ears. Blue shapes show where features go.',
        show: ['guide-face', 'proportions'],
        done: (c) => c.guides.face && c.guides.shapes,
        pic: () => <FaceFrontPic />,
      },
      {
        text: 'Read the lines: eyes halfway down the head; the face in thirds (hairline, brow, nose, chin); one eye-width between the eyes. Close the panel to sculpt.',
        show: [],
        pic: () => <FaceFrontPic />,
      },
      { text: 'Pick Carve. Make the eye sockets: small circles around each blue eyeball, tucked under the brow line.', show: ['fine-carve'], done: stroke('carve') },
      { text: 'Pick Add clay, lower Strength, and dab a small ball into each socket for the eyeball.', show: ['fine-add'], done: stroke('add') },
      { text: 'Pick Ridge and draw along the brow line, over each eye: the brow ridge that shades the eyes.', show: ['fine-ridge'], done: stroke('ridge') },
      { text: 'Pick Add clay. Build the nose inside the blue nose shape: short strokes from between the eyes down to the nose line.', show: ['fine-add'], done: stroke('add', 2) },
      { text: 'Pick Pinch and run it down the bridge of the nose to make it narrow and sharp.', show: ['fine-pinch'], done: stroke('pinch') },
      { text: 'Pick Crease and draw the mouth on the mouth line. Its corners sit under the middle of each eye.', show: ['fine-crease'], done: stroke('crease') },
      { text: 'Pick Puff and swell the lips just above and below the crease; the lower lip a little fuller.', show: ['fine-puff'], done: stroke('puff') },
      {
        text: 'Ears: turn the model to the side. Pick Add clay and fill the blue ear (brow line down to nose line, just behind the middle).',
        show: ['fine-add'],
        done: stroke('add'),
        pic: () => <FaceSidePic />,
      },
      { text: 'Pick Crease and draw a C inside the ear for its rim, and a short line in front for the opening.', show: ['fine-crease'], done: stroke('crease') },
      { text: 'Pick Smooth and soften anything too rough.', show: ['fine-smooth'], done: stroke('smooth') },
      { text: 'Now turn the guides off (Proportions…) and look from the side and from below. The rules are a start: trust your eye.', show: ['proportions'] },
    ],
  },
  {
    id: 'clothes',
    kind: 'technique',
    title: 'Clothes and folds',
    blurb: 'Make a shirt and trousers out of clay: a cloth layer, hems, and the folds that tell what the cloth is doing.',
    steps: [
      figureStep,
      mirrorStep,
      {
        text: 'Clothes are a second layer of clay over the body. Folds start where cloth is held or bent (shoulders, armpits, elbows, waist, knees) and run to where it hangs or bunches.',
        show: [],
        pic: () => <ClothTensionPic />,
      },
      tabStep('sculpt', 'Go to Sculpt.'),
      { text: 'Pick Add clay. Make the brush big and stroke over the chest, belly and back: the shirt layer.', show: ['tool-add'], done: stroke('add', 3) },
      { text: 'Pick Flatten and press the shirt smooth, so it reads as cloth, not muscle.', show: ['tool-flatten'], done: stroke('flatten') },
      tabStep('closeup', 'Go to Close-up.'),
      focusStep('torso', 'Tap the waist to work on it.'),
      detailStep(1),
      {
        text: 'Pick Crease and draw the bottom edge of the shirt all the way round: the hem. Cloth has a clear step where it ends.',
        show: ['fine-crease'],
        done: stroke('crease'),
        pic: () => <ClothLayerPic />,
      },
      { text: 'Pick Pinch and go along the hem to make its edge crisp.', show: ['fine-pinch'], done: stroke('pinch') },
      { text: 'Crease a collar round the neck and a line down the front where the shirt opens.', show: ['fine-crease'], done: stroke('crease') },
      { text: 'Pick Puff and dab small buttons down the opening.', show: ['fine-puff'], done: stroke('puff', 2) },
      focusStep('arm', 'Tap Whole model, then tap an elbow to work there.', ['closeup-whole']),
      {
        text: 'Zigzag folds: Crease 3 or 4 short lines across the inside of the elbow, alternating their angle like a Z. That is cloth pushed together.',
        show: ['fine-crease'],
        done: stroke('crease', 3),
        pic: () => <FoldPic kind="zigzag" />,
      },
      {
        text: 'Spiral folds: Ridge 2 or 3 curved lines that wrap diagonally round the forearm, all leaning the same way.',
        show: ['fine-ridge'],
        done: stroke('ridge', 2),
        pic: () => <FoldPic kind="spiral" />,
      },
      { text: 'Crease a cuff round the wrist, a finger-width up from the hand.', show: ['fine-crease'], done: stroke('crease') },
      focusStep('leg', 'Tap Whole model, then tap a lower leg.', ['closeup-whole']),
      {
        text: 'Pipe folds: Ridge straight down from the knee to the ankle a few times, spreading apart, then Crease between them. Trousers hang.',
        show: ['fine-ridge'],
        done: stroke('ridge', 2),
        pic: () => <FoldPic kind="pipe" />,
      },
      { text: 'Pick Puff and swell the cloth a little where it bunches on the shoe.', show: ['fine-puff'], done: stroke('puff') },
      { text: 'Pick Smooth and soften the folds a touch: cloth is soft, only creases are sharp.', show: ['fine-smooth'], done: stroke('smooth') },
      tabStep('paint', 'Go to Paint.'),
      { text: 'Tap Cloth and brush it over the shirt and trousers. Wear… then Dirt in cracks makes the folds show.', show: ['paint-cloth'], done: painted('cloth') },
      { text: 'Tip: game characters read best with a few big folds, not many small ones. When you send, keep "fine detail" on: folds become a normal map.', show: [] },
    ],
  },
  {
    id: 'hair',
    kind: 'technique',
    title: 'Hair',
    blurb: 'Sculpt hair the way sculptors do: one mass, then big clumps, then strands.',
    steps: [
      figureStep,
      mirrorStep,
      tabStep('closeup', 'Go to Close-up.'),
      focusStep('head', 'Tap Head (or the top of the head).'),
      detailStep(2),
      {
        text: 'Hair is a shape before it is strands: a helmet of clay sitting over the skull, about a finger thick. Then split it into clumps, then add strands.',
        show: [],
        pic: () => <HairStagesPic />,
      },
      { text: 'Pick Add clay and build the hair mass over the top and back of the head. The hairline sits a third of the face above the brow.', show: ['fine-add'], done: stroke('add', 3) },
      { text: 'Pick Smooth: make the mass one clean shape.', show: ['fine-smooth'], done: stroke('smooth') },
      { text: 'Pick Crease and split the mass into 5–8 big clumps, all flowing from the crown or the parting.', show: ['fine-crease'], done: stroke('crease', 4) },
      { text: 'Pick Ridge and run it along the middle of a few clumps so they look round.', show: ['fine-ridge'], done: stroke('ridge', 2) },
      { text: 'Pick Strands and brush along the clumps, in the direction the hair flows.', show: ['fine-strands'], done: stroke('strands', 3) },
      { text: 'Pick Pinch and pinch the ends of the clumps into points.', show: ['fine-pinch'], done: stroke('pinch', 2) },
      tabStep('paint', 'Go to Paint, pick a colour and brush the hair.'),
      { text: 'Pick Brush and brush the hair colour on. A slightly darker colour in the creases makes it look deeper.', show: ['tool-brush'], done: (c) => did(c, 'paint.brush') },
    ],
  },
  {
    id: 'hands',
    kind: 'technique',
    title: 'Hands and fingers',
    blurb: 'Turn a mitten hand into fingers with creases, pinches and puffs.',
    steps: [
      figureStep,
      mirrorStep,
      tabStep('closeup', 'Go to Close-up.'),
      focusStep('hand', 'Tap a hand (or Hands, if your figure has bones).'),
      detailStep(3),
      {
        text: 'A hand is a mitten first. The fingers are about as long as the palm, and the knuckles sit in an arc, not a straight line.',
        show: [],
        pic: () => <HandStagesPic />,
      },
      { text: 'Pick Crease and draw three lines from the fingertips back to the knuckles: four fingers.', show: ['fine-crease'], done: stroke('crease', 3) },
      { text: 'Pick Pinch and go along each line to open the gaps between the fingers.', show: ['fine-pinch'], done: stroke('pinch', 2) },
      { text: 'Pick Puff and dab the knuckles and the pads of the fingertips.', show: ['fine-puff'], done: stroke('puff', 2) },
      { text: 'Pick Crease and draw short lines across each finger for the joints, and two lines across the palm.', show: ['fine-crease'], done: stroke('crease', 2) },
      { text: 'Pick Smooth and soften it. In a game small fingers blur together, so keep the gaps deep and paint them a little darker.', show: ['fine-smooth'], done: stroke('smooth') },
    ],
  },
  {
    id: 'parts',
    kind: 'technique',
    title: 'A character from parts',
    blurb: 'Put a ready-made head, torso, arms, legs, hands and feet on a figure, then work on each part on its own.',
    steps: [
      figureStep,
      {
        text: 'Game characters are often built from parts that fit one skeleton: a head, a torso, arms, legs, hands and feet. Each part starts from a good model in the right proportions. Work from the body outwards: hands and feet last, so they fit the wrists and ankles.',
        show: [],
        pic: () => <FaceFrontPic />,
      },
      { text: 'Tap Body parts… on the right. You see a map of the character.', show: ['bodyparts'], done: (c) => c.panel === 'bodyparts' || c.clay.model.regions.has('head') },
      {
        text: 'The head is picked on the map. Choose Realistic head (or Cartoon) and tap Put on. The old head comes off at the neck.',
        show: ['part-put-on'],
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && st.args.part === 'head'),
      },
      {
        text: 'Tap Torso on the map, pick Broad or Curvy torso and Put on. It is cut away at the neck, both shoulders and both hips, and the new one fits there.',
        show: ['map-torso', 'part-put-on'],
        pic: () => <TorsoStylePic />,
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && st.args.part === 'torso'),
      },
      {
        text: 'Tap Arm on the map, pick Lean or Strong arm and Put on. An arm goes from the shoulder to the wrist: a shoulder cap, biceps in front, triceps behind, a narrow elbow.',
        show: ['map-leftArm', 'part-put-on'],
        pic: () => <LimbStylePic />,
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && st.args.part === 'arm'),
      },
      {
        text: 'Tap Leg on the map, pick Lean or Strong leg and Put on. A leg goes from the hip to just above the ankle: see the kneecap, and the calf lower on the inside than the outside.',
        show: ['map-leftLeg', 'part-put-on'],
        pic: () => <LimbStylePic leg />,
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && st.args.part === 'leg'),
      },
      {
        text: 'Now tap Left at the end of the arms (the character\'s left hand is on your right), pick a hand and Put on. Both hands go on, mirrored, and fit the new wrists.',
        show: ['map-left', 'part-put-on'],
        pic: () => <HandStylePic />,
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && st.args.part === 'hand'),
      },
      {
        text: 'Tap Left down by the legs (a foot), pick Bare foot or Boot and Put on. Both feet go on, standing on the ground.',
        show: ['map-leftFoot', 'part-put-on'],
        pic: () => <FootStylePic />,
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && st.args.part === 'foot'),
      },
      {
        text: 'Look at the neck, shoulders, wrists and hips: you can see where the parts meet. Tap Melt joins: the lines melt away and the character is one piece of clay.',
        show: ['part-fuse'],
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.fuse'),
      },
      {
        text: 'Tap Head on the map, then Work on it. Close-up opens on the head alone: the tools only reach the head.',
        show: ['map-head', 'part-work-on'],
        done: (c) => c.brush.mode === 'closeup' && !!c.focus && 'region' in c.focus && c.focus.region === 'head',
      },
      {
        text: 'Shape it your way: Add clay for a stronger brow, Grab to lengthen the nose, Smooth. The proportions are already right, so you can concentrate on character.',
        show: ['fine-smooth', 'tool-add'],
        done: (c) => c.newSteps.filter((st) => st.cmd === 'sculpt').length >= 2,
      },
    ],
  },
  {
    id: 'my-parts',
    kind: 'technique',
    title: 'Your own parts',
    blurb: 'Save a head (or a nose, ears, a hand, a boot …) you sculpted, and put it on another character.',
    steps: [
      figureStep,
      {
        text: 'A part you sculpted once can go on every character: save it to your parts. It is kept in its place (from the chin, the wrist, the hip …) and in its size, so on another figure it lands in the same place and grows or shrinks with it.',
        show: [],
        pic: () => <FaceFrontPic />,
      },
      { text: 'Tap Body parts… on the right.', show: ['bodyparts'], done: (c) => c.panel === 'bodyparts' },
      {
        text: 'With Head picked on the map, tap Put on. (In your own work you would now shape it in Close-up and paint it: all of that is saved with it.)',
        show: ['part-put-on'],
        done: (c) => c.clay.model.regions.has('head'),
      },
      {
        text: 'Under Your heads, tap Save this head to your parts…, give it a name and tap Save. It gets a picture, and it stays on this device.',
        show: ['part-save', 'part-save-ok'],
        done: (c) => c.clay.library.list().some((e) => e.kind === 'head'),
      },
      {
        text: 'Now a new character: tap New shape, then Figure.',
        show: ['new-shape', 'shape-figure'],
        done: (c) => c.clay.model.shape === 'figure' && !c.clay.model.regions.has('head'),
      },
      {
        text: 'Open Body parts… again. Under Your heads, tap your head, then tap Put on. It is sized to this figure and fitted to its neck.',
        show: ['bodyparts', 'my-parts', 'part-put-on'],
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && !!st.args.saved),
      },
      {
        text: 'Noses go in your parts too. Tap the small nose on the map\'s head, then under Your noses tap Save this nose to your parts…, name it and tap Save.',
        show: ['map-nose', 'part-save', 'part-save-ok'],
        done: (c) => c.clay.library.list().some((e) => e.kind === 'nose'),
      },
      {
        text: 'Ears as well: tap the ear on the right of the map\'s head (the character\'s left ear), then Save this ear to your parts…, name it and tap Save.',
        show: ['map-leftEar', 'part-save', 'part-save-ok'],
        done: (c) => c.clay.library.list().some((e) => e.kind === 'ear'),
      },
      {
        text: 'Try it on another face: tap Head on the map, pick the Cartoon head and tap Put on.',
        show: ['map-head', 'part-head-cartoon', 'part-put-on'],
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && st.args.part === 'head' && st.args.style === 'cartoon'),
      },
      {
        text: 'Now tap the nose on the map, pick your nose and tap Put on. The cartoon nose goes and yours takes its place, sized to this head, with its bottom where the old one\'s was.',
        show: ['map-nose', 'my-parts', 'part-put-on'],
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && (st.args.saved as { kind?: string } | undefined)?.kind === 'nose'),
      },
      {
        text: 'And the ears: tap an ear on the map, pick your ear and tap Put on. With Both ears ticked, the cartoon ears go and yours take their place, the right one mirrored.',
        show: ['map-leftEar', 'my-parts', 'part-put-on'],
        done: (c) => c.newSteps.some((st) => st.cmd === 'part.add' && (st.args.saved as { kind?: string } | undefined)?.kind === 'ear'),
      },
      {
        text: 'Melt the joins when all your parts are on. A saved hand, foot, arm or leg goes on both sides, mirrored. To take a part to another device, pick it and tap Save as file; there, tap Add from file….',
        show: ['part-fuse'],
      },
    ],
  },
  {
    id: 'expressions',
    kind: 'technique',
    title: 'Expressions: a face that talks',
    blurb: 'Make a smile and an open mouth the game can mix in (blend shapes).',
    steps: [
      figureStep,
      {
        text: 'An expression is the same face shaped another way. Your model stays neutral; the game slides each expression in and out, so a face can smile, talk and frown.',
        show: [],
        pic: () => <ExpressionPic />,
      },
      { text: 'Tap Expressions… on the right.', show: ['expressions'], done: (c) => c.panel === 'expressions' || c.clay.model.expressions.length > 0 },
      {
        text: 'Under New expression, tap Smile. Clay finds the mouth and cheeks with the proportion rules and makes a first try.',
        show: ['expr-new-smile'],
        done: (c) => c.clay.model.expressions.length > 0,
      },
      {
        text: 'Move its slider to about halfway. That is what the game does: 0 is the neutral face, 100% the full smile.',
        show: [],
        done: (c) => [...c.clay.expressionMix.values()].some((w) => w > 0.1 && w < 0.9),
      },
      { text: 'Tap Sculpt under the smile to shape it yourself.', show: ['expr-sculpt-Smile'], done: (c) => !!c.clay.model.editing },
      {
        text: 'Pick Add clay and push the cheeks up under the eyes: a real smile lifts the cheeks too. Mirror keeps both sides even.',
        show: ['tool-add'],
        done: stroke('add', 2),
      },
      { text: 'Tap Done. The smile is kept and the face goes back to neutral.', show: ['expression-done'], done: (c) => !c.clay.model.editing },
      {
        text: 'Now tap Mouth open. With Mouth open, Ee and Oo a character can talk; in Godot they are blend shapes you can animate.',
        show: ['expr-new-jaw_open'],
        done: (c) => c.clay.model.expressions.length >= 2,
      },
    ],
  },
  {
    id: 'eyes',
    kind: 'technique',
    title: 'Eyes that blink and look',
    blurb: 'Put loose eyeballs and lids in a head, then make it blink, wink and look around.',
    steps: [
      figureStep,
      {
        text: 'Real eyes are balls that turn in their sockets, with lids that slide over them. In a game the balls turn with eye bones (or a Look expression) and the lids close with a Blink expression.',
        show: [],
        pic: () => <FaceFrontPic />,
      },
      { text: 'Tap Body parts… on the right.', show: ['bodyparts'], done: (c) => c.panel === 'bodyparts' || c.clay.model.regions.has('left_eye') },
      {
        text: 'A ready-made head has round eyes in its sockets to start from. Keep Head picked on the map and tap Put on (or skip this if your head has eyes already).',
        show: ['part-put-on'],
        done: (c) => c.clay.model.regions.has('head') || c.clay.model.regions.has('left_eye'),
      },
      { text: 'Tap the two little eyes on the map.', show: ['map-eyes'], done: (c) => c.clay.model.regions.has('left_eye') || !!document.querySelector('[data-guide="eyes-add"]') },
      {
        text: 'Pick an iris colour and tap Put in eyes. The skin round each eye becomes the lids, with an almond-shaped opening, and a glossy ball goes in behind.',
        show: ['eyes-add'],
        done: (c) => c.clay.model.regions.has('left_eye'),
      },
      { text: 'Now tap Expressions… on the right.', show: ['expressions'], done: (c) => c.panel === 'expressions' || c.clay.model.expressions.length > 0 },
      {
        text: 'Under Eyes, tap Blink. The lids turn about the middle of each eye, so they slide down over the balls. Move its slider to see it close.',
        show: ['expr-new-blink'],
        done: (c) => c.clay.model.expressions.some((e) => e.name.startsWith('Blink')),
      },
      {
        text: 'Tap Look left. Only the balls turn. With Look left, right, up and down the game can make the eyes follow something.',
        show: ['expr-new-look_left'],
        done: (c) => c.clay.model.expressions.some((e) => e.name.startsWith('Look')),
      },
      {
        text: 'Squint (lower lids up) goes with a smile; Wide goes with surprise. Mix them with the sliders. In Bones, the Human skeleton now has LeftEye and RightEye too.',
        show: ['expr-new-squint'],
        done: (c) => c.clay.model.expressions.length >= 3,
      },
    ],
  },
];

const GUIDE_KEY = 'clay.guide';

export function loadGuide(): { id: string; step: number } | null {
  try {
    const g = JSON.parse(localStorage.getItem(GUIDE_KEY) ?? 'null');
    return g && GUIDES.some((x) => x.id === g.id) && typeof g.step === 'number' ? g : null;
  } catch {
    return null;
  }
}

export function saveGuide(g: { id: string; step: number } | null): void {
  try {
    localStorage.setItem(GUIDE_KEY, JSON.stringify(g));
  } catch {
    /* not remembered */
  }
}

/** Projects, technique lessons and the handbook. */
export function GuidePicker({ onStart, onClose }: { onStart(id: string): void; onClose(): void }) {
  const [tab, setTab] = useState<'project' | 'technique' | 'handbook'>(() => {
    try {
      const t = localStorage.getItem(LEARN_TAB_KEY);
      return t === 'technique' || t === 'handbook' ? t : 'project';
    } catch {
      return 'project';
    }
  });
  const pick = (t: typeof tab) => {
    setTab(t);
    try {
      localStorage.setItem(LEARN_TAB_KEY, t);
    } catch {
      /* not remembered */
    }
  };
  return (
    <section class="panel side-panel guide-picker" aria-label="Learn">
      <header class="panel-head">
        <h2>Learn</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <div class="learn-tabs" role="tablist">
        {(['project', 'technique', 'handbook'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} class={tab === t ? 'on' : ''} data-guide={`learn-${t}`} onClick={() => pick(t)}>
            {t === 'project' ? 'Projects' : t === 'technique' ? 'Techniques' : 'Handbook'}
          </button>
        ))}
      </div>
      {tab === 'handbook' ? (
        <Handbook />
      ) : (
        <>
          <p class="muted">
            {tab === 'project'
              ? 'Make a whole model, step by step. Each step lights up the one button you need. Undo is always there.'
              : 'Short lessons on how sculptors shape faces, clothes, hair and hands, using the Close-up tools and the proportion guides.'}
          </p>
          <ul>
            {GUIDES.filter((g) => g.kind === tab).map((g) => (
              <li key={g.id}>
                <button data-guide={`lesson-${g.id}`} onClick={() => onStart(g.id)}>
                  <strong>{g.title}</strong>
                  <span class="muted">{g.blurb}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const LEARN_TAB_KEY = 'clay.learnTab';

/** The current step of a guided project, with the button it needs lit up. */
export function GuideCard({ guideId, step, ctx, onStep, onStop }: {
  guideId: string;
  step: number;
  ctx: GuideContext;
  onStep(step: number): void;
  onStop(): void;
}) {
  const guide = GUIDES.find((g) => g.id === guideId)!;
  const finished = step >= guide.steps.length;
  const s = guide.steps[Math.min(step, guide.steps.length - 1)];
  const reading = !finished && !s.done;
  const done = !finished && !!s.done?.(ctx);
  // Move on by itself a moment after the step is done.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => onStep(step + 1), 900);
    return () => clearTimeout(t);
  }, [done, step]);
  // Light up the button this step needs.
  useEffect(() => {
    if (finished || done || !s.show.length) return;
    let lit: Element | null = null;
    const light = () => {
      const el = s.show.map((k) => document.querySelector(`[data-guide="${k}"]`)).find((e) => e && (e as HTMLElement).offsetParent !== null) ?? null;
      if (el === lit) return;
      lit?.classList.remove('guide-glow');
      lit = el;
      lit?.classList.add('guide-glow');
    };
    light();
    const timer = setInterval(light, 400);
    return () => {
      clearInterval(timer);
      lit?.classList.remove('guide-glow');
    };
  }, [guideId, step, finished, done]);
  return (
    <div class={`guide-card ${done ? 'done' : ''}`} role="status" aria-live="polite">
      <div class="guide-head">
        <strong>{guide.title}</strong>
        <span class="muted">{finished ? 'Done' : `Step ${step + 1} of ${guide.steps.length}`}</span>
        <button class="close" onClick={onStop}>{finished ? 'Close' : 'Stop'}</button>
      </div>
      {finished ? (
        <p>
          {guide.kind === 'project'
            ? 'Well done: your model is in a .glb file, ready for Godot. Try the next project, or keep shaping this one.'
            : 'Lesson done. Try it again on your own model, or open the Handbook (Learn) for more.'}
        </p>
      ) : (
        <p>{done ? '✓ ' : ''}{s.text}</p>
      )}
      {!finished && s.pic && <div class="guide-pic">{s.pic()}</div>}
      {!finished && (
        <div class="guide-nav">
          <button disabled={step === 0} onClick={() => onStep(step - 1)}>Back</button>
          <div class="guide-dots" aria-hidden="true">
            {guide.steps.map((_, i) => <span key={i} class={i < step ? 'past' : i === step ? 'now' : ''} />)}
          </div>
          <button class={reading ? 'primary' : ''} onClick={() => onStep(step + 1)}>{reading ? 'Next' : 'Skip'}</button>
        </div>
      )}
    </div>
  );
}
