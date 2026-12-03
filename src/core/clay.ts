import { exportGlb } from './exportGlb';
import { EMPTY_MODEL, buildModel, type Model } from './model';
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
  run(clay: Clay, args: Args): unknown;
}

export class CommandError extends Error {}

export type ChangeReason = 'step' | 'undo' | 'redo' | 'settings' | 'open';
type Listener = (reason: ChangeReason) => void;

export class Clay {
  private _project: ClayProject;
  private _model: Model = EMPTY_MODEL;
  private redoStack: Step[] = [];
  private listeners = new Set<Listener>();

  constructor(project: ClayProject = newProject()) {
    this._project = project;
    this.rebuild();
  }

  get project(): Readonly<ClayProject> {
    return this._project;
  }

  get model(): Readonly<Model> {
    return this._model;
  }

  get canUndo(): boolean {
    return this._project.steps.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Run a command by name. Throws CommandError with a plain message on bad input. */
  run(name: string, args: Args = {}): unknown {
    const def = COMMANDS.get(name);
    if (!def) {
      throw new CommandError(`Unknown command "${name}". Try help() for the list of commands.`);
    }
    if (!isRecord(args)) throw new CommandError(`${name}: arguments must be an object.`);
    return def.run(this, args);
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---- used by command definitions ----

  /** Record a model step; clears redo, as in every editor. */
  pushStep(step: Step): void {
    this._project.steps.push(step);
    this.redoStack = [];
    this.rebuild();
    this.changed('step');
  }

  undo(count: number): number {
    let done = 0;
    while (done < count && this._project.steps.length > 0) {
      this.redoStack.push(this._project.steps.pop()!);
      done++;
    }
    if (done) {
      this.rebuild();
      this.changed('undo');
    }
    return done;
  }

  redo(count: number): number {
    let done = 0;
    while (done < count && this.redoStack.length > 0) {
      this._project.steps.push(this.redoStack.pop()!);
      done++;
    }
    if (done) {
      this.rebuild();
      this.changed('redo');
    }
    return done;
  }

  updateProject(change: (p: ClayProject) => void): void {
    change(this._project);
    this.changed('settings');
  }

  replaceProject(project: ClayProject): void {
    const previous = this._model;
    try {
      this._model = buildModel(project.steps);
    } catch (err) {
      throw new CommandError(err instanceof Error ? err.message : String(err));
    }
    previous.geometry?.dispose();
    this._project = project;
    this.redoStack = [];
    this.changed('open');
  }

  private rebuild(): void {
    const previous = this._model;
    this._model = buildModel(this._project.steps);
    if (previous.geometry !== this._model.geometry) previous.geometry?.dispose();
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

// ---- the commands ----

const list: CommandDef[] = [
  {
    name: 'new',
    summary: 'Start from a shape (undoable; earlier work stays in the history).',
    usage: `new({ shape: ${SHAPE_NAMES.map((s) => `"${s}"`).join(' | ')}, size?: [w, h, d] })`,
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
    name: 'rename',
    summary: 'Name the project; the exported file and mesh take this name.',
    usage: 'rename({ name: "earth crate" })',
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
    usage: 'budget({ budget: "prop" | "character" | "hero" })',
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
    usage: 'undo({ count?: 1 })',
    run(clay, args) {
      unknownKeys('undo', args, ['count']);
      return { undone: clay.undo(Math.floor(optionalNumber('undo', args, 'count', 1, 1, 100000))) };
    },
  },
  {
    name: 'redo',
    summary: 'Step forward again after an undo.',
    usage: 'redo({ count?: 1 })',
    run(clay, args) {
      unknownKeys('redo', args, ['count']);
      return { redone: clay.redo(Math.floor(optionalNumber('redo', args, 'count', 1, 1, 100000))) };
    },
  },
  {
    name: 'checkpoint',
    summary: 'Mark the current point in the history with a label.',
    usage: 'checkpoint({ label: "before lid" })',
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
    summary: 'Describe the model as plain text: shape, size, triangle count, budget.',
    usage: 'describe()',
    run(clay, args) {
      unknownKeys('describe', args, []);
      return describe(clay);
    },
  },
  {
    name: 'save',
    summary: 'Get the project as a readable .clay file.',
    usage: 'save()',
    run(clay, args) {
      unknownKeys('save', args, []);
      return { fileName: slugify(clay.project.name) + FILE_EXTENSION, text: serializeProject(clay.project) };
    },
  },
  {
    name: 'open',
    summary: 'Open a .clay file (its text). Replaces the current project.',
    usage: 'open({ text: "<contents of a .clay file>" })',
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
    summary: 'Make a game-ready .glb for Godot. Returns a promise of { fileName, data, triangles }.',
    usage: 'export()',
    run(clay, args) {
      unknownKeys('export', args, []);
      if (!clay.model.geometry) throw new CommandError('export: there is no model yet. Start from a shape first.');
      return exportGlb(clay.model, clay.project.name);
    },
  },
  {
    name: 'help',
    summary: 'List every command with how to call it.',
    usage: 'help()',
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
  triangles: number;
  budget: Budget;
  budget_triangles: number;
  game_ready: 'green' | 'yellow' | 'red' | 'empty';
  steps: number;
  text: string;
}

export function describe(clay: Clay): Description {
  const { project, model } = clay;
  const limit = BUDGET_TRIANGLES[project.settings.budget];
  const ready = !model.geometry ? 'empty'
    : model.triangles <= limit ? 'green'
    : model.triangles <= limit * 4 ? 'yellow' // export will simplify it (phase 5)
    : 'red';
  const size = model.size;
  const text = model.shape && size
    ? `"${project.name}": a ${model.shape}, ${size.map((n) => n.toFixed(2)).join(' × ')} m (w × h × d), ` +
      `${model.triangles.toLocaleString('en')} triangles against a ${project.settings.budget} budget of ${limit.toLocaleString('en')}.`
    : `"${project.name}": empty. Start from a shape.`;
  return {
    name: project.name,
    shape: model.shape,
    size_m: size ? [...size] : null,
    triangles: model.triangles,
    budget: project.settings.budget,
    budget_triangles: limit,
    game_ready: ready,
    steps: project.steps.length,
    text,
  };
}
