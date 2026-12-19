import type * as THREE from 'three';
import { areaTriangles, isArea, regionWeights, spotWeights, type Area } from './area';
import { buildBaseMesh } from './mesh/baseMeshes';
import { FuseError, carryThroughFuse, fuseMesh } from './fuse';
import {
  PartError, appendPart, slotAnchors, buildFoot, buildHand, buildHead, buildLimb, buildTorso, isLimbStyle, type LimbSlot, carryThroughCut, cutAway, isFootStyle, isHandSide,
  isHandStyle, isHeadStyle, isPartKind, isTorsoStyle, findPartSlots, PART_REGIONS, type AnySlot, type HandSlot, type HeadSlot, type PartJob, type PartKind, type TorsoSlot,
} from './parts';
import type { RawMesh } from './mesh/baseMeshes';
import { PART_FORMAT, isSavedPart, placePart, savePart, type LibraryKind, type PlacedPart, type SavedPart } from './library';
import {
  FeatureError, clearFeature, coarseFeatureTriangles, featureRegion, featureView, packFeature, placeFeature, planFeature, readFeature,
  turnRaw, unpackFeature, unpinchFeature, type FeatureKind, type FeatureSide,
} from './features';
import { EYE_REGIONS, EyeError, coarseEyeTriangles, eyeDelta, type EyeStart, eyeball, eyeMask, eyesOf, findEyes, irisHex, pinEyes, repaintEye, shapeLids, skinWithEyes, withEyeBones } from './eyes';
import { headFrame } from './proportions';
import { EXPRESSION_STARTS, isExpressionName, isExpressionStart, starterDelta, subdivideDelta, type Expression } from './expressions';
import { Stroke, isTool, type PathPoint, type StrokeOptions } from './mesh/brushes';
import {
  PRESETS, PRESET_NAMES, PaintStroke, applyWear, cleanRecipe, fillPart, isHexColor, isPresetName, isWearEffect, paintAll, paintMask, partMask,
  type PaintStrokeOptions, type PaintTarget, type PaintTool,
} from './mesh/paint';
import { SculptMesh, type Delta, type PaintDelta } from './mesh/SculptMesh';
import {
  WeightStroke, boneIndex, cloneRig, fitJoints, isTemplateName, makeRig, moveJoint, revertWeights, subdivideWeights,
  type Rig, type WeightDelta, type WeightStrokeOptions,
} from './rig';
import {
  boneMask, bonesForRegion, boxMask, isRegionTool, regionKey, sculptRegion, sphereMask, subdivideMask, type Mask,
} from './regions';
import { SHAPES, isShapeName } from './shapes';
import type { ShapeName, Step, Vec3 } from './types';

export type Detail = 'low' | 'medium' | 'high';
export const DETAILS: Detail[] = ['low', 'medium', 'high'];

/** The model as the mesh engine holds it right now. */
export interface Model {
  shape: ShapeName | null;
  size: Vec3 | null;
  detail: Detail;
  mesh: SculptMesh | null;
  geometry: THREE.BufferGeometry | null;
  triangles: number;
  /** Skeleton and skin weights, if the model has bones. */
  rig: Rig | null;
  /** Named regions (keys are lower case with underscores). */
  regions: ReadonlyMap<string, Mask>;
  /** Expressions (blend shapes), in the order they were made. */
  expressions: readonly Expression[];
  /** The expression being sculpted right now (the mesh shows it), or null for the neutral face. */
  editing: string | null;
}

/** How to take a step back: a list of moved vertices, or the whole previous model. */
export type UndoRecord =
  | { kind: 'delta'; delta: Delta; bytes: number }
  | { kind: 'paint'; delta: PaintDelta; bytes: number }
  | { kind: 'weights'; delta: WeightDelta; bytes: number }
  | { kind: 'model'; model: ModelState; bytes: number };

interface ModelState {
  shape: ShapeName | null;
  size: Vec3 | null;
  detail: Detail;
  mesh: SculptMesh | null;
  rig: Rig | null;
  regions: Map<string, Mask>;
  expressions: Expression[];
  /** While an expression is sculpted: its name, the neutral positions and the Reset-area shape to put back. */
  editing: { name: string; neutral: Float32Array; base: Float32Array } | null;
  /**
   * Where parts were put on ("left_wrist", "left_ankle", "left_shoulder", "left_hip" …: the middle
   * of the cut and the limb's direction), so the next part there goes on in the same place
   * however the shape around it has changed. Used when the model has no human bones.
   */
  anchors: Map<string, [Vec3, Vec3]>;
}

const EMPTY: ModelState = { shape: null, size: null, detail: 'low', mesh: null, rig: null, regions: new Map(), expressions: [], editing: null, anchors: new Map() };

/** Steps that may happen while an expression is being sculpted. */
const WHILE_EDITING = new Set(['new', 'sculpt', 'sculpt.region', 'paint.brush', 'paint.soften', 'paint.fill', 'paint.all', 'paint.wear', 'paint.region', 'paint.swap', 'expression.done']);

export class StepError extends Error {}

/**
 * Applies steps to the model. Each step gives back an undo record. Replaying
 * the same steps from empty always builds exactly the same mesh.
 */
export class Engine {
  private state: ModelState = { ...EMPTY };

  get model(): Model {
    const s = this.state;
    return { ...s, editing: s.editing?.name ?? null, geometry: s.mesh?.geometry ?? null, triangles: s.mesh?.triangleCount ?? 0 };
  }

  get mesh(): SculptMesh | null {
    return this.state.mesh;
  }

