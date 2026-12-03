import * as THREE from 'three';
import { exportGlb } from './exportGlb';
import { TOOLS, isTool, quantize, type PathPoint, type Stroke, type Tool } from './mesh/brushes';
import { DETAILS, Engine, StepError, type Detail, type Model, type UndoRecord } from './model';
import { FILE_EXTENSION, isRecord, newProject, parseProject, serializeProject, slugify } from './project';
import { SHAPES, SHAPE_NAMES, isShapeName } from './shapes';
import { BUDGET_TRIANGLES, type Budget, type ClayProject, type Step, type Vec3 } from './types';

/**
 * The command layer. Every button in the interface calls `clay.run(...)`,
 * and Claude (through a script or the MCP server) calls exactly the same
 * commands, so nothing in Clay is UI-only.
 */

type Args = Record<string, unknown>;

export interface CommandDef {
  name: string;
  summary: string;
  usage: string;
  /** Order of positional arguments in scripts: sculpt("carve", [...]) */
  params: string[];
  run(clay: Clay, args: Args): unknown;
}

export class CommandError extends Error {}

export type ChangeReason = 'step' | 'undo' | 'redo' | 'settings' | 'open';
type Listener = (reason: ChangeReason) => void;

export interface ClayOptions {
  /** Most triangles this device can sculpt smoothly (caps the Detail slider). */
  maxTriangles?: number;
  /** Memory kept for instant undo; older steps undo by replaying. */
  undoBudgetBytes?: number;
}

export class Clay {
  readonly maxTriangles: number;
  private readonly undoBudget: number;
  private _project: ClayProject;
  private engine = new Engine();
  private records: (UndoRecord | null)[] = [];
  private redoStack: Step[] = [];
  private listeners = new Set<Listener>();
  private live: { stroke: Stroke; tool: Tool } | null = null;

  constructor(project: ClayProject = newProject(), options: ClayOptions = {}) {
    this.maxTriangles = options.maxTriangles ?? 500_000;
    this.undoBudget = options.undoBudgetBytes ?? 96 * 1024 * 1024;
    this._project = project;
    this.replayAll();
  }

  get project(): Readonly<ClayProject> {
    return this._project;
  }

  get model(): Readonly<Model> {
    return this.engine.model;
  }

