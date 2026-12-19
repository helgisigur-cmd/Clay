import * as THREE from 'three';
import { areaBox, areaEdgeLength, areaTriangles, type Area } from './area';
import { exportGlb } from './exportGlb';
import { PART_REGIONS, PART_STYLES } from './parts';
import { MemoryLibrary, isLibraryKind, isSavedPart, partOnly, type LibraryKind, type PartLibrary, type SavedPart } from './library';
import { EAR_REGIONS, NOSE_REGION } from './features';
import { EYE_REGIONS, IRIS_NAMES, irisHex } from './eyes';
import { EXPRESSION_STARTS, EXPRESSION_START_IDS, isExpressionStart, type Expression } from './expressions';
import { gameReady, groundOffset, type ReadyIssue, type ReadyLevel, type ReadyReport } from './gameReady';
import { TOOLS, isTool, quantize, type PathPoint, type Stroke, type Tool } from './mesh/brushes';
import {
  PRESETS, PRESET_LABELS, PRESET_NAMES, WEAR_EFFECTS, WEAR_LABELS, cleanRecipe, isHexColor, isPresetName, isWearEffect,
  pickPaint, presetName, type PaintStroke, type PaintTarget, type PaintTool, type PresetName, type Recipe,
} from './mesh/paint';
import { DETAILS, Engine, StepError, type Detail, type Model, type UndoRecord } from './model';
import {
  TEMPLATE_LABELS, TEMPLATE_NAMES, boneIndex, isTemplateName, jointOf, mirrorName, reachFor, skinPositions, tailOf,
  type Pose, type Rig, type WeightStroke,
} from './rig';
import { FILE_EXTENSION, isRecord, newProject, parseProject, serializeProject, slugify } from './project';
import { SHAPES, SHAPE_NAMES, isShapeName } from './shapes';
import { BUDGET_TRIANGLES, type Budget, type ClayProject, type Step, type Vec3 } from './types';
import { REGION_TOOLS, isRegionName, isRegionTool, regionInfo, regionKey } from './regions';
import { KNOWN_THINGS, formatScript, rigFor, suggestMood, suggestShape, type Call } from './suggest';

/** The 3D view, when there is one: lets commands take pictures of the model. */
export interface ClayView {
  /** A PNG of the model from a view, as a data: URL. */
  /** A picture from one side; with a box, of that box only (a part, close up). */
  screenshot(view: ScreenshotView, size: number, box?: THREE.Box3): Promise<string>;
}

export type ScreenshotView = 'front' | 'back' | 'left' | 'right' | 'top' | 'three_quarter' | 'current';
export const SCREENSHOT_VIEWS: ScreenshotView[] = ['front', 'back', 'left', 'right', 'top', 'three_quarter', 'current'];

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

export type ChangeReason = 'step' | 'undo' | 'redo' | 'settings' | 'open' | 'pose';
type Listener = (reason: ChangeReason) => void;

export interface ClayOptions {
  /** Most triangles this device can sculpt smoothly (caps the Detail slider). */
  maxTriangles?: number;
  /** Memory kept for instant undo; older steps undo by replaying. */
  undoBudgetBytes?: number;
}

export class Clay {
  readonly maxTriangles: number;
  /** Set by the 3D view; null in tests and scripts without a screen. */
  view: ClayView | null = null;
  /** Your saved parts. In memory here; the app swaps in one kept on the device. */
  library: PartLibrary = new MemoryLibrary();
  private readonly undoBudget: number;
  private _project: ClayProject;
  private engine = new Engine();
  private records: (UndoRecord | null)[] = [];
  private redoStack: Step[] = [];
  private listeners = new Set<Listener>();
  private live:
    | { kind: 'sculpt'; stroke: Stroke; area: Area | null }
    | { kind: 'paint'; stroke: PaintStroke }
    | { kind: 'weights'; stroke: WeightStroke }
    | null = null;
  /** Pose test: how the bones are bent right now. Never saved; any change to the bones resets it. */
  private _pose: Pose = new Map();
  private _mix = new Map<string, number>();
  private mixList: readonly Expression[] | null = null;
  private poseRig: Rig | null = null;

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