  /** Apply a step. Throws StepError (and changes nothing) if the step is not valid here. */
  apply(step: Step): UndoRecord {
    const editing = this.state.editing;
    if (editing && !WHILE_EDITING.has(step.cmd) && !step.cmd.startsWith('region.')) {
      throw new StepError(`You are sculpting the expression "${editing.name}". Tap Done (expression.done()) first.`);
    }
    switch (step.cmd) {
      case 'new': {
        const shape = step.args.shape;
        if (!isShapeName(shape)) throw new StepError(`Unknown shape "${String(shape)}".`);
        const size = (step.args.size as Vec3 | undefined) ?? SHAPES[shape].defaultSize;
        const before = this.state;
        const mesh = new SculptMesh(buildBaseMesh(shape, size));
        // New shapes start painted with their material (built-in recipe, so replays match).
        const material = SHAPES[shape].material;
        paintAll(mesh, { preset: material, recipe: PRESETS[material] });
        this.state = { shape, size, detail: 'low', mesh, rig: null, regions: new Map(), expressions: [], editing: null, anchors: new Map() };
        return { kind: 'model', model: before, bytes: before.mesh?.byteSize ?? 0 };
      }
      case 'detail': {
        const mesh = this.requireMesh('detail');
        const level = step.args.level as Detail;
        const target = DETAILS.indexOf(level);
        const current = DETAILS.indexOf(this.state.detail);
        if (target < 0) throw new StepError(`Detail must be ${DETAILS.join(', ')}.`);
        if (target <= current) {
          throw new StepError(`The model is already at ${this.state.detail} detail. Use undo to go back to a lower level.`);
        }
        const before = this.state;
        const rig = before.rig;
        let weights = rig?.weights ?? null;
        const B = rig?.names.length ?? 0;
        const regions = new Map(before.regions);
        let expressions = before.expressions;
        const carry = (oldV: number, parents: Uint32Array) => {
          if (weights) weights = subdivideWeights(weights, B, oldV, parents);
          for (const [k, m] of regions) regions.set(k, subdivideMask(m, oldV, parents));
          expressions = expressions.map((e) => ({ name: e.name, delta: subdivideDelta(e.delta, oldV, parents) }));
        };
        let raw = mesh.subdivide();
        carry(mesh.vertexCount, raw.parents!);
        for (let i = current + 1; i < target; i++) {
          const m = new SculptMesh(raw);
          raw = m.subdivide();
          carry(m.vertexCount, raw.parents!);
          m.dispose();
        }
        // Skin weights follow the new points (each the average of the two it sits between).
        this.state = { ...before, detail: level, mesh: new SculptMesh(raw), rig: rig ? { ...rig, weights } : null, regions, expressions };
        return { kind: 'model', model: before, bytes: before.mesh?.byteSize ?? 0 };
      }
      case 'move': {
        // Shift the whole model (and its bones), e.g. to stand it on the ground.
        const mesh = this.requireMesh('move');
        const by = step.args.by as Vec3;
        if (!Array.isArray(by) || by.length !== 3 || !by.every((n) => Number.isFinite(n))) throw new StepError('move: "by" must be [x, y, z] in metres.');
        const before = this.state;
        const raw = mesh.copyRaw();
        for (const arr of [raw.positions, raw.base!]) {
          for (let i = 0; i < arr.length; i += 3) {
            arr[i] += by[0];
            arr[i + 1] += by[1];
            arr[i + 2] += by[2];
          }
        }
        let rig = before.rig;
        if (rig) {
          rig = cloneRig(rig);
          for (let i = 0; i < rig.joints.length; i += 3) {
            rig.joints[i] += by[0];
            rig.joints[i + 1] += by[1];
            rig.joints[i + 2] += by[2];
          }
        }
        const anchors = new Map([...before.anchors].map(([key, [at, dir]]) => [key, [[at[0] + by[0], at[1] + by[1], at[2] + by[2]] as Vec3, dir] as [Vec3, Vec3]]));
        this.state = { ...before, mesh: new SculptMesh(raw), rig, anchors };
        return { kind: 'model', model: before, bytes: before.mesh?.byteSize ?? 0 };
      }
      case 'detail.local': {
        // More detail in one area only (a face, the hands), so small tools have clay to work with.
        const mesh = this.requireMesh('detail');
        const marked = areaTriangles(mesh, this.areaWeights(step.args.area)!);
        if (!marked.some((m) => m)) throw new StepError('detail.local: the area has no part of the model in it.');
        const before = this.state;
        const raw = mesh.refine(marked);
        const { rig, regions, expressions } = this.carryToFiner(mesh.vertexCount, raw.parents!);
        this.state = { ...before, mesh: new SculptMesh(raw), rig, regions, expressions };
        return { kind: 'model', model: before, bytes: before.mesh?.byteSize ?? 0 };
      }
      case 'sculpt': {
        const options = strokeOptions(step.args);
        options.area = this.areaWeights(step.args.area);
        const stroke = this.beginStroke(options);
        const path = step.args.path as PathPoint[];
        for (const point of path) stroke.addPoint(point);
        const delta = stroke.end();
        return { kind: 'delta', delta, bytes: delta.indices.byteLength + delta.old.byteLength };
      }
      case 'paint.brush':
      case 'paint.soften': {
        const stroke = this.beginPaintStroke(paintStrokeOptions(step.cmd === 'paint.brush' ? 'brush' : 'soften', step.args));
        for (const point of step.args.path as PathPoint[]) stroke.addPoint(point);
        return paintRecord(stroke.end());
      }
      case 'paint.fill': {
        const mesh = this.requireMesh('fill');
        const target = paintTarget('fill', step.args);
        const at = step.args.at as Vec3;
        const seeds = [mesh.nearestVertex(at)];
        if (step.args.symmetry === true && at[0] !== 0) seeds.push(mesh.nearestVertex([-at[0], at[1], at[2]]));
        const tolerance = typeof step.args.tolerance === 'number' ? step.args.tolerance : undefined;
        mesh.beginPaintRecord();
        fillPart(mesh, seeds, target, tolerance);
        return paintRecord(mesh.endPaintRecord());
      }
      case 'paint.all': {
        const mesh = this.requireMesh('paint');
        const target = paintTarget('paint', step.args);
        mesh.beginPaintRecord();
        paintAll(mesh, target);
        return paintRecord(mesh.endPaintRecord());
      }
      case 'paint.wear': {
        const mesh = this.requireMesh('wear');
        const effect = step.args.effect;
        if (!isWearEffect(effect)) throw new StepError(`wear: unknown effect "${String(effect)}".`);
        const amount = Math.min(1, Math.max(0, Number(step.args.amount)));
        if (!Number.isFinite(amount)) throw new StepError('wear: "amount" must be a number from 0 to 1.');
        const mask = step.args.region === undefined ? null : this.regionMask(step.args.region);
        mesh.beginPaintRecord();
        applyWear(mesh, effect, amount, mask);
        return paintRecord(mesh.endPaintRecord());
      }
      case 'paint.region': {
        const mesh = this.requireMesh('paint');
        const mask = this.regionMask(step.args.region);
        const target = paintTarget('paint', step.args);
        mesh.beginPaintRecord();
        paintMask(mesh, mask, target);
        return paintRecord(mesh.endPaintRecord());
      }
      case 'paint.swap': {
        const mesh = this.requireMesh('paint');
        const from = step.args.from;
        if (!isPresetName(from)) throw new StepError(`paint.swap: unknown preset "${String(from)}".`);
        const id = PRESET_NAMES.indexOf(from);
        const region = step.args.region === undefined ? null : this.regionMask(step.args.region);
        const mask = new Uint8Array(mesh.vertexCount);
        for (let v = 0; v < mask.length; v++) mask[v] = mesh.matIds[v] === id && (!region || region[v]) ? 1 : 0;
        mesh.beginPaintRecord();
        paintMask(mesh, mask, paintTarget('paint', { preset: step.args.to, recipe: step.args.recipe }));
        return paintRecord(mesh.endPaintRecord());
      }
      case 'sculpt.region': {
        const mesh = this.requireMesh('sculpt');
        const mask = this.regionMask(step.args.region);
        if (!isRegionTool(step.args.tool)) throw new StepError(`sculpt.region: unknown tool "${String(step.args.tool)}".`);
        mesh.beginRecord();
        sculptRegion(mesh, mask, step.args.tool, Number(step.args.strength));
        const delta = mesh.endRecord();
        return { kind: 'delta', delta, bytes: delta.indices.byteLength + delta.old.byteLength };
      }
      case 'region.part':
      case 'region.box':
      case 'region.sphere':
      case 'region.bones': {
        const mesh = this.requireMesh('region');
        const a = step.args;
        let mask: Mask;
        if (step.cmd === 'region.part') {
          const at = a.at as Vec3;
          const seeds = [mesh.nearestVertex(at)];
          if (a.symmetry === true && at[0] !== 0) seeds.push(mesh.nearestVertex([-at[0], at[1], at[2]]));
          mask = partMask(mesh, seeds, typeof a.tolerance === 'number' ? a.tolerance : undefined);
        } else if (step.cmd === 'region.box') {
          mask = boxMask(mesh, a.min as Vec3, a.max as Vec3);
        } else if (step.cmd === 'region.sphere') {
          mask = sphereMask(mesh, a.at as Vec3, Number(a.radius), a.symmetry === true);
        } else {
          const rig = this.state.rig;
          if (!rig?.weights) throw new StepError('region: bone regions need bones and auto-skin first.');
          const bones = (a.bones as string[]).map((n) => this.requireBone(rig, n));
          mask = boneMask(mesh, rig, bones);
        }
        if (a.add === true) {
          const old = this.state.regions.get(regionKey(String(a.name)));
          if (old) mask = mask.map((m, v) => m | old[v]);
        }
        return this.setRegion(String(a.name), mask);
      }
      case 'region.delete': {
        if (!this.state.regions.has(regionKey(String(step.args.name)))) throw new StepError(`region: there is no region called "${String(step.args.name)}".`);
        return this.setRegion(String(step.args.name), null);
      }
      case 'bones.template': {
        const mesh = this.requireMesh('bones');
        const t = step.args.template;
        if (t !== 'none' && !isTemplateName(t)) throw new StepError(`bones: unknown template "${String(t)}".`);
        if (t === 'none') return this.setRig(null);
        let rig = makeRig(t, mesh.bounds());
        // Eyes already in: a human skeleton gets eye bones for them.
        const eyes = eyesOf(mesh, this.state.regions, null);
        if (eyes.length) rig = withEyeBones(rig, eyes);
        return this.setRig(rig);
      }
      case 'bones.move': {
        const rig = this.requireRig('move');
        const b = this.requireBone(rig, step.args.bone);
        return this.setRig(moveJoint(rig, b, step.args.to as Vec3, step.args.mirror === true));
      }
      case 'bones.fit':
        return this.setRig(fitJoints(this.requireMesh('fit'), this.requireRig('fit')));
      case 'bones.autoskin': {
        const rig = this.requireRig('auto-skin');
        return this.setRig({ ...rig, weights: skinWithEyes(this.requireMesh('auto-skin'), rig, this.state.regions), stale: false });
      }
      case 'bones.paint': {
        const stroke = this.beginWeightStroke(weightStrokeOptions(step.args));
        for (const point of step.args.path as PathPoint[]) stroke.addPoint(point);
        return weightRecord(stroke.end());
      }
      case 'part.fuse':
        return this.fuseParts();
      case 'eyes.add':
        return this.addEyes(step.args);
      case 'part.add':
        return this.addPart(step.args);
      case 'expression.new': {
        const mesh = this.requireMesh('expression');
        const name = String(step.args.name ?? '').trim();
        if (!isExpressionName(name)) throw new StepError('expression: a name is letters, numbers, spaces, - or _ (up to 32).');
        if (this.state.expressions.some((e) => e.name.toLowerCase() === name.toLowerCase())) throw new StepError(`expression: there is already one called "${name}".`);
        const start = step.args.start ?? 'blank';
        if (!isExpressionStart(start)) throw new StepError(`expression: unknown starting point "${String(start)}".`);
        let delta: Float32Array;
        const regions = this.state.regions;
        const head = regions.get(PART_REGIONS.head) ?? null;
        if (EXPRESSION_STARTS[start].eyes) {
          const eyes = eyesOf(mesh, regions, headFrame(mesh, this.state.rig, head));
          if (!eyes.length) throw new StepError(`expression: "${EXPRESSION_STARTS[start].label}" needs eyes that move. Put them in first: Body parts → Eyes (eyes.add()).`);
          delta = eyeDelta(mesh, regions, eyes, start as EyeStart);
        } else {
          delta = starterDelta(mesh, this.state.rig, start, head, eyeMask(regions));
        }
        return this.setExpressions([...this.state.expressions, { name, delta }]);
      }
      case 'expression.rename': {
        const i = this.expressionIndex(step.args.name, 'expression.rename');
        const to = String(step.args.to ?? '').trim();
        if (!isExpressionName(to)) throw new StepError('expression.rename: a name is letters, numbers, spaces, - or _ (up to 32).');
        if (this.state.expressions.some((e, j) => j !== i && e.name.toLowerCase() === to.toLowerCase())) throw new StepError(`expression.rename: there is already one called "${to}".`);
        const list = [...this.state.expressions];
        list[i] = { name: to, delta: list[i].delta };
        return this.setExpressions(list);
      }
      case 'expression.delete': {
        const i = this.expressionIndex(step.args.name, 'expression.delete');
        return this.setExpressions(this.state.expressions.filter((_, j) => j !== i));
      }
      case 'expression.edit': {
        // Show the expression on the mesh, so the ordinary tools sculpt it. Reset area goes back to the neutral face.
        const mesh = this.requireMesh('expression');
        const i = this.expressionIndex(step.args.name, 'expression.edit');
        const before = this.state;
        const raw = mesh.copyRaw();
        const neutral = raw.positions.slice();
        const base = raw.base!;
        const d = before.expressions[i].delta;
        for (let k = 0; k < raw.positions.length; k++) raw.positions[k] += d[k];
        raw.base = neutral.slice();
        this.state = { ...before, mesh: new SculptMesh(raw), editing: { name: before.expressions[i].name, neutral, base } };
        return { kind: 'model', model: before, bytes: (before.mesh?.byteSize ?? 0) * 2 };
      }
      case 'expression.done': {
        const editing = this.state.editing;
        if (!editing) throw new StepError('expression.done: no expression is being sculpted.');
        const mesh = this.requireMesh('expression');
        const before = this.state;
        const raw = mesh.copyRaw();
        const delta = new Float32Array(raw.positions.length);
        for (let k = 0; k < delta.length; k++) delta[k] = raw.positions[k] - editing.neutral[k];
        raw.positions = editing.neutral.slice();
        raw.base = editing.base.slice();
        const i = this.expressionIndex(editing.name, 'expression.done');
        const expressions = [...before.expressions];
        expressions[i] = { name: editing.name, delta };
        this.state = { ...before, mesh: new SculptMesh(raw), expressions, editing: null };
        return { kind: 'model', model: before, bytes: (before.mesh?.byteSize ?? 0) * 2 };
      }
      default:
        throw new StepError(`This project uses a step Clay does not know yet: "${step.cmd}".`);
    }
  }

