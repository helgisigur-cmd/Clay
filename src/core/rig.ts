import * as THREE from 'three';
import { quantize, type PathPoint } from './mesh/brushes';
import { paintFalloff } from './mesh/paint';
import type { SculptMesh } from './mesh/SculptMesh';
import type { Vec3 } from './types';

/**
 * Bones: a skeleton made from a template and fitted to the model, plus skin
 * weights (how much each bone moves each point of the mesh).
 *
 * Bone names follow Godot's humanoid profile (Hips, Spine, LeftUpperArm...),
 * so Godot can retarget Mixamo or library animations onto a Clay character.
 * In the rest pose every bone has no rotation; it sits at its joint.
 */

export type TemplateName = 'human' | 'animal' | 'prop';
export const TEMPLATE_NAMES: TemplateName[] = ['human', 'animal', 'prop'];
export const TEMPLATE_LABELS: Record<TemplateName, string> = {
  human: 'Human',
  animal: 'Four-legged animal',
  prop: 'Simple prop (lid or hinge)',
};

export function isTemplateName(v: unknown): v is TemplateName {
  return typeof v === 'string' && (TEMPLATE_NAMES as string[]).includes(v);
}

/** Positions as fractions of the model's box: x of half-width (-1..1), y of height (0..1), z of half-depth (-1..1). */
type Frac = [number, number, number];
interface TemplateBone {
  name: string;
  parent: string | null;
  at: Frac;
  /** Where the bone ends, if not at its first child. */
  tail?: Frac;
}

/** Left and right bones are listed for the left (+X) side; the right side is made by mirroring. */
const HUMAN: TemplateBone[] = [
  { name: 'Root', parent: null, at: [0, 0, 0], tail: [0, 0.1, 0] },
  { name: 'Hips', parent: 'Root', at: [0, 0.53, -0.2] },
  { name: 'Spine', parent: 'Hips', at: [0, 0.585, -0.2] },
  { name: 'Chest', parent: 'Spine', at: [0, 0.655, -0.2] },
  { name: 'UpperChest', parent: 'Chest', at: [0, 0.725, -0.2] },
  { name: 'Neck', parent: 'UpperChest', at: [0, 0.8, -0.2] },
  { name: 'Head', parent: 'Neck', at: [0, 0.86, -0.15], tail: [0, 1, -0.15] },
  { name: 'LeftShoulder', parent: 'UpperChest', at: [0.07, 0.775, -0.2] },
  { name: 'LeftUpperArm', parent: 'LeftShoulder', at: [0.18, 0.8, -0.2] },
  { name: 'LeftLowerArm', parent: 'LeftUpperArm', at: [0.55, 0.8, -0.25] },
  { name: 'LeftHand', parent: 'LeftLowerArm', at: [0.85, 0.8, -0.2], tail: [1, 0.8, -0.15] },
  { name: 'LeftUpperLeg', parent: 'Hips', at: [0.118, 0.515, -0.2] },
  { name: 'LeftLowerLeg', parent: 'LeftUpperLeg', at: [0.118, 0.286, -0.15] },
  { name: 'LeftFoot', parent: 'LeftLowerLeg', at: [0.118, 0.05, -0.45] },
  { name: 'LeftToes', parent: 'LeftFoot', at: [0.118, 0.03, 0.4], tail: [0.118, 0.025, 0.95] },
];