  /** Take a part off the figure as a saved part (it does not change the model). */
  savePart(kind: LibraryKind, side: 'left' | 'right', name: string): SavedPart {
    try {
      return this.engine.savePart(kind, side, name);
    } catch (err) {
      if (err instanceof StepError) throw new CommandError(err.message);
      throw err;
    }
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
  beginStroke(tool: Tool, radius: number, strength: number, area: Area | null = null): void {
    if (this.live) this.cancelStroke();
    this.endPreview();
    const weights = area ? this.areaWeights(area) : null;
    const stroke = this.engine.beginStroke({ tool, radius, strength, symmetry: this._project.settings.symmetry, snap: false, area: weights });
    this.live = { kind: 'sculpt', stroke, area };
  }

  /** How much each point may move in a close-up area (0..1 per point). */
  areaWeights(area: Area): Float32Array {
    try {
      return this.engine.areaWeights(area)!;
    } catch (err) {
      throw new CommandError(err instanceof Error ? err.message : String(err));
    }
  }

  /** Where a close-up area is, and how fine the clay is there. */
  areaInfo(area: Area): { box: THREE.Box3; edge: number; points: number; triangles: number } {
    const mesh = this.engine.mesh;
    if (!mesh) throw new CommandError('There is no model yet.');
    const weights = this.areaWeights(area);
    let points = 0;
    for (let v = 0; v < weights.length; v++) if (weights[v] > 0) points++;
    let triangles = 0;
    for (const m of areaTriangles(mesh, weights)) triangles += m;
    return { box: areaBox(mesh, weights), edge: areaEdgeLength(mesh, weights), points, triangles };
  }

  /**
   * Start a live paint stroke. `paint` is a colour ("#rrggbb") or a preset
   * name; soften ignores it. `endStroke` records a paint.brush or
   * paint.soften step.
   */
  beginPaintStroke(tool: PaintTool, radius: number, strength: number, hardness: number, paint: string | null): void {
    if (this.live) this.cancelStroke();
    this.endPreview();
    const target = tool === 'brush' ? this.paintTarget('paint', paint) : null;
    const stroke = this.engine.beginPaintStroke({
      tool, radius, strength, hardness, symmetry: this._project.settings.symmetry, snap: false, target,
    });
    this.live = { kind: 'paint', stroke };
  }

  /** Start a live fix-up stroke: make the area under the brush follow `bone` more (add) or less. */
  beginWeightStroke(bone: string, add: boolean, radius: number, strength: number): void {
    if (this.live) this.cancelStroke();
    const stroke = this.engine.beginWeightStroke({ bone, add, radius, strength, symmetry: this._project.settings.symmetry, snap: false });
    this.live = { kind: 'weights', stroke };
  }

  /** The current pose test (empty when the model is at rest). */
  get pose(): Pose {
    if (this.poseRig !== this.engine.model.rig) {
      this._pose = new Map();
      this.poseRig = this.engine.model.rig;
    }
    return this._pose;
  }

  setPose(pose: Pose): void {
    this.pose;
    this._pose = pose;
    for (const l of this.listeners) l('pose');
  }

  /** The expression preview: how much of each expression is shown (0..1). It is only a view; the model does not change. */
  get expressionMix(): ReadonlyMap<string, number> {
    const list = this.engine.model.expressions;
    if (this.mixList !== list) {
      const keep = new Map<string, number>();
      for (const e of list) if (this._mix.has(e.name)) keep.set(e.name, this._mix.get(e.name)!);
      this._mix = keep;
      this.mixList = list;
    }
    return this._mix;
  }

  setExpressionMix(mix: ReadonlyMap<string, number>): void {
    this.expressionMix;
    this._mix = new Map([...mix].filter(([, w]) => w !== 0));
    for (const l of this.listeners) l('pose');
  }

  /** Sculpting and painting work on the neutral face, so the expression preview stops when a stroke starts. */
  private endPreview(): void {
    if (this.expressionMix.size) this.setExpressionMix(new Map());
  }

  /** Where every point of the model is with the expression preview and the pose test, or null when neither shows. */
  posedPositions(withPose = true): Float32Array | null {
    const { mesh, rig, expressions, editing } = this.engine.model;
    if (!mesh) return null;
    let p: Float32Array | undefined;
    const mix = editing ? new Map<string, number>() : this.expressionMix;
    for (const e of expressions) {
      const w = mix.get(e.name);
      if (!w) continue;
      p ??= mesh.positions.slice();
      const d = e.delta;
      for (let k = 0; k < p.length; k++) p[k] += w * d[k];
    }
    if (withPose && rig?.weights && this.pose.size > 0) return skinPositions(mesh, rig, this.pose, p);
    return p ?? null;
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
    if (live.kind === 'weights') {
      const delta = live.stroke.end();
      if (live.stroke.path.length === 0) return;
      const o = live.stroke.options;
      this.record(
        { cmd: 'bones.paint', args: { path: live.stroke.path, bone: o.bone, mode: o.add ? 'add' : 'remove', radius: o.radius, strength: o.strength, symmetry: o.symmetry, snap: false } },
        { kind: 'weights', delta, bytes: delta.indices.byteLength + delta.old.byteLength },
      );
      return;
    }
    if (live.kind === 'paint') {
      const delta = live.stroke.end();
      if (live.stroke.path.length === 0) return;
      const o = live.stroke.options;
      const step: Step = {
        cmd: o.tool === 'brush' ? 'paint.brush' : 'paint.soften',
        args: {
          path: live.stroke.path, radius: o.radius, strength: o.strength, hardness: o.hardness, symmetry: o.symmetry, snap: false,
          ...(o.target ? targetArgs(o.target) : {}),
        },
      };
      this.record(step, { kind: 'paint', delta, bytes: delta.indices.byteLength + delta.old.byteLength });
      return;
    }
    const delta = live.stroke.end();
    if (live.stroke.path.length === 0) return;
    const o = live.stroke.options;
    const step: Step = {
      cmd: 'sculpt',
      args: {
        tool: o.tool, path: live.stroke.path, radius: o.radius, strength: o.strength, symmetry: o.symmetry, snap: false,
        ...(live.area ? { area: live.area } : {}),
      },
    };
    this.record(step, { kind: 'delta', delta, bytes: delta.indices.byteLength + delta.old.byteLength });
  }

  /** Run a list of suggested commands, stopping at the first that fails. */
  runCalls(calls: Call[]): { ran: number; results: unknown[] } {
    const results: unknown[] = [];
    for (const c of calls) {
      try {
        results.push(this.run(c.name, c.args));
      } catch (err) {
        throw new CommandError(`${c.name}: ${err instanceof Error ? err.message : String(err)} (after ${results.length} of ${calls.length} commands)`);
      }
    }
    return { ran: results.length, results };
  }

  /** The points of a named region (for commands that read a region). */
  regionMask(name: string): Uint8Array {
    try {
      return this.engine.regionMask(name);
    } catch (err) {
      throw new CommandError(err instanceof Error ? err.message : String(err));
    }
  }

  /** A preset's recipe, including this project's edits to it. */
  recipe(name: PresetName): Recipe {
    return cleanRecipe(this._project.settings.recipes?.[name], PRESETS[name]);
  }

  /** "#rrggbb" or a preset name, as something to paint with. */
  paintTarget(cmd: string, value: unknown): PaintTarget {
    if (isHexColor(value)) return { color: value.toLowerCase() };
    if (isPresetName(value)) return { preset: value, recipe: this.recipe(value) };
    throw new CommandError(
      `${cmd}: paint with a colour like "#7a4a2a" or a preset: ${PRESET_NAMES.join(', ')}.`,
    );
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

/** Below this spacing (metres) Clay stops adding detail: finer than any game would show. */
const MIN_EDGE = 0.0004;

/** A close-up area argument, rounded so it replays exactly. Spots mirror when symmetry is on. */
function optionalArea(cmd: string, args: Args, symmetry: boolean): Area | null {
  const v = args.area;
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') {
    if (!isRegionName(v)) throw new CommandError(`${cmd}: "area" must be {at: [x, y, z], radius} or a region name.`);
    return { region: v };
  }
  if (!isRecord(v)) throw new CommandError(`${cmd}: "area" must be {at: [x, y, z], radius} or {region: "head"}.`);
  if ('region' in v) {
    if (!isRegionName(v.region)) throw new CommandError(`${cmd}: area "region" must be a region name like "head".`);
    return { region: String(v.region) };
  }
  if (!isPoint(v.at)) throw new CommandError(`${cmd}: area "at" must be a point [x, y, z] in metres.`);
  if (typeof v.radius !== 'number' || !(v.radius > 0) || v.radius > 100) throw new CommandError(`${cmd}: area "radius" must be a positive number of metres.`);
  const mirror = typeof v.symmetry === 'boolean' ? v.symmetry : symmetry;
  return { at: roundVec(v.at).map((n) => quantize(n)) as Vec3, radius: quantize(v.radius), symmetry: mirror };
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

function regionNameArg(cmd: string, args: Args): string {
  const name = args.name;
  if (!isRegionName(name)) throw new CommandError(`${cmd}: "name" must be a short name like "lid" or "left hand" (letters, numbers, spaces).`);
  if (regionKey(name) === 'all') throw new CommandError(`${cmd}: "all" always means the whole model; pick another name.`);
  return regionKey(name);
}

/** An optional region argument, checked to exist (returns its key). */
function optionalRegion(clay: Clay, cmd: string, args: Args): string | undefined {
  const region = args.region;
  if (region === undefined) return undefined;
  if (typeof region !== 'string' || !region.trim()) throw new CommandError(`${cmd}: "region" must be a region name like "lid", or "all".`);
  try {
    clay.regionMask(region);
  } catch (err) {
    throw new CommandError(`${cmd}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return regionKey(region);
}

function regionSummary(clay: Clay, name: string): unknown {
  const part = describe(clay).parts.find((p) => p.name === name);
  if (!part || part.share === 0) return { name, warning: 'The region is empty: no point of the model is inside it.' };
  return part;
}

/** Body parts a skinned model can use as regions without naming them first. */
function bodyParts(clay: Clay): string[] {
  const rig = clay.model.rig;
  if (!rig?.weights) return [];
  const all = ['head', 'neck', 'torso', 'arms', 'left arm', 'right arm', 'hands', 'left hand', 'right hand', 'legs', 'left leg', 'right leg', 'feet', 'left foot', 'right foot', 'tail', 'lid'];
  return all.filter((n) => {
    if (clay.model.regions.has(regionKey(n))) return false;
    try {
      clay.regionMask(n);
      return true;
    } catch {
      return false;
    }
  });
}

const round = (v: number) => quantize(v, 1e4);
const roundVec = (v: ArrayLike<number>) => Array.from(v, round);

/** Step arguments for what to paint with; a preset carries its recipe so replays never change. */
function targetArgs(target: PaintTarget): Args {
  return 'color' in target ? { color: target.color } : { preset: target.preset, recipe: target.recipe };
}

/** The colour or preset of a paint command: color="#..." or preset="wet_wood" (color may also name a preset). */
function paintArg(clay: Clay, cmd: string, args: Args): PaintTarget {
  if (args.color !== undefined && args.preset !== undefined) {
    throw new CommandError(`${cmd}: give a colour or a preset, not both.`);
  }
  return clay.paintTarget(cmd, args.preset ?? args.color);
}

function requiredPath(cmd: string, args: Args): number[][] {
  const path = args.path;
  if (!Array.isArray(path) || path.length === 0 || !path.every(isPoint)) {
    throw new CommandError(`${cmd}: "path" must be a list of points, like [[0, 0.3, 0.2], [0.05, 0.3, 0.2]].`);
  }
  if (path.length > 5000) throw new CommandError(`${cmd}: "path" can have at most 5,000 points.`);
  return path.map((p) => roundVec(p as number[]).map((v) => quantize(v)));
}

function requireModel(clay: Clay, cmd: string): NonNullable<Model['mesh']> {
  const mesh = clay.model.mesh;
  if (!mesh) throw new CommandError(`${cmd}: there is no model yet. Start from a shape first.`);
  return mesh;
}

function defaultRadius(clay: Clay): number {
  const mesh = clay.model.mesh;
  return mesh ? Math.max(mesh.edgeLength * 3, 0.01) : 0.05;
}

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
      'Tools: add, carve, smooth, grab (path = [from, to]), flatten, pinch, reset (back towards the starting shape); ' +
      'for small detail: crease (a sharp groove: eyelids, lips, finger joints), ridge (a sharp raised line: brows, wrinkles), ' +
      'puff (swell gently: lips, cheeks, fingertips), strands (three fine grooves along the path, like combed hair). strength 0..1. ' +
      'symmetry mirrors across x = 0 (default: the project setting). ' +
      'area keeps the stroke inside one part: {at: [x, y, z], radius} (measured along the surface) or {region: "head"}.',
    usage: 'sculpt("crease", path=[[0.03, 1.62, 0.12], [0.06, 1.62, 0.115]], radius=0.006, strength=0.6, area={"at": [0.04, 1.62, 0.12], "radius": 0.06})',
    params: ['tool', 'path', 'radius', 'strength', 'symmetry', 'area'],
    run(clay, args) {
      unknownKeys('sculpt', args, ['tool', 'path', 'radius', 'strength', 'symmetry', 'area']);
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
      const area = optionalArea('sculpt', args, symmetry);
      clay.pushStep({
        cmd: 'sculpt',
        args: {
          tool: args.tool, path: path.map((p) => roundVec(p as number[]).map((v) => quantize(v))), radius, strength, symmetry, snap: true,
          ...(area ? { area } : {}),
        },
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
    name: 'detail.local',
    summary:
      'More detail in one area only (a face, the hands, a lock of hair): its triangles split into four, the rest stays as it is. ' +
      'area is {at: [x, y, z], radius} (measured along the surface) or {region: "head"}. Do it before fine work there; undo takes it back.',
    usage: 'detail.local(area={"at": [0, 1.62, 0.1], "radius": 0.12})',
    params: ['area'],
    run(clay, args) {
      const cmd = 'detail.local';
      unknownKeys(cmd, args, ['area']);
      requireModel(clay, cmd);
      const area = optionalArea(cmd, args, clay.project.settings.symmetry);
      if (!area) throw new CommandError(`${cmd}: needs an area, like {"at": [0, 1.6, 0.1], "radius": 0.1} or {"region": "head"}.`);
      const info = clay.areaInfo(area);
      if (!info.triangles) throw new CommandError(`${cmd}: the area has no part of the model in it.`);
      if (info.edge < MIN_EDGE) throw new CommandError(`${cmd}: the clay here is already as fine as Clay goes (${(info.edge * 1000).toFixed(2)} mm between points).`);
      const estimate = clay.model.triangles + info.triangles * 3 + Math.ceil(info.triangles * 0.2);
      if (estimate > clay.maxTriangles) {
        throw new CommandError(
          `${cmd}: that would be about ${estimate.toLocaleString('en')} triangles; this device sculpts smoothly up to ` +
          `${clay.maxTriangles.toLocaleString('en')}. Pick a smaller area.`,
        );
      }
      const before = clay.model.triangles;
      clay.pushStep({ cmd, args: { area } });
      return { triangles: clay.model.triangles, added: clay.model.triangles - before, spacing_mm: round(info.edge * 500) };
    },
  },
  {
    name: 'paint.brush',
    summary:
      'Paint along a path of [x, y, z] points (snapped onto the surface). Paint with color="#rrggbb" (keeps the material\'s shine) ' +
      'or preset="wet_wood" (sets colour and shine). strength 0..1 is how opaque one stroke is; hardness 0 = soft edge, 1 = hard edge.',
    usage: 'paint.brush([[0.1, 0.3, 0.25], [0.2, 0.3, 0.25]], "#5a3d2b", radius=0.03, strength=0.8, hardness=0.5)',
    params: ['path', 'color', 'radius', 'strength', 'hardness', 'symmetry'],
    run(clay, args) {
      const cmd = 'paint.brush';
      unknownKeys(cmd, args, ['path', 'color', 'preset', 'radius', 'strength', 'hardness', 'symmetry']);
      requireModel(clay, cmd);
      const path = requiredPath(cmd, args);
      const target = paintArg(clay, cmd, args);
      clay.pushStep({
        cmd,
        args: {
          path,
          radius: optionalNumber(cmd, args, 'radius', defaultRadius(clay), 0.001, 10),
          strength: optionalNumber(cmd, args, 'strength', 1, 0, 1),
          hardness: optionalNumber(cmd, args, 'hardness', 0.5, 0, 1),
          symmetry: optionalBoolean(cmd, args, 'symmetry', clay.project.settings.symmetry),
          snap: true,
          ...targetArgs(target),
        },
      });
      return { ok: true };
    },
  },
  {
    name: 'paint.soften',
    summary: 'Soften colour edges along a path (blurs the paint, not the shape).',
    usage: 'paint.soften([[0.1, 0.3, 0.25], [0.2, 0.3, 0.25]], radius=0.03, strength=0.6)',
    params: ['path', 'radius', 'strength', 'symmetry'],
    run(clay, args) {
      const cmd = 'paint.soften';
      unknownKeys(cmd, args, ['path', 'radius', 'strength', 'symmetry']);
      requireModel(clay, cmd);
      clay.pushStep({
        cmd,
        args: {
          path: requiredPath(cmd, args),
          radius: optionalNumber(cmd, args, 'radius', defaultRadius(clay), 0.001, 10),
          strength: optionalNumber(cmd, args, 'strength', 0.6, 0, 1),
          hardness: 0,
          symmetry: optionalBoolean(cmd, args, 'symmetry', clay.project.settings.symmetry),
          snap: true,
        },
      });
      return { ok: true };
    },
  },
  {
    name: 'paint.fill',
    summary:
      'Colour a whole part in one go, starting from the point nearest "at". A part ends at sharp edges, a different material, ' +
      'or a clearly different colour (tolerance 0..1, default 0.2; 1 ignores colour).',
    usage: 'paint.fill([0, 0.25, 0.25], "wet_wood")',
    params: ['at', 'color', 'tolerance', 'symmetry'],
    run(clay, args) {
      const cmd = 'paint.fill';
      unknownKeys(cmd, args, ['at', 'color', 'preset', 'tolerance', 'symmetry']);
      requireModel(clay, cmd);
      const at = requiredPoint(cmd, args, 'at').map((v) => quantize(v));
      const target = paintArg(clay, cmd, args);
      const tolerance = optionalNumber(cmd, args, 'tolerance', 0.2, 0, 1);
      const symmetry = optionalBoolean(cmd, args, 'symmetry', clay.project.settings.symmetry);
      clay.pushStep({ cmd, args: { at, tolerance: tolerance >= 1 ? 10 : tolerance, symmetry, ...targetArgs(target) } });
      return { ok: true };
    },
  },
  {
    name: 'paint.all',
    summary: 'Paint the whole model with a colour or a preset.',
    usage: 'paint.all("earth")',
    params: ['color'],
    run(clay, args) {
      const cmd = 'paint.all';
      unknownKeys(cmd, args, ['color', 'preset']);
      requireModel(clay, cmd);
      clay.pushStep({ cmd: 'paint.all', args: targetArgs(paintArg(clay, cmd, args)) });
      return { ok: true };
    },
  },
  {
    name: 'paint.preset',
    summary:
      'Paint a region with a material preset (colour plus shine): "all", a region you named (region.part, region.box...), ' +
      `or a body part of a skinned model ("head", "hands", "left arm", "torso", "legs", "feet"). Presets: ${PRESET_NAMES.join(', ')}.`,
    usage: 'paint.preset("all", "wet_wood")',
    params: ['region', 'preset'],
    run(clay, args) {
      const cmd = 'paint.preset';
      unknownKeys(cmd, args, ['region', 'preset']);
      requireModel(clay, cmd);
      let { region, preset } = args;
      if (preset === undefined && isPresetName(region)) [region, preset] = ['all', region];
      if (!isPresetName(preset)) throw new CommandError(`${cmd}: "preset" must be one of ${PRESET_NAMES.join(', ')}.`);
      if (region !== 'all') {
        if (typeof region !== 'string') throw new CommandError(`${cmd}: "region" must be a region name like "lid", or "all".`);
        clay.regionMask(region);
        clay.pushStep({ cmd: 'paint.region', args: { region: regionKey(region), ...targetArgs(clay.paintTarget(cmd, preset)) } });
        return { ok: true };
      }
      clay.pushStep({ cmd: 'paint.all', args: targetArgs(clay.paintTarget(cmd, preset)) });
      return { ok: true };
    },
  },
  {
    name: 'paint.wear',
    summary:
      'One-tap wear that reads the shape: dirt_in_cracks darkens hollows, worn_edges lightens sharp edges, ' +
      'grime_from_below darkens and dampens the lower part. amount 0..1. region (optional) keeps it to one region.',
    usage: 'paint.wear("dirt_in_cracks", 0.7)',
    params: ['effect', 'amount', 'region'],
    run(clay, args) {
      const cmd = 'paint.wear';
      unknownKeys(cmd, args, ['effect', 'amount', 'region']);
      requireModel(clay, cmd);
      if (!isWearEffect(args.effect)) throw new CommandError(`${cmd}: "effect" must be one of ${WEAR_EFFECTS.join(', ')}.`);
      const amount = optionalNumber(cmd, args, 'amount', 0.6, 0, 1);
      const region = optionalRegion(clay, cmd, args);
      clay.pushStep({ cmd, args: { effect: args.effect, amount, ...(region ? { region } : {}) } });
      return { ok: true };
    },
  },
  {
    name: 'paint.pick',
    summary: 'Read the paint at the point of the model nearest "at": colour, material, roughness, metalness.',
    usage: 'paint.pick([0, 0.25, 0.25])',
    params: ['at'],
    run(clay, args) {
      unknownKeys('paint.pick', args, ['at']);
      return pickPaint(requireModel(clay, 'paint.pick'), requiredPoint('paint.pick', args, 'at'));
    },
  },
  {
    name: 'paint.recipe',
    summary:
      'Change a preset\'s recipe for this project: color, color2 ("#rrggbb"), pattern (smooth, grain, speckle, blotch), ' +
      'scale (pattern size in metres), roughness and metalness (0..1). Applies to what you paint next. reset=true restores it.',
    usage: 'paint.recipe("wet_wood", color="#3f2a1c", roughness=0.25)',
    params: ['preset'],
    run(clay, args) {
      const cmd = 'paint.recipe';
      const fields = ['color', 'color2', 'pattern', 'scale', 'roughness', 'metalness'];
      unknownKeys(cmd, args, ['preset', 'reset', ...fields]);
      if (!isPresetName(args.preset)) throw new CommandError(`${cmd}: "preset" must be one of ${PRESET_NAMES.join(', ')}.`);
      const name = args.preset;
      for (const key of ['color', 'color2']) {
        if (args[key] !== undefined && !isHexColor(args[key])) throw new CommandError(`${cmd}: "${key}" must be a colour like "#7a4a2a".`);
      }
      if (args.pattern !== undefined && !['smooth', 'grain', 'speckle', 'blotch'].includes(args.pattern as string)) {
        throw new CommandError(`${cmd}: "pattern" must be smooth, grain, speckle or blotch.`);
      }
      if (args.scale !== undefined) optionalNumber(cmd, args, 'scale', 0, 0.001, 1);
      if (args.roughness !== undefined) optionalNumber(cmd, args, 'roughness', 0, 0, 1);
      if (args.metalness !== undefined) optionalNumber(cmd, args, 'metalness', 0, 0, 1);
      const reset = optionalBoolean(cmd, args, 'reset', false);
      clay.updateProject((p) => {
        const recipes = { ...(p.settings.recipes ?? {}) };
        if (reset) delete recipes[name];
        else {
          const edit = { ...(recipes[name] ?? {}) };
          for (const key of fields) if (args[key] !== undefined) edit[key] = args[key];
          recipes[name] = edit;
        }
        p.settings.recipes = recipes;
      });
      return { preset: name, ...clay.recipe(name) };
    },
  },
  {
    name: 'paint.materials',
    summary: 'List the material presets with their recipes (including this project\'s edits).',
    usage: 'paint.materials()',
    params: [],
    run(clay, args) {
      unknownKeys('paint.materials', args, []);
      return PRESET_NAMES.map((name) => ({ preset: name, label: PRESET_LABELS[name], ...clay.recipe(name) }));
    },
  },
  {
    name: 'bones.template',
    summary:
      'Give the model a skeleton from a template, placed inside its box: human (Godot humanoid names, so Mixamo and library ' +
      'animations retarget), animal (four legs and a tail), prop (Root plus a Lid hinged at the back top), or none to remove the bones.',
    usage: 'bones.template("human")',
    params: ['template'],
    run(clay, args) {
      const cmd = 'bones.template';
      unknownKeys(cmd, args, ['template']);
      requireModel(clay, cmd);
      if (args.template !== 'none' && !isTemplateName(args.template)) {
        throw new CommandError(`${cmd}: "template" must be one of ${TEMPLATE_NAMES.join(', ')} or none.`);
      }
      clay.pushStep({ cmd, args: { template: args.template } });
      return boneList(clay);
    },
  },
  {
    name: 'bones.list',
    summary: 'List the bones: name, parent, joint position and where the bone ends.',
    usage: 'bones.list()',
    params: [],
    run(clay, args) {
      unknownKeys('bones.list', args, []);
      return boneList(clay);
    },
  },
  {
    name: 'bones.move',
    summary: 'Move a joint to [x, y, z] (metres). mirror (default: the symmetry setting) moves the other side\'s joint too and keeps middle joints on x = 0.',
    usage: 'bones.move("LeftLowerArm", [0.47, 1.4, -0.03])',
    params: ['bone', 'to', 'mirror'],
    run(clay, args) {
      const cmd = 'bones.move';
      unknownKeys(cmd, args, ['bone', 'to', 'mirror']);
      const bone = requiredString(cmd, args, 'bone');
      const to = requiredPoint(cmd, args, 'to').map((v) => quantize(v));
      const mirror = optionalBoolean(cmd, args, 'mirror', clay.project.settings.symmetry);
      clay.pushStep({ cmd, args: { bone, to, mirror } });
      return { ok: true, ...(clay.model.rig?.weights ? { note: 'Joints moved: run bones.autoskin() again so the skin follows.' } : {}) };
    },
  },
  {
    name: 'bones.fit',
    summary: 'Rig suggestion: slide every joint to the middle of the body part around it (left and right stay mirror images).',
    usage: 'bones.fit()',
    params: [],
    run(clay, args) {
      unknownKeys('bones.fit', args, []);
      clay.pushStep({ cmd: 'bones.fit', args: {} });
      return boneList(clay);
    },
  },
  {
    name: 'bones.autoskin',
    summary:
      'Work out how much each bone moves each part of the model (by distance, never across the middle, then smoothed). ' +
      'Adds a "before auto-skin" checkpoint first.',
    usage: 'bones.autoskin()',
    params: [],
    run(clay, args) {
      const cmd = 'bones.autoskin';
      unknownKeys(cmd, args, []);
      if (!clay.model.rig) throw new CommandError(`${cmd}: the model has no bones yet. Pick a template first, e.g. bones.template("human").`);
      clay.run('checkpoint', { label: 'before auto-skin' });
      clay.pushStep({ cmd, args: {} });
      return { ok: true, bones: clay.model.rig.names.length };
    },
  },
  {
    name: 'bones.paint',
    summary:
      'Fix-up brush: make the part under a path follow a bone more (mode "add") or less ("remove"). ' +
      'With symmetry the mirrored bone gets the same on the other side.',
    usage: 'bones.paint([[0.4, 1.4, 0.05], [0.5, 1.4, 0.05]], "LeftLowerArm", "add", radius=0.05, strength=0.5)',
    params: ['path', 'bone', 'mode', 'radius', 'strength', 'symmetry'],
    run(clay, args) {
      const cmd = 'bones.paint';
      unknownKeys(cmd, args, ['path', 'bone', 'mode', 'radius', 'strength', 'symmetry']);
      requireModel(clay, cmd);
      const mode = args.mode ?? 'add';
      if (mode !== 'add' && mode !== 'remove') throw new CommandError(`${cmd}: "mode" must be "add" or "remove".`);
      clay.pushStep({
        cmd,
        args: {
          path: requiredPath(cmd, args),
          bone: requiredString(cmd, args, 'bone'),
          mode,
          radius: optionalNumber(cmd, args, 'radius', defaultRadius(clay) * 2, 0.001, 10),
          strength: optionalNumber(cmd, args, 'strength', 0.5, 0, 1),
          symmetry: optionalBoolean(cmd, args, 'symmetry', clay.project.settings.symmetry),
          snap: true,
        },
      });
      return { ok: true };
    },
  },
  {
    name: 'bones.weights',
    summary: 'Which bones move the point of the model nearest "at", and how much (0..1).',
    usage: 'bones.weights([0.3, 1.4, 0])',
    params: ['at'],
    run(clay, args) {
      const cmd = 'bones.weights';
      unknownKeys(cmd, args, ['at']);
      const mesh = requireModel(clay, cmd);
      const rig = clay.model.rig;
      if (!rig?.weights) throw new CommandError(`${cmd}: run bones.autoskin() first.`);
      const v = mesh.nearestVertex(requiredPoint(cmd, args, 'at'));
      const B = rig.names.length;
      return rig.names
        .map((bone, b) => ({ bone, weight: round(rig.weights![v * B + b]) }))
        .filter((w) => w.weight > 0)
        .sort((a, b) => b.weight - a.weight);
    },
  },
  {
    name: 'bones.pose',
    summary:
      'Pose test (not saved, not exported): move a bone\'s joint towards [x, y, z]. A hand or foot bends the whole arm or leg ' +
      '(elbows bend back, knees forward); other bones turn their parent to point there.',
    usage: 'bones.pose("LeftHand", [0.5, 1.0, 0.3])',
    params: ['bone', 'to'],
    run(clay, args) {
      const cmd = 'bones.pose';
      unknownKeys(cmd, args, ['bone', 'to']);
      const rig = clay.model.rig;
      if (!rig) throw new CommandError(`${cmd}: the model has no bones yet.`);
      if (!rig.weights) throw new CommandError(`${cmd}: run bones.autoskin() first, so the model follows the bones.`);
      const bone = requiredString(cmd, args, 'bone');
      const b = boneIndex(rig, bone);
      if (b < 0) throw new CommandError(`${cmd}: there is no bone called "${bone}".`);
      clay.setPose(reachFor(rig, clay.pose, b, new THREE.Vector3(...requiredPoint(cmd, args, 'to'))));
      return { ok: true };
    },
  },
  {
    name: 'bones.rest',
    summary: 'End the pose test: put every bone back to rest.',
    usage: 'bones.rest()',
    params: [],
    run(clay, args) {
      unknownKeys('bones.rest', args, []);
      clay.setPose(new Map());
      return { ok: true };
    },
  },
  {
    name: 'paint.region',
    summary: 'Paint a whole region with a colour ("#rrggbb") or a preset. Regions: "all", ones you named, or body parts of a skinned model.',
    usage: 'paint.region("lid", preset="rusty_iron")',
    params: ['region', 'color'],
    run(clay, args) {
      const cmd = 'paint.region';
      unknownKeys(cmd, args, ['region', 'color', 'preset']);
      requireModel(clay, cmd);
      const region = optionalRegion(clay, cmd, args);
      if (!region) throw new CommandError(`${cmd}: "region" must be a region name like "lid", or "all".`);
      clay.pushStep({ cmd, args: { region, ...targetArgs(paintArg(clay, cmd, args)) } });
      return { ok: true };
    },
  },
  {
    name: 'paint.swap',
    summary: 'Repaint everything painted with one preset in another, e.g. wood → wet_wood (optionally only inside a region).',
    usage: 'paint.swap("wood", "wet_wood")',
    params: ['from', 'to', 'region'],
    run(clay, args) {
      const cmd = 'paint.swap';
      unknownKeys(cmd, args, ['from', 'to', 'region']);
      requireModel(clay, cmd);
      if (!isPresetName(args.from) || !isPresetName(args.to)) throw new CommandError(`${cmd}: "from" and "to" must be presets: ${PRESET_NAMES.join(', ')}.`);
      const region = optionalRegion(clay, cmd, args);
      clay.pushStep({ cmd, args: { from: args.from, to: args.to, recipe: clay.recipe(args.to), ...(region ? { region } : {}) } });
      return { ok: true };
    },
  },
  {
    name: 'paint.mood',
    summary:
      'Paint suggestion from a mood, e.g. "waterlogged and rotten", "old and rusty", "muddy": swaps materials and adds wear. ' +
      'Runs the suggestion (undo takes it back step by step) and returns it as a script. dry_run=true only returns the script.',
    usage: 'paint.mood("waterlogged and rotten")',
    params: ['text', 'region', 'dry_run'],
    run(clay, args) {
      const cmd = 'paint.mood';
      unknownKeys(cmd, args, ['text', 'region', 'dry_run']);
      requireModel(clay, cmd);
      const text = requiredString(cmd, args, 'text');
      const region = optionalRegion(clay, cmd, args);
      const { calls, moods } = suggestMood(text, region, describe(clay).materials.map((m) => m.material));
      if (!calls.length) {
        throw new CommandError(`${cmd}: no mood words found in "${text}". Try words like waterlogged, rotten, old, muddy, rusty, scuffed, broken.`);
      }
      const script = formatScript(calls, `mood: ${moods.join(', ')}`);
      if (optionalBoolean(cmd, args, 'dry_run', false)) return { script };
      clay.runCalls(calls);
      return { script, moods };
    },
  },
  {
    name: 'region.part',
    summary:
      'Name a part of the model: the area around the point nearest "at", up to sharp edges, a different material or colour ' +
      '(like Fill). symmetry adds the mirrored part; add=true adds to a region you already have.',
    usage: 'region.part("lid", at=[0, 0.5, 0])',
    params: ['name', 'at', 'tolerance', 'symmetry', 'add'],
    run(clay, args) {
      const cmd = 'region.part';
      unknownKeys(cmd, args, ['name', 'at', 'tolerance', 'symmetry', 'add']);
      requireModel(clay, cmd);
      const name = regionNameArg(cmd, args);
      const at = requiredPoint(cmd, args, 'at').map((v) => quantize(v));
      const tolerance = optionalNumber(cmd, args, 'tolerance', 0.2, 0, 1);
      const symmetry = optionalBoolean(cmd, args, 'symmetry', clay.project.settings.symmetry);
      clay.pushStep({ cmd, args: { name, at, tolerance: tolerance >= 1 ? 10 : tolerance, symmetry, add: optionalBoolean(cmd, args, 'add', false) } });
      return regionSummary(clay, name);
    },
  },
  {
    name: 'region.box',
    summary: 'Name the part of the model inside a box from "min" [x, y, z] to "max" [x, y, z] (metres). add=true adds to an existing region.',
    usage: 'region.box("lid", min=[-0.5, 0.44, -0.3], max=[0.5, 0.6, 0.3])',
    params: ['name', 'min', 'max', 'add'],
    run(clay, args) {
      const cmd = 'region.box';
      unknownKeys(cmd, args, ['name', 'min', 'max', 'add']);
      requireModel(clay, cmd);
      const name = regionNameArg(cmd, args);
      const min = requiredPoint(cmd, args, 'min').map((v) => quantize(v));
      const max = requiredPoint(cmd, args, 'max').map((v) => quantize(v));
      clay.pushStep({ cmd, args: { name, min, max, add: optionalBoolean(cmd, args, 'add', false) } });
      return regionSummary(clay, name);
    },
  },
  {
    name: 'region.sphere',
    summary: 'Name the part of the model within "radius" metres of "at" (e.g. a face, a knot in the wood). symmetry adds the mirror image.',
    usage: 'region.sphere("face", at=[0, 1.6, 0.1], radius=0.09)',
    params: ['name', 'at', 'radius', 'symmetry', 'add'],
    run(clay, args) {
      const cmd = 'region.sphere';
      unknownKeys(cmd, args, ['name', 'at', 'radius', 'symmetry', 'add']);
      requireModel(clay, cmd);
      const name = regionNameArg(cmd, args);
      clay.pushStep({
        cmd,
        args: {
          name,
          at: requiredPoint(cmd, args, 'at').map((v) => quantize(v)),
          radius: optionalNumber(cmd, args, 'radius', 0.1, 0.001, 50),
          symmetry: optionalBoolean(cmd, args, 'symmetry', clay.project.settings.symmetry),
          add: optionalBoolean(cmd, args, 'add', false),
        },
      });
      return regionSummary(clay, name);
    },
  },
  {
    name: 'region.bones',
    summary: 'Name the part of a skinned model that follows these bones most, e.g. region.bones("face", ["Head"]).',
    usage: 'region.bones("left arm", ["LeftUpperArm", "LeftLowerArm"])',
    params: ['name', 'bones', 'add'],
    run(clay, args) {
      const cmd = 'region.bones';
      unknownKeys(cmd, args, ['name', 'bones', 'add']);
      requireModel(clay, cmd);
      const name = regionNameArg(cmd, args);
      const bones = args.bones;
      if (!Array.isArray(bones) || !bones.length || !bones.every((b) => typeof b === 'string')) {
        throw new CommandError(`${cmd}: "bones" must be a list of bone names, like ["Head"].`);
      }
      clay.pushStep({ cmd, args: { name, bones, add: optionalBoolean(cmd, args, 'add', false) } });
      return regionSummary(clay, name);
    },
  },
  {
    name: 'region.delete',
    summary: 'Forget a named region (the model does not change).',
    usage: 'region.delete("lid")',
    params: ['name'],
    run(clay, args) {
      unknownKeys('region.delete', args, ['name']);
      clay.pushStep({ cmd: 'region.delete', args: { name: regionNameArg('region.delete', args) } });
      return { ok: true };
    },
  },
  {
    name: 'expression.new',
    summary:
      'Make a new expression (blend shape) for the face, from a starting point: ' +
      `${EXPRESSION_START_IDS.join(', ')}. The starting points use the face's proportions; blank starts with no change. ` +
      'Then expression.edit to sculpt it.',
    usage: 'expression.new("Smile", start="smile")',
    params: ['name', 'start'],
    run(clay, args) {
      const cmd = 'expression.new';
      unknownKeys(cmd, args, ['name', 'start']);
      requireModel(clay, cmd);
      const name = requiredString(cmd, args, 'name').trim();
      const start = args.start ?? 'blank';
      if (!isExpressionStart(start)) throw new CommandError(`${cmd}: "start" must be one of ${EXPRESSION_START_IDS.join(', ')}.`);
      clay.pushStep({ cmd, args: { name, start } });
      return expressionSummary(clay);
    },
  },
  {
    name: 'expression.edit',
    summary:
      'Show an expression on the model so the sculpt tools shape it (Reset area goes back to the neutral face). ' +
      'Finish with expression.done(). Bones, detail and export wait until then.',
    usage: 'expression.edit("Smile")',
    params: ['name'],
    run(clay, args) {
      const cmd = 'expression.edit';
      unknownKeys(cmd, args, ['name']);
      requireModel(clay, cmd);
      clay.pushStep({ cmd, args: { name: requiredString(cmd, args, 'name').trim() } });
      return expressionSummary(clay);
    },
  },
  {
    name: 'expression.done',
    summary: 'Keep what you sculpted as the expression and go back to the neutral face.',
    usage: 'expression.done()',
    params: [],
    run(clay, args) {
      unknownKeys('expression.done', args, []);
      clay.pushStep({ cmd: 'expression.done', args: {} });
      return expressionSummary(clay);
    },
  },
  {
    name: 'expression.rename',
    summary: 'Rename an expression. The name is what the game sees (Godot: blend shape name).',
    usage: 'expression.rename("Smile", to="Happy")',
    params: ['name', 'to'],
    run(clay, args) {
      const cmd = 'expression.rename';
      unknownKeys(cmd, args, ['name', 'to']);
      clay.pushStep({ cmd, args: { name: requiredString(cmd, args, 'name').trim(), to: requiredString(cmd, args, 'to').trim() } });
      return expressionSummary(clay);
    },
  },
  {
    name: 'expression.delete',
    summary: 'Delete an expression.',
    usage: 'expression.delete("Smile")',
    params: ['name'],
    run(clay, args) {
      const cmd = 'expression.delete';
      unknownKeys(cmd, args, ['name']);
      clay.pushStep({ cmd, args: { name: requiredString(cmd, args, 'name').trim() } });
      return expressionSummary(clay);
    },
  },
  {
    name: 'expression.list',
    summary: 'List the expressions, which one is being sculpted, and the starting points.',
    usage: 'expression.list()',
    params: [],
    run(clay, args) {
      unknownKeys('expression.list', args, []);
      return { ...expressionSummary(clay), starts: EXPRESSION_START_IDS.map((id) => ({ id, name: EXPRESSION_STARTS[id].name, hint: EXPRESSION_STARTS[id].hint })) };
    },
  },
  {
    name: 'expression.preview',
    summary: 'Show a mix of expressions (0..1 each) without changing the model; {} shows the neutral face.',
    usage: 'expression.preview({"Smile": 0.5, "Mouth open": 1})',
    params: ['mix'],
    run(clay, args) {
      const cmd = 'expression.preview';
      unknownKeys(cmd, args, ['mix']);
      const mix = args.mix ?? {};
      if (!isRecord(mix)) throw new CommandError(`${cmd}: "mix" must be {name: amount}.`);
      const names = clay.model.expressions.map((e) => e.name);
      const out = new Map<string, number>();
      for (const [k, v] of Object.entries(mix)) {
        const name = names.find((n) => n.toLowerCase() === k.toLowerCase());
        if (!name) throw new CommandError(`${cmd}: there is no expression called "${k}".`);
        if (typeof v !== 'number' || !Number.isFinite(v) || v < -1 || v > 1) throw new CommandError(`${cmd}: amounts are numbers from -1 to 1.`);
        out.set(name, v);
      }
      clay.setExpressionMix(out);
      return { mix: Object.fromEntries(clay.expressionMix) };
    },
  },
  {
    name: 'part.add',
    summary:
      'Put a ready-made body part on the figure where its own was: a head (style realistic or cartoon), hands ' +
      '(style relaxed or open; side left, right or both), feet (style bare or boot; side left, right or both), a torso ' +
      '(style masculine or feminine), arms or legs (style lean or strong; side left, right or both). The old part is cut away at the ' +
      'neck, wrist, ankle, or (torso) at the neck, shoulders and hips; an arm goes from the shoulder to the wrist, a leg from the hip ' +
      'to just above the ankle. Parts follow the classic proportions and become regions ("head", "left_hand", "right_hand", ' +
      '"left_foot", "right_foot", "torso", "left_arm", "right_arm", "left_leg", "right_leg") for Close-up. A new head starts without ' +
      'expressions. A torso and arms need the arms held out (T-pose). Put arms and legs on before hands and feet: these then fit the new wrists and ankles. ' +
      'saved="name" puts on one of your own parts from the library instead (see part.save); it is sized to this figure, mirrored ' +
      'for the other side, and fitted where it joins. A saved head keeps its expressions. A saved nose replaces the face\'s nose (the rest of the face stays); a saved ear replaces the ears ' +
      '(side left, right or both; the rest of the head stays).',
    usage: 'part.add("head", style="realistic")  part.add("hand", style="relaxed", side="both")  part.add("foot", style="boot")  part.add("torso", style="feminine")  part.add("arm", style="strong")  part.add("leg", style="lean", side="left")  part.add(saved="Grumpy head")',
    params: ['part', 'style', 'side'],
    run(clay, args) {
      const cmd = 'part.add';
      unknownKeys(cmd, args, ['part', 'style', 'side', 'saved']);
      requireModel(clay, cmd);
      const out: Record<string, unknown> = {};
      let part = args.part;
      if (args.saved !== undefined) {
        if (typeof args.saved !== 'string') throw new CommandError(`${cmd}: "saved" is the name of a part in your library.`);
        const entry = clay.library.get(args.saved);
        if (!entry) {
          const names = clay.library.list().map((e) => `"${e.name}"`);
          throw new CommandError(`${cmd}: there is no saved part "${args.saved}". ${names.length ? `Your parts: ${names.join(', ')}.` : 'Your library is empty: save a part first (part.save).'}`);
        }
        if (part !== undefined && part !== entry.kind) throw new CommandError(`${cmd}: "${entry.name}" is ${entry.kind === 'ear' || entry.kind === 'arm' ? 'an' : 'a'} ${entry.kind}, not a ${String(part)}.`);
        if (args.style !== undefined) throw new CommandError(`${cmd}: a saved part has no style.`);
        part = entry.kind;
        out.saved = partOnly(entry);
      } else {
        out.part = part;
      }
      if ((part === 'nose' || part === 'ear') && args.saved === undefined) {
        throw new CommandError(`${cmd}: ${part === 'ear' ? 'an ear' : 'a nose'} comes from your library: save one first (part.save("${part}", name=...)), then part.add(saved="name").`);
      }
      if (!['head', 'torso', 'arm', 'hand', 'leg', 'foot', 'nose', 'ear'].includes(String(part))) throw new CommandError(`${cmd}: "part" must be head, torso, arm, hand, leg or foot.`);
      if (args.style !== undefined) out.style = args.style;
      if ((part === 'head' || part === 'torso' || part === 'nose') && args.side !== undefined) throw new CommandError(`${cmd}: a ${String(part)} has no side.`);
      if (args.side !== undefined) out.side = args.side;
      clay.pushStep({ cmd, args: out });
      return partSummary(clay);
    },
  },
  {
    name: 'part.save',
    summary:
      'Save a part of the figure to your library, to put on other figures (part.add(saved=...)): the head, torso, or one hand, ' +
      'foot, arm or leg (side left or right; default left). It takes the part\'s region if it was put on, or else what is in its ' +
      'slot, with its paint and (a head) its expressions. A nose is kept as its shape on the face (no paint): put on another head, ' +
      'it takes the old nose\'s place, in the classic spot, sized to that head (region "nose"). An ear (side left or right) is kept the same way, ' +
      'seen from the side, without paint: put on, it takes the place of the old ear (regions "left_ear", "right_ear"), as a left one mirrored for the right. ' +
      'The same name replaces the old part. The model does not change.',
    usage: 'part.save("head", name="Grumpy head")  part.save("nose", name="Roman nose")  part.save("ear", name="Elf ear")  part.save("hand", side="right", name="Claw")',
    params: ['part', 'name', 'side'],
    run(clay, args) {
      const cmd = 'part.save';
      unknownKeys(cmd, args, ['part', 'name', 'side']);
      requireModel(clay, cmd);
      const kind = args.part;
      if (!isLibraryKind(kind)) throw new CommandError(`${cmd}: "part" must be head, nose, ear, torso, arm, hand, leg or foot.`);
      const side = args.side ?? 'left';
      if ((kind === 'head' || kind === 'torso' || kind === 'nose') && args.side !== undefined) throw new CommandError(`${cmd}: a ${kind} has no side.`);
      if (side !== 'left' && side !== 'right') throw new CommandError(`${cmd}: "side" is left or right.`);
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name || name.length > 40) throw new CommandError(`${cmd}: give the part a "name" (1 to 40 letters).`);
      const replaced = !!clay.library.get(name);
      const part = clay.savePart(kind, side, name);
      clay.library.put({ ...part, saved: new Date().toISOString() });
      return { name, part: kind, points: part.points, expressions: part.expressions, replaced };
    },
  },
  {
    name: 'part.library',
    summary: 'The parts saved in your library: name, kind, size and when saved.',
    usage: 'part.library()',
    params: [],
    run(clay, args) {
      unknownKeys('part.library', args, []);
      return {
        parts: clay.library.list().map((e) => ({ name: e.name, part: e.kind, points: e.points, expressions: e.expressions, saved: e.saved })),
      };
    },
  },
  {
    name: 'part.forget',
    summary: 'Take a saved part out of your library. Figures it was put on keep it.',
    usage: 'part.forget("Grumpy head")',
    params: ['name'],
    run(clay, args) {
      const cmd = 'part.forget';
      unknownKeys(cmd, args, ['name']);
      if (typeof args.name !== 'string' || !clay.library.get(args.name)) throw new CommandError(`${cmd}: there is no saved part "${String(args.name)}".`);
      clay.library.remove(args.name);
      return { forgot: args.name, parts: clay.library.list().map((e) => e.name) };
    },
  },
  {
    name: 'eyes.add',
    summary:
      'Eyes that move: lids are shaped round each eye (an almond-shaped opening) and a loose, glossy eyeball with an iris and pupil goes ' +
      'in each socket. Round eyes already sculpted are used; on a plain head the eyes go where the proportion rules put them. ' +
      'A human skeleton gets LeftEye and RightEye bones. Then the Blink, Wink, Squint, Wide and Look expressions can be made. ' +
      `With eyes already in, this only changes the iris colour. iris: ${IRIS_NAMES.join(', ')} or a colour like "#4a7a9a".`,
    usage: 'eyes.add(iris="blue")',
    params: ['iris'],
    run(clay, args) {
      const cmd = 'eyes.add';
      unknownKeys(cmd, args, ['iris']);
      requireModel(clay, cmd);
      const iris = args.iris ?? 'brown';
      if (!irisHex(iris)) throw new CommandError(`${cmd}: "iris" must be ${IRIS_NAMES.join(', ')} or a colour like "#4a7a9a".`);
      const had = clay.model.regions.has(EYE_REGIONS.left);
      clay.pushStep({ cmd, args: { iris } });
      return { ...partSummary(clay), eyes: had ? 'recoloured' : 'added', iris };
    },
  },
  {
    name: 'part.fuse',
    summary:
      'Melt the joins: where parts go into each other (a head on a neck, a hand on an arm), the surfaces are joined into one ' +
      'and smoothed at the join, so no line is left. Everything away from the joins stays as it was; paint, regions and ' +
      'expressions are kept. Afterwards a part can still be put on again (it is cut out as before).',
    usage: 'part.fuse()',
    params: [],
    run(clay, args) {
      const cmd = 'part.fuse';
      unknownKeys(cmd, args, []);
      requireModel(clay, cmd);
      clay.pushStep({ cmd, args: {} });
      return { ...partSummary(clay), fused: true };
    },
  },
  {
    name: 'part.list',
    summary: 'Which ready-made parts the figure has, and the parts and styles there are.',
    usage: 'part.list()',
    params: [],
    run(clay, args) {
      unknownKeys('part.list', args, []);
      return {
        ...partSummary(clay),
        templates: {
          head: Object.entries(PART_STYLES.head).map(([style, t]) => ({ style, ...t })),
          hand: Object.entries(PART_STYLES.hand).map(([style, t]) => ({ style, ...t })),
          foot: Object.entries(PART_STYLES.foot).map(([style, t]) => ({ style, ...t })),
          torso: Object.entries(PART_STYLES.torso).map(([style, t]) => ({ style, ...t })),
          arm: Object.entries(PART_STYLES.arm).map(([style, t]) => ({ style, ...t })),
          leg: Object.entries(PART_STYLES.leg).map(([style, t]) => ({ style, ...t })),
        },
      };
    },
  },
  {
    name: 'region.list',
    summary: 'List the named regions (share of the model, box, materials), and the body parts a skinned model offers.',
    usage: 'region.list()',
    params: [],
    run(clay, args) {
      unknownKeys('region.list', args, []);
      return { regions: describe(clay).parts, body_parts: bodyParts(clay) };
    },
  },
  {
    name: 'sculpt.region',
    summary:
      `Sculpt a whole region at once: ${REGION_TOOLS.join(', ')}. strength 0..1. The edge of the region blends in. ` +
      'Roughen gives weathered stone or rotten wood.',
    usage: 'sculpt.region("lid", "flatten", strength=0.8)',
    params: ['region', 'tool', 'strength'],
    run(clay, args) {
      const cmd = 'sculpt.region';
      unknownKeys(cmd, args, ['region', 'tool', 'strength']);
      requireModel(clay, cmd);
      const region = optionalRegion(clay, cmd, args);
      if (!region) throw new CommandError(`${cmd}: "region" must be a region name like "lid", or "all".`);
      if (!isRegionTool(args.tool)) throw new CommandError(`${cmd}: "tool" must be one of ${REGION_TOOLS.join(', ')}.`);
      clay.pushStep({ cmd, args: { region, tool: args.tool, strength: optionalNumber(cmd, args, 'strength', 0.5, 0, 1) } });
      return { ok: true };
    },
  },
  {
    name: 'make',
    summary:
      'Text to starting shape: build a starting model from a one-line request, e.g. "an old waterlogged crate of earth", ' +
      `"a sailor", "a rough rock", "a barrel". Adds named parts, paint and bones where it helps. Knows: ${KNOWN_THINGS.join(', ')} ` +
      '(and similar words). Returns the script it ran; dry_run=true only returns the script.',
    usage: 'make("an old waterlogged crate of earth")',
    params: ['text', 'dry_run'],
    run(clay, args) {
      const cmd = 'make';
      unknownKeys(cmd, args, ['text', 'dry_run']);
      const text = requiredString(cmd, args, 'text');
      let suggestion: ReturnType<typeof suggestShape>;
      try {
        suggestion = suggestShape(text);
      } catch (err) {
        throw new CommandError(`${cmd}: ${err instanceof Error ? err.message : String(err)}`);
      }
      const script = formatScript(suggestion.calls, `${text.trim()} → ${suggestion.label}`);
      if (optionalBoolean(cmd, args, 'dry_run', false)) return { script, label: suggestion.label };
      if (clay.project.name === 'untitled' || clay.project.name === 'my crate') clay.run('rename', { name: text.trim().replace(/^(an?|the)\s+/i, '').slice(0, 40) });
      if (clay.model.mesh) clay.run('checkpoint', { label: `before make: ${text.trim().slice(0, 40)}` });
      clay.runCalls(suggestion.calls);
      return { script, label: suggestion.label, model: describe(clay).text };
    },
  },
  {
    name: 'bones.suggest',
    summary: 'Rig suggestion: pick the skeleton for this shape (figure → human, animal → four legs, others → prop), fit it and auto-skin.',
    usage: 'bones.suggest()',
    params: ['dry_run'],
    run(clay, args) {
      const cmd = 'bones.suggest';
      unknownKeys(cmd, args, ['dry_run']);
      requireModel(clay, cmd);
      const calls = rigFor(clay.model.shape);
      const script = formatScript(calls);
      if (optionalBoolean(cmd, args, 'dry_run', false)) return { script };
      clay.runCalls(calls);
      return { script, ...boneList(clay) };
    },
  },
  {
    name: 'screenshot',
    summary:
      `A picture of the model as a PNG data URL. view: ${SCREENSHOT_VIEWS.join(', ')} ("left" looks at the model's own left side, +X). ` +
      'size in pixels (default 512). region (a named region like "head" or "left_hand") pictures that part close up. Needs Clay open on a screen.',
    usage: 'screenshot(view="front", region="head")',
    params: ['view', 'size', 'region'],
    run(clay, args) {
      const cmd = 'screenshot';
      unknownKeys(cmd, args, ['view', 'size', 'region']);
      const view = (args.view ?? 'three_quarter') as ScreenshotView;
      if (!SCREENSHOT_VIEWS.includes(view)) throw new CommandError(`${cmd}: "view" must be one of ${SCREENSHOT_VIEWS.join(', ')}.`);
      const size = Math.round(optionalNumber(cmd, args, 'size', 512, 64, 2048));
      if (!clay.view) throw new CommandError(`${cmd}: there is no screen here. Open Clay in a browser to take pictures.`);
      const region = optionalRegion(clay, cmd, args);
      const box = region ? clay.areaInfo({ region }).box : undefined;
      return clay.view.screenshot(view, size, box).then((image) => ({ view, width: size, height: size, image }));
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
    summary:
      'Make a game-ready .glb for Godot, simplified to the budget (prop, character, hero; default: the project\'s). ' +
      'Returns a promise of { fileName, data, triangles, bones, notes }.',
    usage: 'export(budget="prop", bake=1024, lods=true)',
    params: ['budget', 'bake', 'lods'],
    run(clay, args) {
      unknownKeys('export', args, ['budget', 'bake', 'lods']);
      if (!clay.model.geometry) throw new CommandError('export: there is no model yet. Start from a shape first.');
      if (clay.model.editing) throw new CommandError(`export: you are sculpting the expression "${clay.model.editing}". Tap Done (expression.done()) first.`);
      const budget = args.budget ?? clay.project.settings.budget;
      if (typeof budget !== 'string' || !(budget in BUDGET_TRIANGLES)) throw new CommandError('export: "budget" must be prop, character or hero.');
      const bake = args.bake === undefined || args.bake === false || args.bake === 0 ? undefined : args.bake === true ? 1024 : args.bake;
      if (bake !== undefined && (typeof bake !== 'number' || ![256, 512, 1024, 2048, 4096].includes(bake))) {
        throw new CommandError('export: "bake" is the texture size: 256, 512, 1024, 2048 or 4096 (or true for 1024).');
      }
      return exportGlb(clay.model, clay.project.name, BUDGET_TRIANGLES[budget as Budget], { bake, lods: args.lods === true });
    },
  },
  {
    name: 'move',
    summary: 'Move the whole model (and its bones) by [x, y, z] metres.',
    usage: 'move(by=[0, 0.1, 0])',
    params: ['by'],
    run(clay, args) {
      unknownKeys('move', args, ['by']);
      requireModel(clay, 'move');
      if (!isPoint(args.by)) throw new CommandError('move: "by" must be [x, y, z] in metres.');
      const by = roundVec(args.by as number[]).map((v) => quantize(v));
      clay.pushStep({ cmd: 'move', args: { by } });
      return { moved: by };
    },
  },
  {
    name: 'ground',
    summary: 'Stand the model on the ground (its lowest point at y = 0); centre=true also centres it over x = 0, z = 0.',
    usage: 'ground(centre=true)',
    params: ['centre'],
    run(clay, args) {
      unknownKeys('ground', args, ['centre', 'center']);
      requireModel(clay, 'ground');
      const by = groundOffset(clay.model, args.centre === true || args.center === true).map((v) => quantize(v));
      if (by.every((v) => v === 0)) return { moved: [0, 0, 0], note: 'It already stands on the ground.' };
      clay.pushStep({ cmd: 'move', args: { by } });
      return { moved: by };
    },
  },
  {
    name: 'check',
    summary: 'The game-ready meter: green, yellow or red, with what is wrong and the command that fixes each thing.',
    usage: 'check()',
    params: [],
    run(clay) {
      return gameReady(clay.model, clay.project.settings.budget);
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

function boneList(clay: Clay): { template: string | null; skinned: boolean; bones: { name: string; parent: string | null; joint: number[]; tail: number[] }[] } {
  const rig = clay.model.rig;
  if (!rig) return { template: null, skinned: false, bones: [] };
  return {
    template: rig.template,
    skinned: !!rig.weights,
    bones: rig.names.map((name, b) => ({
      name,
      parent: rig.parents[b] >= 0 ? rig.names[rig.parents[b]] : null,
      joint: roundVec(jointOf(rig, b)),
      tail: roundVec(tailOf(rig, b)),
    })),
  };
}

/** The bone on the other side (LeftHand ↔ RightHand), or the bone itself. */
export function twinBone(name: string): string {
  return mirrorName(name) ?? name;
}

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
  game_ready: ReadyLevel;
  /** What keeps it from green, and how to fix each thing. */
  issues: ReadyIssue[];
  /** Share of the surface painted with each material, largest first. */
  materials: { material: PresetName; share: number }[];
  /** Named regions: share of the model, box (metres) and the materials on them. */
  parts: { name: string; share: number; min: number[]; max: number[]; materials: PresetName[] }[];
  /** The skeleton: template, number of bones and whether the skin is set up. */
  bones: { template: string; count: number; skin: 'none' | 'ready' | 'stale' } | null;
  /** Expression (blend shape) names, and the one being sculpted right now. */
  expressions: string[];
  editing_expression: string | null;
  steps: number;
  text: string;
}

function materialShares(mesh: Model['mesh']): { material: PresetName; share: number }[] {
  if (!mesh) return [];
  const counts = new Map<number, number>();
  for (let v = 0; v < mesh.vertexCount; v++) counts.set(mesh.matIds[v], (counts.get(mesh.matIds[v]) ?? 0) + 1);
  return [...counts]
    .map(([id, n]) => ({ material: presetName(id), share: Math.round((n / mesh.vertexCount) * 100) / 100 }))
    .sort((a, b) => b.share - a.share);
}

export function describe(clay: Clay): Description {
  const { project, model } = clay;
  const limit = BUDGET_TRIANGLES[project.settings.budget];
  const box = model.mesh?.bounds() ?? null;
  const game = Math.min(model.triangles, limit);
  const size = box ? (box.getSize(new THREE.Vector3()).toArray().map(round) as Vec3) : null;
  const materials = materialShares(model.mesh);
  const painted = materials.length
    ? ` Painted with ${materials.map((m) => `${m.material} ${Math.round(m.share * 100)}%`).join(', ')}.`
    : '';
  const parts = model.mesh
    ? [...model.regions].map(([name, mask]) => {
      const info = regionInfo(model.mesh!, mask);
      const mats = new Map<number, number>();
      for (let v = 0; v < mask.length; v++) if (mask[v]) mats.set(model.mesh!.matIds[v], (mats.get(model.mesh!.matIds[v]) ?? 0) + 1);
      return {
        name,
        share: info ? Math.round(info.share * 100) / 100 : 0,
        min: info ? roundVec(info.min) : [],
        max: info ? roundVec(info.max) : [],
        materials: [...mats].sort((a, b) => b[1] - a[1]).map(([id]) => presetName(id)),
      };
    })
    : [];
  const partText = parts.length ? ` Parts: ${parts.map((p) => `${p.name} (${p.materials.join('/') || 'empty'})`).join(', ')}.` : '';
  const ready = gameReady(model, project.settings.budget);
  const rig = model.rig;
  const bones = rig ? { template: rig.template, count: rig.names.length, skin: (!rig.weights ? 'none' : rig.stale ? 'stale' : 'ready') as 'none' | 'ready' | 'stale' } : null;
  const boneText = bones
    ? ` Bones: ${TEMPLATE_LABELS[bones.template as keyof typeof TEMPLATE_LABELS].toLowerCase()} template, ${bones.count} bones, ` +
      (bones.skin === 'none' ? 'not skinned yet.' : bones.skin === 'stale' ? 'joints moved since auto-skin.' : 'skinned.')
    : '';
  const exprText = model.expressions.length
    ? ` Expressions: ${model.expressions.map((e) => e.name).join(', ')}.${model.editing ? ` Sculpting "${model.editing}" now (expression.done() to finish).` : ''}`
    : '';
  const text = model.shape && size && box
    ? `"${project.name}": started from ${/^[aeiou]/.test(model.shape) ? "an" : "a"} ${model.shape}; now ${size.map((n) => n.toFixed(2)).join(' × ')} m (w × h × d), ` +
      `x ${round(box.min.x)}..${round(box.max.x)}, y ${round(box.min.y)}..${round(box.max.y)}, z ${round(box.min.z)}..${round(box.max.z)}. ` +
      `${model.triangles.toLocaleString('en')} triangles at ${model.detail} detail; exports at ${game.toLocaleString('en')} ` +
      `for a ${project.settings.budget} budget.${readyText(ready)}${painted}${partText}${boneText}${exprText} Symmetry ${project.settings.symmetry ? 'on' : 'off'}. ${project.steps.length} steps.`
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
    game_ready: ready.level,
    issues: ready.issues,
    materials,
    parts,
    bones,
    expressions: model.expressions.map((e) => e.name),
    editing_expression: model.editing,
    steps: project.steps.length,
    text,
  };
}

function partSummary(clay: Clay): { parts: string[]; triangles: number } {
  const parts = [...Object.values(PART_REGIONS), NOSE_REGION, ...Object.values(EAR_REGIONS), ...Object.values(EYE_REGIONS)].filter((r) => clay.model.regions.has(r));
  return { parts, triangles: clay.model.triangles };
}

function expressionSummary(clay: Clay): { expressions: string[]; editing: string | null } {
  return { expressions: clay.model.expressions.map((e: Expression) => e.name), editing: clay.model.editing };
}

function readyText(r: ReadyReport): string {
  if (r.level === 'green') return ' Game-ready: green.';
  if (r.level === 'empty') return '';
  return ` Game-ready: ${r.level} (${r.issues.map((i) => i.text).join(' ')})`;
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
    case 'detail.local':
      return 'More detail here';
    case 'move':
      return (step.args.by as number[])[0] === 0 && (step.args.by as number[])[2] === 0 ? 'Stand on ground' : 'Move model';
    case 'paint.brush':
      return `Paint: ${paintLabel(step.args)}`;
    case 'paint.soften':
      return 'Soften paint';
    case 'paint.fill':
      return `Fill: ${paintLabel(step.args)}`;
    case 'paint.all':
      return `Whole model: ${paintLabel(step.args)}`;
    case 'paint.wear':
      return isWearEffect(step.args.effect) ? WEAR_LABELS[step.args.effect] : 'Wear';
    case 'paint.region':
      return `${step.args.region === 'all' ? 'Whole model' : String(step.args.region).replace(/_/g, ' ')}: ${paintLabel(step.args)}`;
    case 'paint.swap':
      return `Swap ${String(step.args.from).replace(/_/g, ' ')} → ${String(step.args.to).replace(/_/g, ' ')}`;
    case 'sculpt.region':
      return `${String(step.args.tool)[0].toUpperCase()}${String(step.args.tool).slice(1)} ${String(step.args.region).replace(/_/g, ' ')}`;
    case 'region.part':
    case 'region.box':
    case 'region.sphere':
    case 'region.bones':
      return `Name part: ${String(step.args.name).replace(/_/g, ' ')}`;
    case 'region.delete':
      return `Forget part: ${String(step.args.name).replace(/_/g, ' ')}`;
    case 'bones.template':
      return isTemplateName(step.args.template) ? `Bones: ${TEMPLATE_LABELS[step.args.template].toLowerCase()}` : 'Remove bones';
    case 'bones.move':
      return `Move ${String(step.args.bone)}`;
    case 'bones.fit':
      return 'Fit joints';
    case 'bones.autoskin':
      return 'Auto-skin';
    case 'bones.paint':
      return `${step.args.mode === 'remove' ? 'Less' : 'More'} ${String(step.args.bone)}`;
    case 'part.fuse':
      return 'Melt joins';
    case 'eyes.add':
      return `Eyes (${String(step.args.iris ?? 'brown')})`;
    case 'part.add': {
      const a = step.args;
      if (isSavedPart(a.saved)) {
        const one = a.side === 'left' || a.side === 'right';
        return `Put on ${a.saved.name}${one ? ` (${String(a.side)})` : ''}`;
      }
      if (a.part === 'head') return `Put on ${a.style === 'cartoon' ? 'cartoon' : 'realistic'} head`;
      if (a.part === 'torso') return `Put on ${a.style === 'feminine' ? 'curvy' : 'broad'} torso`;
      const one = a.side === 'left' || a.side === 'right';
      if (a.part === 'arm' || a.part === 'leg') {
        return `Put on ${a.style === 'strong' ? 'strong' : 'lean'} ${one ? `${String(a.side)} ${String(a.part)}` : `${String(a.part)}s`}`;
      }
      if (a.part === 'foot') return `Put on ${one ? `${String(a.side)} ` : ''}${a.style === 'boot' ? (one ? 'boot' : 'boots') : one ? 'foot' : 'feet'}`;
      return `Put on ${one ? `${String(a.side)} hand` : 'hands'}`;
    }
    case 'expression.new':
      return `New expression: ${String(step.args.name)}`;
    case 'expression.edit':
      return `Sculpt expression: ${String(step.args.name)}`;
    case 'expression.done':
      return 'Expression done';
    case 'expression.rename':
      return `Rename expression: ${String(step.args.to)}`;
    case 'expression.delete':
      return `Delete expression: ${String(step.args.name)}`;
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
  reset: 'Reset area',
  crease: 'Crease',
  ridge: 'Ridge',
  puff: 'Puff',
  strands: 'Strands',
};

function paintLabel(args: Args): string {
  if (isPresetName(args.preset)) return PRESET_LABELS[args.preset];
  return typeof args.color === 'string' ? args.color : 'paint';
}