  /** Start a live stroke (from a finger). The caller ends it and records the step. */
  beginStroke(options: StrokeOptions): Stroke {
    return new Stroke(this.requireMesh('sculpt'), options);
  }

  /** Start a live paint stroke (from a finger). */
  beginPaintStroke(options: PaintStrokeOptions): PaintStroke {
    return new PaintStroke(this.requireMesh('paint'), options);
  }

  /** Start a live fix-up stroke on the skin weights. */
  beginWeightStroke(options: WeightStrokeOptions): WeightStroke {
    return new WeightStroke(this.requireMesh('bones'), this.requireRig('fix-up'), options);
  }

  revert(record: UndoRecord): void {
    if (record.kind === 'weights') {
      revertWeights(this.requireRig('undo'), record.delta);
    } else if (record.kind === 'delta') {
      const mesh = this.requireMesh('undo');
      mesh.revert(record.delta);
    } else if (record.kind === 'paint') {
      this.requireMesh('undo').revertPaint(record.delta);
    } else {
      if (this.state.mesh && this.state.mesh !== record.model.mesh) this.state.mesh.dispose();
      this.state = record.model;
      this.state.mesh?.markAllDirty();
    }
  }

  /** Throw everything away and replay the steps from empty; returns each step's undo record. */
  rebuild(steps: readonly Step[]): UndoRecord[] {
    this.state.mesh?.dispose();
    this.state = { ...EMPTY };
    return steps.map((step) => this.apply(step));
  }