const ANIMAL: TemplateBone[] = [
  { name: 'Root', parent: null, at: [0, 0, 0], tail: [0, 0.1, 0] },
  { name: 'Hips', parent: 'Root', at: [0, 0.62, -0.55] },
  { name: 'Spine', parent: 'Hips', at: [0, 0.64, -0.15] },
  { name: 'Chest', parent: 'Spine', at: [0, 0.66, 0.3] },
  { name: 'Neck', parent: 'Chest', at: [0, 0.72, 0.6] },
  { name: 'Head', parent: 'Neck', at: [0, 0.82, 0.8], tail: [0, 0.85, 1] },
  { name: 'Tail', parent: 'Hips', at: [0, 0.64, -0.78], tail: [0, 0.6, -1] },
  { name: 'LeftFrontUpperLeg', parent: 'Chest', at: [0.5, 0.58, 0.45] },
  { name: 'LeftFrontLowerLeg', parent: 'LeftFrontUpperLeg', at: [0.5, 0.32, 0.45] },
  { name: 'LeftFrontFoot', parent: 'LeftFrontLowerLeg', at: [0.5, 0.06, 0.5], tail: [0.5, 0.01, 0.65] },
  { name: 'LeftBackUpperLeg', parent: 'Hips', at: [0.5, 0.58, -0.6] },
  { name: 'LeftBackLowerLeg', parent: 'LeftBackUpperLeg', at: [0.5, 0.32, -0.62] },
  { name: 'LeftBackFoot', parent: 'LeftBackLowerLeg', at: [0.5, 0.06, -0.6], tail: [0.5, 0.01, -0.45] },
];

const PROP: TemplateBone[] = [
  { name: 'Root', parent: null, at: [0, 0, 0], tail: [0, 0.75, 0] },
  { name: 'Lid', parent: 'Root', at: [0, 0.88, -1], tail: [0, 0.92, 1] },
];

const TEMPLATES: Record<TemplateName, TemplateBone[]> = { human: HUMAN, animal: ANIMAL, prop: PROP };

export interface Rig {
  template: TemplateName;
  names: string[];
  parents: number[];
  /** Joint (start) of each bone, rest pose, in metres: B × 3. */
  joints: Float32Array;
  /** Bones with their own end point keep it at this offset from the joint; others end at their first child (NaN). */
  tailOffsets: Float32Array;
  /** Skin weights, V × B, at most 4 non-zero per vertex; null before auto-skin. */
  weights: Float32Array | null;
  /** Joints moved since the last auto-skin. */
  stale: boolean;
}

export function mirrorName(name: string): string | null {
  if (name.startsWith('Left')) return 'Right' + name.slice(4);
  if (name.startsWith('Right')) return 'Left' + name.slice(5);
  return null;
}

function sideOf(name: string): number {
  return name.startsWith('Left') ? 1 : name.startsWith('Right') ? -1 : 0;
}

/** Build a template's skeleton inside the model's box. */
export function makeRig(template: TemplateName, box: THREE.Box3): Rig {
  const defs: TemplateBone[] = [];
  for (const b of TEMPLATES[template]) {
    defs.push(b);
  }
  // Add the right side by mirroring each left bone (keeping parents on the right).
  for (const b of TEMPLATES[template]) {
    if (!b.name.startsWith('Left')) continue;
    defs.push({
      name: mirrorName(b.name)!,
      parent: b.parent && b.parent.startsWith('Left') ? mirrorName(b.parent) : b.parent,
      at: [-b.at[0], b.at[1], b.at[2]],
      tail: b.tail ? [-b.tail[0], b.tail[1], b.tail[2]] : undefined,
    });
  }
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
  const hw = (box.max.x - box.min.x) / 2, h = box.max.y - box.min.y, hd = (box.max.z - box.min.z) / 2;
  const place = (f: Frac): Vec3 => [cx + f[0] * hw, box.min.y + f[1] * h, cz + f[2] * hd];
  const names = defs.map((d) => d.name);
  const B = defs.length;
  const joints = new Float32Array(B * 3);
  const tailOffsets = new Float32Array(B * 3).fill(NaN);
  defs.forEach((d, b) => {
    const j = place(d.at);
    joints.set(j.map((v) => quantize(v)), b * 3);
    if (d.tail) {
      const t = place(d.tail);
      tailOffsets.set([t[0] - j[0], t[1] - j[1], t[2] - j[2]].map((v) => quantize(v)), b * 3);
    }
  });
  return { template, names, parents: defs.map((d) => (d.parent ? names.indexOf(d.parent) : -1)), joints, tailOffsets, weights: null, stale: false };
}

export function cloneRig(rig: Rig, weights: Float32Array | null = rig.weights): Rig {
  return { ...rig, names: [...rig.names], parents: [...rig.parents], joints: rig.joints.slice(), tailOffsets: rig.tailOffsets.slice(), weights };
}

