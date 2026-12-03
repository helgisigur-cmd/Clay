import { useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { describe, type Clay } from '../core/clay';
import type { Tool } from '../core/mesh/brushes';
import type { Step } from '../core/types';
import type { BoneToolId, BrushSettings, PaintToolId } from '../view/Viewport';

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
}

interface GuideStep {
  text: string;
  /** data-guide names of the buttons to light up (the first one found shows). */
  show: string[];
  done(c: GuideContext): boolean;
}

interface Guide {
  id: string;
  title: string;
  blurb: string;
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
const tabStep = (mode: 'sculpt' | 'paint' | 'bones', text: string): GuideStep => ({
  text,
  show: [`tab-${mode}`],
  done: (c) => c.brush.mode === mode,
});
const sendStep: GuideStep = {
  text: 'Tap Send to game, then Save the .glb file. That is your game model.',
  show: ['send-save', 'send'],
  done: (c) => c.sent > 0,
};

export const GUIDES: Guide[] = [
  {
    id: 'rock',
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

/** The list of guided projects. */
export function GuidePicker({ onStart, onClose }: { onStart(id: string): void; onClose(): void }) {
  return (
    <section class="panel side-panel guide-picker" aria-label="Guided projects">
      <header class="panel-head">
        <h2>Learn with a project</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <p class="muted">Each step lights up the one button you need. Undo is always there.</p>
      <ul>
        {GUIDES.map((g) => (
          <li key={g.id}>
            <button onClick={() => onStart(g.id)}>
              <strong>{g.title}</strong>
              <span class="muted">{g.blurb}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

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
  const done = !finished && s.done(ctx);
  // Move on by itself a moment after the step is done.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => onStep(step + 1), 900);
    return () => clearTimeout(t);
  }, [done, step]);
  // Light up the button this step needs.
  useEffect(() => {
    if (finished || done) return;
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
        <p>Well done: your model is in a .glb file, ready for Godot. Try the next project, or keep shaping this one.</p>
      ) : (
        <p>{done ? '✓ ' : ''}{s.text}</p>
      )}
      {!finished && (
        <div class="guide-nav">
          <button disabled={step === 0} onClick={() => onStep(step - 1)}>Back</button>
          <div class="guide-dots" aria-hidden="true">
            {guide.steps.map((_, i) => <span key={i} class={i < step ? 'past' : i === step ? 'now' : ''} />)}
          </div>
          <button onClick={() => onStep(step + 1)}>Skip</button>
        </div>
      )}
    </div>
  );
}