  /** How much each point may move for an area (null: no area, everything may move). */
  areaWeights(area: unknown): Float32Array | null {
    if (area === undefined || area === null) return null;
    if (!isArea(area)) throw new StepError('area: must be {at: [x, y, z], radius} or {region: "head"}.');
    const mesh = this.requireMesh('area');
    const a = area as Area;
    if ('region' in a) return regionWeights(mesh, this.regionMask(a.region));
    return spotWeights(mesh, a.at, a.radius, a.symmetry === true);
  }

  /** Skin weights and regions for a finer mesh whose new points sit halfway between two old ones. */
  private carryToFiner(oldV: number, parents: Uint32Array): { rig: Rig | null; regions: Map<string, Mask>; expressions: Expression[] } {
    const rig = this.state.rig;
    const regions = new Map<string, Mask>();
    for (const [k, m] of this.state.regions) regions.set(k, subdivideMask(m, oldV, parents));
    const weights = rig?.weights ? subdivideWeights(rig.weights, rig.names.length, oldV, parents) : null;
    const expressions = this.state.expressions.map((e) => ({ name: e.name, delta: subdivideDelta(e.delta, oldV, parents) }));
    return { rig: rig ? { ...rig, weights } : null, regions, expressions };
  }

  /** Melt the joins between parts (the eyeballs stay loose). */
  private fuseParts(): UndoRecord {
    const mesh = this.requireMesh('part.fuse');
    const before = this.state;
    const box = mesh.bounds();
    const k = (box.max.y - box.min.y) / 1.75;
    let old = mesh.copyRaw();
    const V0 = mesh.vertexCount;
    let regionsIn = before.regions;
    let expressionsIn = before.expressions;
    // The eyeballs are set aside, then put back as they were.
    const eyes = eyeMask(before.regions);
    let ball: { raw: RawMesh; map: Int32Array; count: number } | null = null;
    if (eyes) {
      const rest = cutAway(old, (_, v) => eyes[v] === 1, 0.5);
      const only = cutAway(old, (_, v) => eyes[v] === 0, 0.5);
      ball = { raw: only.raw, map: only.map, count: only.raw.positions.length / 3 };
      const n = rest.raw.positions.length / 3;
      regionsIn = new Map([...before.regions].map(([key, m]) => [key, carryThroughCut(m, 1, rest.map, n)]));
      expressionsIn = before.expressions.map((e) => ({ name: e.name, delta: carryThroughCut(e.delta, 3, rest.map, n) }));
      old = rest.raw;
    }
    let fused;
    try {
      fused = fuseMesh(old, { cell: 0.004 * k, width: 0.024 * k });
    } catch (err) {
      if (err instanceof FuseError) throw new StepError(err.message);
      throw err;
    }
    let raw = fused.raw;
    const regions = new Map<string, Uint8Array>();
    for (const [name, m] of regionsIn) regions.set(name, carryThroughFuse(m, 1, old.index, fused.map));
    let expressions = expressionsIn.map((e) => ({ name: e.name, delta: carryThroughFuse(e.delta, 3, old.index, fused.map) }));
    if (ball) {
      const kept = raw.positions.length / 3;
      raw = appendPart(raw, ball.raw);
      const total = kept + ball.count;
      const grow = <T extends Float32Array | Uint8Array>(arr: T, stride: number, from: T): T => {
        const out = new (arr.constructor as { new(n: number): T })(total * stride);
        out.set(arr);
        for (let v = 0; v < V0; v++) {
          const m = ball!.map[v];
          if (m >= 0) for (let j = 0; j < stride; j++) out[(kept + m) * stride + j] = from[v * stride + j];
        }
        return out;
      };
      for (const [name, m] of regions) regions.set(name, grow(m, 1, before.regions.get(name)!));
      expressions = expressions.map((e, i) => ({ name: e.name, delta: grow(e.delta, 3, before.expressions[i].delta) }));
    }
    const next = new SculptMesh(raw);
    let rig = before.rig;
    if (rig?.weights) rig = { ...rig, weights: skinWithEyes(next, rig, regions) };
    this.state = { ...before, mesh: next, rig, regions, expressions };
    return { kind: 'model', model: before, bytes: (before.mesh?.byteSize ?? 0) + next.byteSize };
  }