export function boneIndex(rig: Rig, name: string): number {
  return rig.names.indexOf(name);
}

/** Where bone b ends: its own tail, or its first child's joint. */
export function tailOf(rig: Rig, b: number): Vec3 {
  const j = rig.joints, o = rig.tailOffsets;
  if (!Number.isNaN(o[b * 3])) return [j[b * 3] + o[b * 3], j[b * 3 + 1] + o[b * 3 + 1], j[b * 3 + 2] + o[b * 3 + 2]];
  const child = rig.parents.indexOf(b);
  if (child >= 0) return [j[child * 3], j[child * 3 + 1], j[child * 3 + 2]];
  return [j[b * 3], j[b * 3 + 1] + 0.05, j[b * 3 + 2]];
}

export function jointOf(rig: Rig, b: number): Vec3 {
  return [rig.joints[b * 3], rig.joints[b * 3 + 1], rig.joints[b * 3 + 2]];
}

/** Move a joint (and, with mirror, its left/right twin). Children stay where they are. */
export function moveJoint(rig: Rig, b: number, to: Vec3, mirror: boolean): Rig {
  const next = cloneRig(rig);
  next.stale = rig.weights !== null;
  const q = to.map((v) => quantize(v)) as Vec3;
  if (mirror && sideOf(rig.names[b]) === 0) q[0] = 0;
  next.joints.set(q, b * 3);
  const twin = mirror ? mirrorName(rig.names[b]) : null;
  const t = twin ? rig.names.indexOf(twin) : -1;
  if (t >= 0) next.joints.set([-q[0], q[1], q[2]], t * 3);
  return next;
}

// ---- auto-skin --------------------------------------------------------------

function segmentDistance2(p: ArrayLike<number>, i: number, a: Vec3, b: Vec3): number {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = p[i] - a[0], pay = p[i + 1] - a[1], paz = p[i + 2] - a[2];
  const len2 = bax * bax + bay * bay + baz * baz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / len2)) : 0;
  const dx = pax - bax * t, dy = pay - bay * t, dz = paz - baz * t;
  return dx * dx + dy * dy + dz * dz;
}

/** Keep each vertex's 4 strongest weights and make them add up to 1. */
function keepFour(W: Float32Array, v: number, B: number): void {
  const o = v * B;
  if (B > 4) {
    const order = Array.from({ length: B }, (_, b) => b).sort((x, y) => W[o + y] - W[o + x] || x - y);
    for (let k = 4; k < B; k++) W[o + order[k]] = 0;
  }
  let sum = 0;
  for (let b = 0; b < B; b++) sum += W[o + b];
  if (sum > 0) for (let b = 0; b < B; b++) W[o + b] /= sum;
}

/**
 * Work out which bones move each point: by distance to each bone, never
 * across the middle (the left arm does not pull the right side), then
 * smoothed over the surface so bends fold softly.
 */