  get canUndo(): boolean {
    return this._project.steps.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Steps that redo would bring back, oldest first. */
  get redoSteps(): readonly Step[] {
    return [...this.redoStack].reverse();
  }

  /** Run a command by name. Throws CommandError with a plain message on bad input. */
  run(name: string, args: Args = {}): unknown {
    const def = COMMANDS.get(name);
    if (!def) {
      throw new CommandError(`Unknown command "${name}". Try help() for the list of commands.`);
    }
    if (!isRecord(args)) throw new CommandError(`${name}: arguments must be an object.`);
    if (this.live) throw new CommandError(`${name}: finish the brush stroke first.`);
    try {
      return def.run(this, args);
    } catch (err) {
      if (err instanceof StepError) throw new CommandError(err.message);
      throw err;
    }
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---- live strokes (a finger on the model) ----

  /**
   * Start a stroke that the interface feeds point by point, so the surface
   * moves under the finger. `endStroke` records it as a `sculpt` step, exactly
   * as if a script had called sculpt() with the same path.
   */
  beginStroke(tool: Tool, radius: number, strength: number): void {
    if (this.live) this.cancelStroke();
    const stroke = this.engine.beginStroke({ tool, radius, strength, symmetry: this._project.settings.symmetry, snap: false });
    this.live = { stroke, tool };
  }

  strokePoint(point: PathPoint): void {
    this.live?.stroke.addPoint(point);
  }

  get strokeActive(): boolean {
    return this.live !== null;
  }

  endStroke(): void {
    const live = this.live;
    if (!live) return;
    this.live = null;
    const delta = live.stroke.end();
    if (live.stroke.path.length === 0) return;
    const o = live.stroke.options;
    const step: Step = {
      cmd: 'sculpt',
      args: { tool: o.tool, path: live.stroke.path, radius: o.radius, strength: o.strength, symmetry: o.symmetry, snap: false },
    };
    this.record(step, { kind: 'delta', delta, bytes: delta.indices.byteLength + delta.old.byteLength });
  }

  cancelStroke(): void {
    const live = this.live;
    this.live = null;
    live?.stroke.cancel();
  }

  // ---- used by command definitions ----

  /** Apply a model step and record it; clears redo, as in every editor. */
  pushStep(step: Step): void {
    const record = this.engine.apply(step);
    this.record(step, record);
  }

  undo(count: number): number {
    let done = 0;
    let replay = false;
    while (done < count && this._project.steps.length > 0) {
      const step = this._project.steps.pop()!;
      const record = this.records.pop() ?? null;
      this.redoStack.push(step);
      if (record && !replay) this.engine.revert(record);
      else replay = true;
      done++;
    }
    if (replay) this.replayAll();
    if (done) this.changed('undo');
    return done;
  }

  redo(count: number): number {
    let done = 0;
    while (done < count && this.redoStack.length > 0) {
      const step = this.redoStack.pop()!;
      this.records.push(this.engine.apply(step));
      this._project.steps.push(step);
      done++;
    }
    if (done) {
      this.trimUndoMemory();
      this.changed('redo');
    }
    return done;
  }

  updateProject(change: (p: ClayProject) => void): void {
    change(this._project);
    this.changed('settings');
  }

  replaceProject(project: ClayProject): void {
    const previous = this._project;
    this._project = project;
    try {
      this.replayAll();
    } catch (err) {
      this._project = previous;
      this.replayAll();
      throw new CommandError(err instanceof Error ? err.message : String(err));
    }
    this.redoStack = [];
    this.changed('open');
  }

  private record(step: Step, record: UndoRecord): void {
    this._project.steps.push(step);
    this.records.push(record);
    this.redoStack = [];
    this.trimUndoMemory();
    this.changed('step');
  }

  /** Rebuild the model from the steps (opening a file, or undoing past the kept history). */
  private replayAll(): void {
    this.records = this.engine.rebuild(this._project.steps);
    this.trimUndoMemory();
  }

  /** Forget the oldest undo records when they use too much memory. */
  private trimUndoMemory(): void {
    let total = 0;
    for (let i = this.records.length - 1; i >= 0; i--) {
      const r = this.records[i];
      if (!r) break;
      total += r.bytes;
      if (total > this.undoBudget) {
        for (let j = i; j >= 0 && this.records[j]; j--) {
          const old = this.records[j]!;
          if (old.kind === 'model' && old.model.mesh && old.model.mesh !== this.engine.mesh) old.model.mesh.dispose();
          this.records[j] = null;
        }
        break;
      }
    }
  }

  private changed(reason: ChangeReason): void {
    this._project.modified = new Date().toISOString();
    for (const l of this.listeners) l(reason);
  }
}

// ---- argument checks: short, plain messages so a script's author can fix it ----

function optionalNumber(cmd: string, args: Args, key: string, fallback: number, min: number, max: number): number {
  const v = args[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new CommandError(`${cmd}: "${key}" must be a number.`);
  if (v < min || v > max) throw new CommandError(`${cmd}: "${key}" must be between ${min} and ${max}.`);
  return v;
}

function requiredString(cmd: string, args: Args, key: string): string {
  const v = args[key];
  if (typeof v !== 'string' || v.trim() === '') throw new CommandError(`${cmd}: "${key}" must be some text.`);
  return v.trim();
}

function optionalBoolean(cmd: string, args: Args, key: string, fallback: boolean): boolean {
  const v = args[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'boolean') throw new CommandError(`${cmd}: "${key}" must be true or false.`);
  return v;
}

function isPoint(v: unknown): v is number[] {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function requiredPoint(cmd: string, args: Args, key: string): Vec3 {
  const v = args[key];
  if (!isPoint(v)) throw new CommandError(`${cmd}: "${key}" must be a point [x, y, z] in metres.`);
  return [v[0], v[1], v[2]];
}

function optionalSize(cmd: string, args: Args, fallback: Vec3): Vec3 {
  const v = args.size;
  if (v === undefined) return [...fallback];
  if (
    !Array.isArray(v) || v.length !== 3 ||
    !v.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0.01 && n <= 50)
  ) {
    throw new CommandError(`${cmd}: "size" must be [width, height, depth] in metres, each between 0.01 and 50.`);
  }
  return [v[0], v[1], v[2]];
}

function unknownKeys(cmd: string, args: Args, allowed: string[]): void {
  const extra = Object.keys(args).filter((k) => !allowed.includes(k));
  if (extra.length) {
    throw new CommandError(`${cmd}: unknown option ${extra.map((k) => `"${k}"`).join(', ')}. Allowed: ${allowed.join(', ') || 'none'}.`);
  }
}

const round = (v: number) => quantize(v, 1e4);
const roundVec = (v: ArrayLike<number>) => Array.from(v, round);

// ---- the commands ----

const list: CommandDef[] = [
  {
    name: 'new',
    summary: 'Start from a shape (undoable; earlier work stays in the history). The model stands on y = 0, centred on x = 0, front facing +Z.',
    usage: `new("crate", size=[0.8, 0.5, 0.5])   shapes: ${SHAPE_NAMES.join(', ')}`,
    params: ['shape', 'size'],
    run(clay, args) {
      unknownKeys('new', args, ['shape', 'size']);
      if (!isShapeName(args.shape)) {
        throw new CommandError(`new: "shape" must be one of ${SHAPE_NAMES.join(', ')}.`);
      }
      const size = optionalSize('new', args, SHAPES[args.shape].defaultSize);
      clay.pushStep({ cmd: 'new', args: { shape: args.shape, size } });
      return describe(clay);
    },
  },
  {
    name: 'sculpt',
    summary:
      'Brush along a path of [x, y, z] points (metres). Points are snapped onto the surface. ' +
      'Tools: add, carve, smooth, grab (path = [from, to]), flatten, pinch. strength 0..1. ' +
      'symmetry mirrors across x = 0 (default: the project setting).',
    usage: 'sculpt("carve", path=[[0.1, 0.3, 0.2], [0.12, 0.25, 0.22]], radius=0.01, strength=0.6)',
    params: ['tool', 'path', 'radius', 'strength', 'symmetry'],
    run(clay, args) {
      unknownKeys('sculpt', args, ['tool', 'path', 'radius', 'strength', 'symmetry']);
      if (!isTool(args.tool)) throw new CommandError(`sculpt: "tool" must be one of ${TOOLS.join(', ')}.`);
      const path = args.path;
      if (!Array.isArray(path) || path.length === 0 || !path.every(isPoint)) {
        throw new CommandError('sculpt: "path" must be a list of points, like [[0, 0.3, 0.2], [0.05, 0.3, 0.2]].');
      }
      if (path.length > 5000) throw new CommandError('sculpt: "path" can have at most 5,000 points.');
      if (args.tool === 'grab' && path.length !== 2) {
        throw new CommandError('sculpt: grab needs exactly two points: [from, to].');
      }
      const mesh = clay.model.mesh;
      const fallbackRadius = mesh ? Math.max(mesh.edgeLength * 3, 0.01) : 0.05;
      const radius = optionalNumber('sculpt', args, 'radius', fallbackRadius, 0.001, 10);
      const strength = optionalNumber('sculpt', args, 'strength', 0.5, 0, 1);
      const symmetry = optionalBoolean('sculpt', args, 'symmetry', clay.project.settings.symmetry);
      clay.pushStep({
        cmd: 'sculpt',
        args: { tool: args.tool, path: path.map((p) => roundVec(p as number[]).map((v) => quantize(v))), radius, strength, symmetry, snap: true },
      });
      return { ok: true, triangles: clay.model.triangles };
    },
  },
  {
    name: 'detail',
    summary: 'Raise the detail level: low, medium (4x triangles) or high (16x). Keeps the sculpt; lower it again with undo.',
    usage: 'detail("medium")',
    params: ['level'],
    run(clay, args) {
      unknownKeys('detail', args, ['level']);
      const level = args.level as Detail;
      if (!DETAILS.includes(level)) throw new CommandError(`detail: "level" must be ${DETAILS.join(', ')}.`);
      const tris = clay.model.triangles;
      const steps = DETAILS.indexOf(level) - DETAILS.indexOf(clay.model.detail);
      if (steps > 0 && tris * 4 ** steps > clay.maxTriangles) {
        throw new CommandError(
          `detail: ${level} would be ${(tris * 4 ** steps).toLocaleString('en')} triangles; ` +
          `this device sculpts smoothly up to ${clay.maxTriangles.toLocaleString('en')}.`,
        );
      }
      clay.pushStep({ cmd: 'detail', args: { level } });
      return { detail: level, triangles: clay.model.triangles };
    },
  },
  {
    name: 'symmetry',
    summary: 'Turn mirror symmetry across x = 0 on or off for new strokes.',
    usage: 'symmetry(true)',
    params: ['on'],
    run(clay, args) {
      unknownKeys('symmetry', args, ['on']);
      const on = optionalBoolean('symmetry', args, 'on', !clay.project.settings.symmetry);
      clay.updateProject((p) => { p.settings.symmetry = on; });
      return { symmetry: on };
    },
  },
  {
    name: 'probe',
    summary:
      'Find the surface. probe(from=[x,y,z], dir=[x,y,z]) shoots a ray; probe(near=[x,y,z]) finds the closest surface point. ' +
      'Returns the point and the outward normal, or null if the ray misses.',
    usage: 'probe(from=[0, 0.3, 1], dir=[0, 0, -1])',
    params: ['from', 'dir'],
    run(clay, args) {
      unknownKeys('probe', args, ['from', 'dir', 'near']);
      const mesh = clay.model.mesh;
      if (!mesh) throw new CommandError('probe: there is no model yet.');
      if (args.near !== undefined) {
        const near = requiredPoint('probe', args, 'near');
        const hit = mesh.closestPoint(new THREE.Vector3(...near));
        return hit ? { point: roundVec(hit.point.toArray()), normal: roundVec(hit.normal.toArray()) } : null;
      }
      const from = requiredPoint('probe', args, 'from');
      const dir = requiredPoint('probe', args, 'dir');
      const d = new THREE.Vector3(...dir);
      if (d.lengthSq() === 0) throw new CommandError('probe: "dir" must not be [0, 0, 0].');
      const hit = mesh.raycast(new THREE.Ray(new THREE.Vector3(...from), d.normalize()));
      if (!hit || !hit.face) return null;
      const normal = hit.face.normal.clone();
      if (normal.dot(d) > 0) normal.negate(); // facing back towards the ray
      return { point: roundVec(hit.point.toArray()), normal: roundVec(normal.toArray()) };
    },
  },
  {
    name: 'rename',
    summary: 'Name the project; the exported file and mesh take this name.',
    usage: 'rename("earth crate")',
    params: ['name'],
    run(clay, args) {
      unknownKeys('rename', args, ['name']);
      const name = requiredString('rename', args, 'name').slice(0, 80);
      clay.updateProject((p) => { p.name = name; });
      return { name, fileName: `${slugify(name)}.glb` };
    },
  },
  {
    name: 'budget',
    summary: 'Choose the game budget: prop (~3,000 triangles), character (~10,000) or hero (~25,000).',
    usage: 'budget("prop")',
    params: ['budget'],
    run(clay, args) {
      unknownKeys('budget', args, ['budget']);
      const b = args.budget;
      if (typeof b !== 'string' || !(b in BUDGET_TRIANGLES)) {
        throw new CommandError('budget: "budget" must be prop, character or hero.');
      }
      clay.updateProject((p) => { p.settings.budget = b as Budget; });
      return { budget: b, triangles: BUDGET_TRIANGLES[b as Budget] };
    },
  },
  {
    name: 'undo',
    summary: 'Step back. Undo is unlimited.',
    usage: 'undo(1)',
    params: ['count'],
    run(clay, args) {
      unknownKeys('undo', args, ['count']);
      return { undone: clay.undo(Math.floor(optionalNumber('undo', args, 'count', 1, 1, 100000))) };
    },
  },
  {
    name: 'redo',
    summary: 'Step forward again after an undo.',
    usage: 'redo(1)',
    params: ['count'],
    run(clay, args) {
      unknownKeys('redo', args, ['count']);
      return { redone: clay.redo(Math.floor(optionalNumber('redo', args, 'count', 1, 1, 100000))) };
    },
  },
  {
    name: 'checkpoint',
    summary: 'Mark the current point in the history with a label.',
    usage: 'checkpoint("before cracks")',
    params: ['label'],
    run(clay, args) {
      unknownKeys('checkpoint', args, ['label']);
      const label = requiredString('checkpoint', args, 'label').slice(0, 80);
      const cp = { label, step: clay.project.steps.length, time: new Date().toISOString() };
      clay.updateProject((p) => { p.checkpoints.push(cp); });
      return cp;
    },
  },
  {
    name: 'describe',
    summary: 'Describe the model: shape, size, bounds, detail, triangle count, budget.',
    usage: 'describe()',
    params: [],
    run(clay, args) {
      unknownKeys('describe', args, []);
      return describe(clay);
    },
  },
  {
    name: 'save',
    summary: 'Get the project as a readable .clay file.',
    usage: 'save()',
    params: [],
    run(clay, args) {
      unknownKeys('save', args, []);
      return { fileName: slugify(clay.project.name) + FILE_EXTENSION, text: serializeProject(clay.project) };
    },
  },
  {
    name: 'open',
    summary: 'Open a .clay file (its text). Replaces the current project.',
    usage: 'open(text="<contents of a .clay file>")',
    params: ['text'],
    run(clay, args) {
      unknownKeys('open', args, ['text']);
      if (typeof args.text !== 'string') throw new CommandError('open: "text" must be the contents of a .clay file.');
      let project: ClayProject;
      try {
        project = parseProject(args.text);
      } catch (err) {
        throw new CommandError(err instanceof Error ? err.message : String(err));
      }
      clay.replaceProject(project);
      return describe(clay);
    },
  },
  {
    name: 'export',
    summary: 'Make a game-ready .glb for Godot, simplified to the budget. Returns a promise of { fileName, data, triangles }.',
    usage: 'export()',
    params: [],
    run(clay, args) {
      unknownKeys('export', args, []);
      if (!clay.model.geometry) throw new CommandError('export: there is no model yet. Start from a shape first.');
      return exportGlb(clay.model, clay.project.name, BUDGET_TRIANGLES[clay.project.settings.budget]);
    },
  },
  {
    name: 'help',
    summary: 'List every command with how to call it.',
    usage: 'help()',
    params: [],
    run() {
      return [...COMMANDS.values()].map((c) => ({ name: c.name, usage: c.usage, summary: c.summary }));
    },
  },
];

export const COMMANDS = new Map(list.map((c) => [c.name, c]));

export interface Description {
  name: string;
  shape: string | null;
  size_m: Vec3 | null;
  bounds_m: { min: number[]; max: number[] } | null;
  detail: Detail;
  triangles: number;
  symmetry: boolean;
  budget: Budget;
  budget_triangles: number;
  game_triangles: number;
  game_ready: 'green' | 'empty';
  steps: number;
  text: string;
}

export function describe(clay: Clay): Description {
  const { project, model } = clay;
  const limit = BUDGET_TRIANGLES[project.settings.budget];
  const box = model.mesh?.bounds() ?? null;
  const game = Math.min(model.triangles, limit);
  const size = box ? (box.getSize(new THREE.Vector3()).toArray().map(round) as Vec3) : null;
  const text = model.shape && size && box
    ? `"${project.name}": started from a ${model.shape}; now ${size.map((n) => n.toFixed(2)).join(' × ')} m (w × h × d), ` +
      `x ${round(box.min.x)}..${round(box.max.x)}, y ${round(box.min.y)}..${round(box.max.y)}, z ${round(box.min.z)}..${round(box.max.z)}. ` +
      `${model.triangles.toLocaleString('en')} triangles at ${model.detail} detail; exports at ${game.toLocaleString('en')} ` +
      `for a ${project.settings.budget} budget. Symmetry ${project.settings.symmetry ? 'on' : 'off'}. ${project.steps.length} steps.`
    : `"${project.name}": empty. Start from a shape.`;
  return {
    name: project.name,
    shape: model.shape,
    size_m: size,
    bounds_m: box ? { min: roundVec(box.min.toArray()), max: roundVec(box.max.toArray()) } : null,
    detail: model.detail,
    triangles: model.triangles,
    symmetry: project.settings.symmetry,
    budget: project.settings.budget,
    budget_triangles: limit,
    game_triangles: game,
    game_ready: model.mesh ? 'green' : 'empty',
    steps: project.steps.length,
    text,
  };
}

/** Short names for the history list. */
export function stepLabel(step: Step): string {
  switch (step.cmd) {
    case 'new':
      return `New ${String(step.args.shape)}`;
    case 'sculpt': {
      const tool = String(step.args.tool);
      return `${TOOL_LABELS[tool as Tool] ?? tool} stroke`;
    }
    case 'detail':
      return `Detail: ${String(step.args.level)}`;
    default:
      return step.cmd;
  }
}

export const TOOL_LABELS: Record<Tool, string> = {
  add: 'Add clay',
  carve: 'Carve',
  smooth: 'Smooth',
  grab: 'Grab',
  flatten: 'Flatten',
  pinch: 'Pinch',
};