  /**
   * Eyes that move: lids shaped round each eye and a loose, painted ball in
   * each socket. With eyes already in, only the iris colour changes.
   */
  private addEyes(args: Record<string, unknown>): UndoRecord {
    const mesh = this.requireMesh('eyes');
    const before = this.state;
    if (before.editing) throw new StepError(`You are sculpting the expression "${before.editing.name}". Tap Done (expression.done()) first.`);
    const iris = irisHex(args.iris ?? 'brown');
    if (!iris) throw new StepError('eyes: "iris" is brown, blue, green, grey, hazel or a colour like "#4a7a9a".');
    const head = before.regions.get(PART_REGIONS.head) ?? null;
    const have = eyesOf(mesh, before.regions, headFrame(mesh, before.rig, head));
    if (have.length) {
      const raw = mesh.copyRaw();
      for (const eye of have) raw.colors = repaintEye(raw.positions, raw.colors!, before.regions.get(EYE_REGIONS[eye.side])!, eye, iris);
      const next = new SculptMesh(raw);
      this.state = { ...before, mesh: next };
      return { kind: 'model', model: before, bytes: (before.mesh?.byteSize ?? 0) + next.byteSize };
    }
    let found;
    try {
      found = findEyes(mesh, before.rig, head);
    } catch (err) {
      if (err instanceof EyeError) throw new StepError(err.message);
      throw err;
    }
    const eyes = found.eyes;
    let rig = before.rig;
    let regions = new Map(before.regions);
    let expressions = before.expressions;
    let cur = mesh;
    // Finer clay round the eyes, finer still along the lids' edges.
    for (const fine of [false, false, false, true, true]) {
      const marked = coarseEyeTriangles(cur, eyes, regions.get(PART_REGIONS.head) ?? null, fine);
      if (!marked) continue;
      const raw = cur.refine(marked);
      const oldV = cur.vertexCount, parents = raw.parents!;
      if (rig?.weights) rig = { ...rig, weights: subdivideWeights(rig.weights, rig.names.length, oldV, parents) };
      regions = new Map([...regions].map(([key, m]) => [key, subdivideMask(m, oldV, parents)]));
      expressions = expressions.map((e) => ({ name: e.name, delta: subdivideDelta(e.delta, oldV, parents) }));
      if (cur !== mesh) cur.dispose();
      cur = new SculptMesh(raw);
    }
    let raw = cur.copyRaw();
    const shaped = shapeLids(cur, eyes, regions.get(PART_REGIONS.head) ?? null);
    raw.positions = shaped;
    raw.base = shaped.slice();
    if (cur !== mesh) cur.dispose();
    for (const eye of eyes) {
      const kept = raw.positions.length / 3;
      raw = appendPart(raw, eyeball(eye, iris));
      const total = raw.positions.length / 3;
      const grow = <T extends Float32Array | Uint8Array>(arr: T, stride: number): T => {
        const out = new (arr.constructor as { new(n: number): T })(total * stride);
        out.set(arr);
        return out;
      };
      regions = new Map([...regions].map(([key, m]) => [key, grow(m, 1)]));
      regions.set(EYE_REGIONS[eye.side], new Uint8Array(total).fill(1, kept));
      expressions = expressions.map((e) => ({ name: e.name, delta: grow(e.delta, 3) }));
      if (rig?.weights) rig = { ...rig, weights: grow(rig.weights, rig.names.length) };
    }
    const next = new SculptMesh(raw);
    if (rig) {
      // Painted weights stay; only the balls are pinned to their eye bones.
      rig = withEyeBones(rig, eyes);
      if (rig.weights) rig = { ...rig, weights: pinEyes(rig, rig.weights.slice(), regions) };
    }
    this.state = { ...before, mesh: next, rig, regions, expressions };
    return { kind: 'model', model: before, bytes: (before.mesh?.byteSize ?? 0) + next.byteSize };
  }