export function autoSkin(mesh: SculptMesh, rig: Rig): Float32Array {
  const V = mesh.vertexCount, B = rig.names.length;
  const p = mesh.positions;
  const W = new Float32Array(V * B);
  const box = mesh.bounds();
  const halfWidth = (box.max.x - box.min.x) / 2;
  const tol = Math.max(0.01, halfWidth * 0.03);
  const segs = rig.names.map((_, b) => [jointOf(rig, b), tailOf(rig, b)] as const);
  const sides = rig.names.map(sideOf);
  const scale = box.max.distanceTo(box.min) || 1;
  // A character's Root bone sits on the floor and only carries the whole body around.
  // Eye bones carry only the eyeballs, which are pinned to them afterwards.
  const skip = rig.names.map((n) => (n === 'Root' && rig.template !== 'prop') || n === 'LeftEye' || n === 'RightEye');
  for (let v = 0; v < V; v++) {
    const x = p[v * 3];
    for (let b = 0; b < B; b++) {
      if (skip[b]) continue;
      if ((sides[b] > 0 && x < -tol) || (sides[b] < 0 && x > tol)) continue;
      const d2 = segmentDistance2(p, v * 3, segs[b][0], segs[b][1]) / (scale * scale);
      W[v * B + b] = 1 / (d2 * d2 + 1e-14);
    }
    keepFour(W, v, B);
  }
  // Smooth over the surface, a few centimetres' worth.
  const ns = mesh.neighbourStart, nl = mesh.neighbourList;
  const iterations = Math.max(1, Math.min(8, Math.round((scale * 0.015) / mesh.edgeLength)));
  let cur = W, next = new Float32Array(V * B);
  for (let it = 0; it < iterations; it++) {
    for (let v = 0; v < V; v++) {
      const start = ns[v], end = ns[v + 1], n = Math.max(1, end - start);
      for (let b = 0; b < B; b++) {
        let s = 0;
        for (let k = start; k < end; k++) s += cur[nl[k] * B + b];
        next[v * B + b] = 0.5 * cur[v * B + b] + (0.5 * s) / n;
      }
    }
    [cur, next] = [next, cur];
  }
  for (let v = 0; v < V; v++) keepFour(cur, v, B);
  return cur;
}

/** Weights for vertices added by subdivide: the average of the two they sit between. */
export function subdivideWeights(weights: Float32Array, B: number, oldV: number, parents: Uint32Array): Float32Array {
  const newV = oldV + parents.length / 2;
  const W = new Float32Array(newV * B);
  W.set(weights);
  for (let m = oldV; m < newV; m++) {
    const a = parents[(m - oldV) * 2], c = parents[(m - oldV) * 2 + 1];
    for (let b = 0; b < B; b++) W[m * B + b] = (weights[a * B + b] + weights[c * B + b]) / 2;
    keepFour(W, m, B);
  }
  return W;
}

// ---- fix-up brush --------------------------------------------------------------

export interface WeightDelta {
  indices: Uint32Array;
  /** Old weight rows, B per vertex. */
  old: Float32Array;
}

export interface WeightStrokeOptions {
  bone: string;
  /** true: follow this bone more; false: less. */
  add: boolean;
  radius: number;
  strength: number;
  symmetry: boolean;
  snap: boolean;
}

/** Paint over an area to make it follow a bone more (or less). */
export class WeightStroke {
  readonly options: WeightStrokeOptions;
  readonly path: PathPoint[] = [];
  private touched = new Map<number, Float32Array>();
  private last: number[] | null = null;
  private carry = 0;
  private bones: number[];

  constructor(private mesh: SculptMesh, private rig: Rig, options: WeightStrokeOptions) {
    if (!rig.weights) throw new Error('Auto-skin first, then fix it up with the brush.');
    const b = boneIndex(rig, options.bone);
    if (b < 0) throw new Error(`There is no bone called "${options.bone}".`);
    const twin = mirrorName(options.bone);
    this.bones = [b, twin ? boneIndex(rig, twin) : b];
    this.options = {
      ...options,
      radius: quantize(options.radius),
      strength: quantize(Math.min(1, Math.max(0, options.strength)), 1000),
    };
  }

  addPoint(point: PathPoint): PathPoint {
    const p: PathPoint = point.length === 4
      ? [quantize(point[0]), quantize(point[1]), quantize(point[2]), quantize(point[3], 100)]
      : [quantize(point[0]), quantize(point[1]), quantize(point[2])];
    this.path.push(p);
    const here = [p[0], p[1], p[2], p.length === 4 ? p[3] : 1];
    const spacing = Math.max(this.options.radius * 0.25, 1e-5);
    if (!this.last) {
      this.dab(here);
    } else {
      const from = this.last;
      const len = Math.hypot(here[0] - from[0], here[1] - from[1], here[2] - from[2]);
      let along = spacing - this.carry;
      while (along <= len) {
        const t = along / len;
        this.dab(from.map((f, k) => f + (here[k] - f) * t));
        along += spacing;
      }
      this.carry = len - (along - spacing);
    }
    this.last = here;
    return p;
  }

  end(): WeightDelta {
    const indices = Uint32Array.from([...this.touched.keys()].sort((a, b) => a - b));
    const B = this.rig.names.length;
    const old = new Float32Array(indices.length * B);
    indices.forEach((v, k) => old.set(this.touched.get(v)!, k * B));
    return { indices, old };
  }

  cancel(): void {
    revertWeights(this.rig, this.end());
  }

  private dab(at: number[]): void {
    let c: Vec3 = [at[0], at[1], at[2]];
    if (this.options.snap) c = this.mesh.snapToSurface(c);
    const strength = this.options.strength * at[3];
    const centres: [Vec3, number][] = [[c, this.bones[0]]];
    if (this.options.symmetry && c[0] !== 0) centres.push([[-c[0], c[1], c[2]], this.bones[1]]);
    const W = this.rig.weights!, B = this.rig.names.length, r2 = this.options.radius ** 2;
    for (const [centre, bone] of centres) {
      const found: number[] = [];
      const dist = new Map<number, number>();
      this.mesh.forVerticesInSphere(centre[0], centre[1], centre[2], this.options.radius, (v, d2) => {
        found.push(v);
        dist.set(v, d2);
      });
      found.sort((a, b) => a - b);
      for (const v of found) {
        const f = paintFalloff(dist.get(v)!, r2, 0.3) * strength * 0.5;
        if (f <= 0) continue;
        const o = v * B;
        if (!this.touched.has(v)) this.touched.set(v, W.slice(o, o + B));
        const before = W[o + bone];
        const after = this.options.add ? before + f * (1 - before) : before * (1 - f);
        let others = 0;
        for (let b = 0; b < B; b++) if (b !== bone) others += W[o + b];
        if (others > 0) {
          const k = (1 - after) / others;
          for (let b = 0; b < B; b++) if (b !== bone) W[o + b] *= k;
        } else if (after < 1) {
          // Nothing else moves this point: hand the rest to the bone's parent.
          const parent = this.rig.parents[bone] >= 0 ? this.rig.parents[bone] : bone;
          W[o + parent] += 1 - after;
        }
        W[o + bone] = after;
        keepFour(W, v, B);
      }
    }
  }
}

export function revertWeights(rig: Rig, delta: WeightDelta): void {
  const B = rig.names.length;
  delta.indices.forEach((v, k) => rig.weights!.set(delta.old.subarray(k * B, (k + 1) * B), v * B));
}

// ---- fitting joints to the body -------------------------------------------------

/**
 * Suggest joint positions: slide each joint to the middle of the body part
 * around it (the centre of the ring the mesh makes there, across the bone),
 * keeping left and right mirror images.
 */