  /** A part of the figure, saved so it can go on other figures. */
  savePart(kind: LibraryKind, side: 'left' | 'right', name: string): SavedPart {
    const s = this.state;
    if (!s.mesh) throw new StepError('part.save: there is no model yet. Start from a shape first.');
    if (s.editing) throw new StepError(`You are sculpting the expression "${s.editing.name}". Tap Done (expression.done()) first.`);
    if (kind === 'nose' || kind === 'ear') {
      try {
        const shape = readFeature(s.mesh, s.rig, s.regions.get(PART_REGIONS.head) ?? null, kind, side);
        return {
          format: PART_FORMAT, version: 1, name, kind, points: shape.nu * shape.nv, triangles: 0,
          expressions: [], openings: [], data: packFeature(shape),
        };
      } catch (err) {
        if (err instanceof FeatureError) throw new StepError(err.message);
        throw err;
      }
    }
    const anchors = s.rig?.template === 'human' ? new Map<string, [Vec3, Vec3]>() : s.anchors;
    try {
      return savePart({ mesh: s.mesh, rig: s.rig, anchors, regions: s.regions, expressions: s.expressions }, kind, side, name);
    } catch (err) {
      if (err instanceof PartError) throw new StepError(err.message);
      throw err;
    }
  }

  private addPart(args: Record<string, unknown>): UndoRecord {
    const mesh = this.requireMesh('part');
    const before = this.state;
    const saved = args.saved;
    if (saved !== undefined && !isSavedPart(saved)) throw new StepError('part: "saved" is not a saved part.');
    if (saved?.kind === 'nose' || saved?.kind === 'ear') return this.addFeature(saved, saved.kind, args);
    const kind = saved ? saved.kind : args.part;
    if (!isPartKind(kind)) throw new StepError('part: "part" must be head, torso, arm, hand, leg or foot.');
    if (saved && args.part !== undefined && args.part !== kind) throw new StepError(`part: "${saved.name}" is a ${kind}, not a ${String(args.part)}.`);
    if (saved && args.style !== undefined) throw new StepError('part: a saved part has no "style".');
    const k = (mesh.bounds().max.y - mesh.bounds().min.y) / 1.75;
    // Without human bones, a part goes where the last one there went (the shape alone can mislead).
    const anchors = before.rig?.template === 'human' ? new Map<string, [Vec3, Vec3]>() : before.anchors;
    const placed = new Map(before.anchors);
    type Build = (raw: RawMesh, slot: AnySlot, share: number) => PlacedPart;
    let build: Build;
    let found: PartJob[];
    try {
      if ((kind === 'head' || kind === 'torso') && args.side !== undefined) throw new StepError(`part: a ${kind} has no "side".`);
      const side = args.side ?? 'both';
      if (!isHandSide(side)) throw new StepError('part: "side" is left, right or both.');
      const plain = (mesh: RawMesh): PlacedPart => ({ mesh, expressions: [] });
      if (saved) {
        build = (raw, at, share) => placePart(raw, at, saved as SavedPart & { kind: PartKind }, k, share);
      } else if (kind === 'head') {
        const style = args.style ?? 'realistic';
        if (!isHeadStyle(style)) throw new StepError('part: a head\'s "style" is realistic or cartoon.');
        build = (raw, at) => plain(buildHead(raw, at as HeadSlot, style, before.regions.get(PART_REGIONS.torso)));
      } else if (kind === 'torso') {
        const style = args.style ?? 'masculine';
        if (!isTorsoStyle(style)) throw new StepError('part: a torso\'s "style" is masculine or feminine.');
        build = (raw, at) => plain(buildTorso(raw, at as TorsoSlot, style));
      } else if (kind === 'arm' || kind === 'leg') {
        const style = args.style ?? 'lean';
        if (!isLimbStyle(style)) throw new StepError(`part: ${kind === 'arm' ? 'an arm' : 'a leg'}'s "style" is lean or strong.`);
        build = (raw, at) => plain(buildLimb(raw, at as LimbSlot, style));
      } else if (kind === 'foot') {
        const style = args.style ?? 'bare';
        if (!isFootStyle(style)) throw new StepError('part: a foot\'s "style" is bare or boot.');
        build = (raw, at) => plain(buildFoot(raw, at as HandSlot, style));
      } else {
        const style = args.style ?? 'relaxed';
        if (!isHandStyle(style)) throw new StepError('part: a hand\'s "style" is relaxed or open.');
        build = (raw, at) => plain(buildHand(raw, at as HandSlot, style));
      }
      found = findPartSlots(mesh, before.rig, anchors, kind, side, before.regions.get(PART_REGIONS.head) ?? null);
    } catch (err) {
      if (err instanceof PartError) throw new StepError(err.message);
      throw err;
    }
    const jobs = found.map((job) => ({ ...job, build }));

    let raw = mesh.copyRaw();
    const regions = new Map(before.regions);
    // Expressions belong to the old face: a new head starts without them.
    let expressions = kind === 'head' ? [] : before.expressions;
    for (const job of jobs) {
      // An earlier part of the same kind goes whole, wherever it reaches.
      let old = regions.get(job.region);
      // A new head goes in without the old one's eyes.
      if (kind === 'head') {
        const eyes = eyeMask(regions);
        if (eyes) old = old ? old.map((x, v) => x | eyes[v]) : eyes;
      }
      const gone = old;
      const inSlot = gone ? (q: Float32Array, v: number) => gone[v] === 1 || job.slot.inSlot(q, v) : job.slot.inSlot;
      const slot = { ...job.slot, inSlot };
      let part: PlacedPart;
      try {
        part = job.build(raw, slot, job.share);
      } catch (err) {
        if (err instanceof PartError) throw new StepError(err.message);
        throw err;
      }
      const cut = cutAway(raw, inSlot, job.share);
      const kept = cut.raw.positions.length / 3;
      raw = appendPart(cut.raw, part.mesh);
      const total = raw.positions.length / 3;
      for (const [k, m] of regions) regions.set(k, carryThroughCut(m, 1, cut.map, total));
      expressions = expressions.map((e) => ({ name: e.name, delta: carryThroughCut(e.delta, 3, cut.map, total) }));
      // A saved head brings its expressions along.
      for (const e of part.expressions) {
        let i = expressions.findIndex((x) => x.name === e.name);
        if (i < 0) {
          expressions = [...expressions, { name: e.name, delta: new Float32Array(total * 3) }];
          i = expressions.length - 1;
        }
        expressions[i].delta.set(e.delta, kept * 3);
      }
      const mask = new Uint8Array(total);
      mask.fill(1, kept);
      regions.set(job.region, mask);
      for (const [key, anchor] of slotAnchors(job.slot)) placed.set(key, anchor);
    }
    for (const key of Object.values(EYE_REGIONS)) if (regions.has(key) && !regions.get(key)!.some((x) => x)) regions.delete(key);
    const next = new SculptMesh(raw);
    let rig = before.rig;
    if (rig?.weights) rig = { ...rig, weights: skinWithEyes(next, rig, regions) };
    this.state = { ...before, mesh: next, rig, regions, expressions, anchors: placed };
    return { kind: 'model', model: before, bytes: (before.mesh?.byteSize ?? 0) + next.byteSize };
  }