export function fitJoints(mesh: SculptMesh, rig: Rig): Rig {
  const next = cloneRig(rig);
  next.stale = rig.weights !== null;
  const p = mesh.positions, ns = mesh.neighbourStart, nl = mesh.neighbourList;
  const box = mesh.bounds();
  const reach = (box.max.y - box.min.y) * 0.1;
  const slab = mesh.edgeLength * 1.2;
  for (let b = 0; b < rig.names.length; b++) {
    if (rig.template === 'prop') break;
    if (rig.names[b] === 'Root') continue;
    const j = jointOf(rig, b);
    let t = tailOf(rig, b);
    if (Math.hypot(t[0] - j[0], t[1] - j[1], t[2] - j[2]) < 1e-6 && rig.parents[b] >= 0) t = j.map((v, k) => 2 * v - jointOf(rig, rig.parents[b])[k]) as Vec3;
    const dir = new THREE.Vector3(t[0] - j[0], t[1] - j[1], t[2] - j[2]).normalize();
    const inSlab = (v: number) => {
      const dx = p[v * 3] - j[0], dy = p[v * 3 + 1] - j[1], dz = p[v * 3 + 2] - j[2];
      const along = dx * dir.x + dy * dir.y + dz * dir.z;
      if (Math.abs(along) > slab) return false;
      return dx * dx + dy * dy + dz * dz - along * along < reach * reach;
    };
    // Start from the slab point nearest the joint and walk the ring it belongs to.
    let seed = -1, best = Infinity;
    mesh.forVerticesInSphere(j[0], j[1], j[2], reach, (v, d2) => {
      if ((d2 < best || (d2 === best && v < seed)) && inSlab(v)) {
        best = d2;
        seed = v;
      }
    });
    if (seed < 0) continue;
    const seen = new Set([seed]);
    const queue = [seed];
    let cx = 0, cy = 0, cz = 0;
    for (let h = 0; h < queue.length; h++) {
      const v = queue[h];
      cx += p[v * 3]; cy += p[v * 3 + 1]; cz += p[v * 3 + 2];
      for (let k = ns[v]; k < ns[v + 1]; k++) {
        const w = nl[k];
        if (!seen.has(w) && inSlab(w)) {
          seen.add(w);
          queue.push(w);
        }
      }
    }
    const n = queue.length;
    // Only move across the bone, not along it.
    const off = new THREE.Vector3(cx / n - j[0], cy / n - j[1], cz / n - j[2]);
    off.addScaledVector(dir, -off.dot(dir));
    next.joints.set([j[0] + off.x, j[1] + off.y, j[2] + off.z].map((v) => quantize(v)), b * 3);
  }
  // Exact mirror images: average each pair, centre bones on x = 0.
  for (let b = 0; b < next.names.length; b++) {
    const side = sideOf(next.names[b]);
    if (side === 0) next.joints[b * 3] = 0;
    else if (side > 0) {
      const r = boneIndex(next, mirrorName(next.names[b])!);
      if (r < 0) continue;
      const J = next.joints;
      const avg = [(J[b * 3] - J[r * 3]) / 2, (J[b * 3 + 1] + J[r * 3 + 1]) / 2, (J[b * 3 + 2] + J[r * 3 + 2]) / 2].map((v) => quantize(v));
      J.set(avg, b * 3);
      J.set([-avg[0], avg[1], avg[2]], r * 3);
    }
  }
  return next;
}

// ---- posing (for the pose test; never saved) --------------------------------------

/** Local rotation of each posed bone; bones not in the map are at rest. */
export type Pose = Map<number, THREE.Quaternion>;

/** World rotation and position of every bone under a pose. */
export function poseWorld(rig: Rig, pose: Pose): { rot: THREE.Quaternion[]; pos: THREE.Vector3[] } {
  const B = rig.names.length;
  const rot: THREE.Quaternion[] = new Array(B);
  const pos: THREE.Vector3[] = new Array(B);
  // Parents always come before children in a template.
  for (let b = 0; b < B; b++) {
    const local = pose.get(b) ?? new THREE.Quaternion();
    const parent = rig.parents[b];
    const j = new THREE.Vector3(...jointOf(rig, b));
    if (parent < 0) {
      rot[b] = local.clone();
      pos[b] = j;
    } else {
      rot[b] = rot[parent].clone().multiply(local);
      const offset = j.sub(new THREE.Vector3(...jointOf(rig, parent))).applyQuaternion(rot[parent]);
      pos[b] = pos[parent].clone().add(offset);
    }
  }
  return { rot, pos };
}

/** Skinning matrices (posed world × inverse rest) for each bone. */
export function skinMatrices(rig: Rig, pose: Pose): THREE.Matrix4[] {
  const { rot, pos } = poseWorld(rig, pose);
  return rig.names.map((_, b) => {
    const world = new THREE.Matrix4().compose(pos[b], rot[b], new THREE.Vector3(1, 1, 1));
    const restInv = new THREE.Matrix4().makeTranslation(-rig.joints[b * 3], -rig.joints[b * 3 + 1], -rig.joints[b * 3 + 2]);
    return world.multiply(restInv);
  });
}