  /**
   * A saved nose (or ear) onto this head: more clay where the head is too
   * coarse for it, the old one taken out, then the head there takes the saved
   * shape. An ear is worked on with the head turned so its side faces the
   * front, then turned back.
   */
  private addFeature(saved: SavedPart, kind: FeatureKind, args: Record<string, unknown>): UndoRecord {
    if (args.part !== undefined && args.part !== kind) throw new StepError(`part: "${saved.name}" is ${kind === 'ear' ? 'an ear' : 'a nose'}, not a ${String(args.part)}.`);
    if (args.style !== undefined) throw new StepError('part: a saved part has no "style".');
    if (kind === 'nose' && args.side !== undefined) throw new StepError('part: a nose has no "side".');
    const side = args.side ?? 'both';
    if (side !== 'left' && side !== 'right' && side !== 'both') throw new StepError('part: "side" is left, right or both.');
    const sides: FeatureSide[] = kind === 'nose' ? ['left'] : side === 'both' ? ['left', 'right'] : [side];
    const mesh = this.requireMesh('part');
    const before = this.state;
    if (before.editing) throw new StepError(`You are sculpting the expression "${before.editing.name}". Tap Done (expression.done()) first.`);
    let rig = before.rig;
    let regions = new Map(before.regions);
    let expressions = before.expressions;
    let cur = mesh;
    const swap = (next: SculptMesh) => {
      if (cur !== mesh) cur.dispose();
      cur = next;
    };
    try {
      const shape = unpackFeature(saved.data, kind);
      for (const at of sides) {
        const view = featureView(cur, rig, regions.get(PART_REGIONS.head) ?? null, kind, at);
        if (view.turn) swap(new SculptMesh(turnRaw(cur.copyRaw(), view)));
        const pl = planFeature(cur, view, shape);
        const finer = (passes: number) => {
          for (let pass = 0; pass < passes; pass++) {
            const marked = coarseFeatureTriangles(cur, pl);
            if (!marked) break;
            const raw = cur.refine(marked);
            const oldV = cur.vertexCount, parents = raw.parents!;
            if (rig?.weights) rig = { ...rig, weights: subdivideWeights(rig.weights, rig.names.length, oldV, parents) };
            regions = new Map([...regions].map(([key, m]) => [key, subdivideMask(m, oldV, parents)]));
            expressions = expressions.map((e) => ({ name: e.name, delta: subdivideDelta(e.delta, oldV, parents) }));
            swap(new SculptMesh(raw));
          }
        };
        finer(3);
        // The old one goes, with anything hidden in it, and the hole is closed and split up small.
        const cleared = clearFeature(cur, pl);
        if (cleared) {
          const { map, count, parents } = cleared;
          if (rig?.weights) {
            const B = rig.names.length;
            rig = { ...rig, weights: subdivideWeights(carryThroughCut(rig.weights, B, map, count), B, count, parents) };
          }
          regions = new Map([...regions].map(([key, m]) => [key, subdivideMask(carryThroughCut(m, 1, map, count), count, parents)]));
          expressions = expressions.map((e) => ({ name: e.name, delta: subdivideDelta(carryThroughCut(e.delta, 3, map, count), count, parents) }));
          swap(new SculptMesh(cleared.raw));
          finer(3);
        }
        // Where two sheets of the surface touch, each gets points of its own (laid out flat, it would fold).
        const unpinched = unpinchFeature(cur, pl);
        if (unpinched) {
          const oldV = cur.vertexCount, parents = unpinched.parents!;
          if (rig?.weights) rig = { ...rig, weights: subdivideWeights(rig.weights, rig.names.length, oldV, parents) };
          regions = new Map([...regions].map(([key, m]) => [key, subdivideMask(m, oldV, parents)]));
          expressions = expressions.map((e) => ({ name: e.name, delta: subdivideDelta(e.delta, oldV, parents) }));
          swap(new SculptMesh(unpinched));
        }
        const { raw, mask } = placeFeature(cur, pl);
        regions.set(featureRegion(kind, at), mask);
        swap(new SculptMesh(turnRaw(raw, view, true)));
      }
      const next = cur;
      cur = mesh;
      this.state = { ...before, mesh: next, rig, regions, expressions };
    } catch (err) {
      if (cur !== mesh) cur.dispose();
      if (err instanceof FeatureError) throw new StepError(err.message);
      throw err;
    }
    return { kind: 'model', model: before, bytes: (before.mesh?.byteSize ?? 0) + this.state.mesh!.byteSize };
  }

  private expressionIndex(name: unknown, cmd: string): number {
    const i = this.state.expressions.findIndex((e) => e.name.toLowerCase() === String(name).trim().toLowerCase());
    if (i < 0) {
      const names = this.state.expressions.map((e) => e.name);
      throw new StepError(`${cmd}: there is no expression called "${String(name)}".${names.length ? ` Expressions: ${names.join(', ')}.` : ''}`);
    }
    return i;
  }

  private setExpressions(expressions: Expression[]): UndoRecord {
    const before = this.state;
    this.state = { ...before, expressions };
    return { kind: 'model', model: before, bytes: (this.state.mesh?.vertexCount ?? 0) * 12 + 256 };
  }

  /** The points of a named region: one you made, a body part from the bones ("left hand"), or "all". */
  regionMask(name: unknown): Mask {
    const mesh = this.requireMesh('region');
    const key = regionKey(String(name));
    if (key === 'all') return new Uint8Array(mesh.vertexCount).fill(1);
    const own = this.state.regions.get(key);
    if (own) return own;
    const rig = this.state.rig;
    if (rig?.weights) {
      const bones = bonesForRegion(rig, key);
      if (bones.length) return boneMask(mesh, rig, bones);
    }
    const names = [...this.state.regions.keys()];
    throw new StepError(
      `There is no region called "${String(name)}". ${names.length ? `Regions: ${names.join(', ')}.` : 'Make one first, e.g. region.part("lid", at=[0, 0.5, 0]).'}`,
    );
  }

  private setRegion(name: string, mask: Mask | null): UndoRecord {
    const before = this.state;
    const regions = new Map(before.regions);
    if (mask) regions.set(regionKey(name), mask);
    else regions.delete(regionKey(name));
    this.state = { ...before, regions };
    return { kind: 'model', model: before, bytes: (mask?.byteLength ?? 0) + 256 };
  }

  /** Swap in a new skeleton; undo brings the old one back (the mesh is shared, not copied). */
  private setRig(rig: Rig | null): UndoRecord {
    const before = this.state;
    this.state = { ...before, rig };
    return { kind: 'model', model: before, bytes: (before.rig?.weights?.byteLength ?? 0) + 1024 };
  }

  private requireRig(what: string): Rig {
    this.requireMesh(what);
    if (!this.state.rig) throw new StepError(`${what}: the model has no bones yet. Pick a template first, e.g. bones.template("human").`);
    return this.state.rig;
  }

  private requireBone(rig: Rig, name: unknown): number {
    const b = typeof name === 'string' ? boneIndex(rig, name) : -1;
    if (b < 0) throw new StepError(`bones: there is no bone called "${String(name)}". Bones: ${rig.names.join(', ')}.`);
    return b;
  }

  private requireMesh(what: string): SculptMesh {
    if (!this.state.mesh) throw new StepError(`${what}: there is no model yet. Start from a shape first.`);
    return this.state.mesh;
  }
}

/** Check and normalise sculpt arguments (shared by the command and replay). */
export function strokeOptions(args: Record<string, unknown>): StrokeOptions {
  if (!isTool(args.tool)) throw new StepError('sculpt: "tool" must be add, carve, smooth, grab, flatten, pinch or reset.');
  return {
    tool: args.tool,
    radius: args.radius as number,
    strength: args.strength as number,
    symmetry: args.symmetry === true,
    snap: args.snap === true,
  };
}

function weightRecord(delta: WeightDelta): UndoRecord {
  return { kind: 'weights', delta, bytes: delta.indices.byteLength + delta.old.byteLength };
}

export function weightStrokeOptions(args: Record<string, unknown>): WeightStrokeOptions {
  return {
    bone: String(args.bone),
    add: args.mode !== 'remove',
    radius: args.radius as number,
    strength: args.strength as number,
    symmetry: args.symmetry === true,
    snap: args.snap === true,
  };
}

function paintRecord(delta: PaintDelta): UndoRecord {
  return { kind: 'paint', delta, bytes: delta.indices.byteLength + delta.old.byteLength };
}

/** What a paint step paints with: { color: "#rrggbb" } or { preset, recipe } (recipe as it was when painted). */
export function paintTarget(cmd: string, args: Record<string, unknown>): PaintTarget {
  if (isHexColor(args.color)) return { color: args.color.toLowerCase() };
  if (isPresetName(args.preset)) return { preset: args.preset, recipe: cleanRecipe(args.recipe, PRESETS[args.preset]) };
  throw new StepError(`${cmd}: needs a colour like "#7a4a2a" or a preset name.`);
}

export function paintStrokeOptions(tool: PaintTool, args: Record<string, unknown>): PaintStrokeOptions {
  return {
    tool,
    radius: args.radius as number,
    strength: args.strength as number,
    hardness: typeof args.hardness === 'number' ? args.hardness : 0,
    symmetry: args.symmetry === true,
    snap: args.snap === true,
    target: tool === 'brush' ? paintTarget('paint', args) : null,
  };
}