/** Where every vertex goes under a pose (the same maths the game uses). */
export function skinPositions(mesh: SculptMesh, rig: Rig, pose: Pose, positions?: Float32Array): Float32Array {
  const V = mesh.vertexCount, B = rig.names.length, W = rig.weights!;
  const mats = skinMatrices(rig, pose).map((m) => m.elements);
  const out = new Float32Array(V * 3);
  const p = positions ?? mesh.positions;
  for (let v = 0; v < V; v++) {
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    let ox = 0, oy = 0, oz = 0;
    for (let b = 0; b < B; b++) {
      const w = W[v * B + b];
      if (!w) continue;
      const e = mats[b];
      ox += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
      oy += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
      oz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
    }
    out.set([ox, oy, oz], v * 3);
  }
  return out;
}

/**
 * Pose test: move a bone's joint towards `target`. Hands and feet bend the
 * whole arm or leg (two-bone IK: elbows bend back, knees forward); any other
 * joint turns its parent bone to point at the target.
 */
export function reachFor(rig: Rig, pose: Pose, bone: number, target: THREE.Vector3): Pose {
  const next: Pose = new Map(pose);
  const name = rig.names[bone];
  const parent = rig.parents[bone];
  if (parent < 0) return next;
  const grand = rig.parents[parent];
  const twoBone = /(Hand|Foot)$/.test(name) && grand >= 0;
  const world = () => poseWorld(rig, next);
  const setWorldRotation = (b: number, worldRot: THREE.Quaternion, w: ReturnType<typeof world>) => {
    const pr = rig.parents[b] >= 0 ? w.rot[rig.parents[b]] : new THREE.Quaternion();
    next.set(b, pr.clone().invert().multiply(worldRot).normalize());
  };
  const aim = (b: number, from: THREE.Vector3, to: THREE.Vector3, end: THREE.Vector3) => {
    const w = world();
    const delta = new THREE.Quaternion().setFromUnitVectors(end.clone().sub(from).normalize(), to.clone().sub(from).normalize());
    setWorldRotation(b, delta.multiply(w.rot[b]), w);
  };
  if (!twoBone) {
    const w = world();
    aim(parent, w.pos[parent], target, w.pos[bone]);
    return next;
  }
  let w = world();
  const A = w.pos[grand], Bp = w.pos[parent], C = w.pos[bone];
  const l1 = A.distanceTo(Bp), l2 = Bp.distanceTo(C);
  const toT = target.clone().sub(A);
  const d = Math.min(Math.max(toT.length(), Math.abs(l1 - l2) + 1e-4), l1 + l2 - 1e-4);
  const dir = toT.lengthSq() > 0 ? toT.normalize() : C.clone().sub(A).normalize();
  // Elbows point back (-Z), knees forward (+Z).
  const pole = new THREE.Vector3(0, 0, /Foot$/.test(name) ? 1 : -1);
  pole.addScaledVector(dir, -pole.dot(dir));
  if (pole.lengthSq() < 1e-8) pole.set(0, 1, 0).addScaledVector(dir, -dir.y);
  pole.normalize();
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const hgt = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const elbow = A.clone().addScaledVector(dir, a).addScaledVector(pole, hgt);
  const wrist = A.clone().addScaledVector(dir, d);
  aim(grand, A, elbow, Bp);
  w = world();
  aim(parent, w.pos[parent], wrist, w.pos[bone]);
  return next;
}

/** The 4 strongest bones of each vertex and their weights, as a game engine wants them. */
export function topFour(rig: Rig, vertexCount: number): { joints: Uint16Array; weights: Float32Array } {
  const B = rig.names.length, W = rig.weights!;
  const joints = new Uint16Array(vertexCount * 4);
  const weights = new Float32Array(vertexCount * 4);
  for (let v = 0; v < vertexCount; v++) {
    const o = v * B;
    const best: [number, number][] = [];
    for (let b = 0; b < B; b++) {
      const w = W[o + b];
      if (w > 0) best.push([b, w]);
    }
    best.sort((x, y) => y[1] - x[1] || x[0] - y[0]);
    let sum = 0;
    for (let k = 0; k < 4 && k < best.length; k++) sum += best[k][1];
    for (let k = 0; k < 4 && k < best.length; k++) {
      joints[v * 4 + k] = best[k][0];
      weights[v * 4 + k] = best[k][1] / sum;
    }
    if (!best.length) weights[v * 4] = 1;
  }
  return { joints, weights };
}
