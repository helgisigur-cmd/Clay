import * as THREE from 'three';
import type { SculptMesh } from './mesh/SculptMesh';
import type { RawMesh } from './mesh/baseMeshes';
import { hexToLinear, presetId } from './mesh/paint';
import { faceGuide, headFrame, type HeadFrame } from './proportions';
import { autoSkin, boneIndex, type Rig } from './rig';
import type { Vec3 } from './types';

/**
 * Eyes that move: a loose eyeball in each socket, with lids shaped around it.
 *
 * The head keeps its own surface. Around each eye it is pushed out a little
 * to make the lids (an almond-shaped opening), and inside the opening it is
 * pushed in, out of sight behind the eyeball. The eyeball is a separate
 * ball with a painted iris and pupil, so it can turn (an eye bone in the
 * game, or a "Look" expression), and the lids can close over it (a "Blink"
 * expression turns the lids about the eye's centre).
 */

export const EYE_REGIONS = { left: 'left_eye', right: 'right_eye' } as const;
export type EyeSide = keyof typeof EYE_REGIONS;
export const EYE_BONES: Record<EyeSide, string> = { left: 'LeftEye', right: 'RightEye' };

export const IRIS_COLOURS = {
  brown: '#5a3b22',
  blue: '#3f6fa8',
  green: '#4f7a3c',
  grey: '#7d8a94',
  hazel: '#7a5a2e',
} as const;
export type IrisName = keyof typeof IRIS_COLOURS;
export const IRIS_NAMES = Object.keys(IRIS_COLOURS) as IrisName[];

export function irisHex(iris: unknown): string | null {
  if (typeof iris !== 'string') return null;
  if (iris in IRIS_COLOURS) return IRIS_COLOURS[iris as IrisName];
  return /^#[0-9a-fA-F]{6}$/.test(iris) ? iris.toLowerCase() : null;
}

export class EyeError extends Error {}

/** One eye: the centre and radius of its ball, and whether the head is drawn cartoon-style (big round eyes). */
export interface EyeSpot {
  side: EyeSide;
  centre: Vec3;
  radius: number;
  cartoon: boolean;
}

/** The almond-shaped opening between the lids, as angles about the eye's centre (radians). */
interface Opening {
  /** Half the width, side to side. */
  aw: number;
  /** How far up the upper lid and down the lower lid sit, in the middle. */
  up: number;
  down: number;
}

function openingOf(eye: EyeSpot): Opening {
  return eye.cartoon ? { aw: 1.0, up: 0.72, down: 0.6 } : { aw: 1.05, up: 0.4, down: 0.32 };
}

/** The lids' edges at a side angle a: upper and lower angles (both 0 at the corners). */
function lidAngles(o: Opening, a: number): [number, number] {
  const t = Math.pow(Math.max(0, 1 - (a / o.aw) ** 2), 0.6);
  return [o.up * t, -o.down * t];
}

/** Side (alpha) and up (beta) angles of a point about an eye, looking out along +z. */
function anglesOf(q: Vec3): { d: number; alpha: number; beta: number } {
  const d = Math.hypot(q[0], q[1], q[2]);
  return { d, alpha: Math.atan2(q[0], Math.hypot(q[1], q[2])), beta: Math.atan2(q[1], q[2]) };
}

/** How far outside the opening a point is, in radians (negative inside). */
function outside(o: Opening, alpha: number, beta: number): number {
  const ac = Math.min(Math.abs(alpha), o.aw * 0.999);
  const [bu, bl] = lidAngles(o, ac);
  return Math.max(beta - bu, bl - beta, Math.abs(alpha) - o.aw);
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// ---- finding the eyes ---------------------------------------------------------

const ray = new THREE.Ray();

/** Directions in a cone about +z: rings at the given angles (degrees), n each, plus the middle. */
function cone(rings: number[], n: number): Vec3[] {
  const out: Vec3[] = [[0, 0, 1]];
  for (const deg of rings) {
    const t = (deg * Math.PI) / 180;
    for (let k = 0; k < n; k++) {
      const f = ((k + (deg / 10) * 0.5) / n) * Math.PI * 2;
      out.push([Math.sin(t) * Math.cos(f), Math.sin(t) * Math.sin(f), Math.cos(t)]);
    }
  }
  return out;
}
const COARSE = cone([15, 28], 8);
const FINE = cone([8, 16, 24, 32], 10);

function hits(mesh: SculptMesh, c: Vec3, dirs: Vec3[], far: number): Vec3[] | null {
  const out: Vec3[] = [];
  for (const d of dirs) {
    ray.origin.set(c[0], c[1], c[2]);
    ray.direction.set(d[0], d[1], d[2]);
    const hit = mesh.raycast(ray);
    if (!hit || hit.distance > far) return null;
    out.push([hit.point.x, hit.point.y, hit.point.z]);
  }
  return out;
}

/** The sphere that best fits some points (least squares on |p|² = 2 c·p + k). */
function fitSphere(pts: Vec3[]): { c: Vec3; r: number; err: number } | null {
  const A = new Float64Array(16), b = new Float64Array(4);
  for (const p of pts) {
    const row = [2 * p[0], 2 * p[1], 2 * p[2], 1];
    const y = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
    for (let i = 0; i < 4; i++) {
      b[i] += row[i] * y;
      for (let j = 0; j < 4; j++) A[i * 4 + j] += row[i] * row[j];
    }
  }
  // Gaussian elimination with partial pivoting.
  const M = Array.from({ length: 4 }, (_, i) => [...A.slice(i * 4, i * 4 + 4), b[i]]);
  for (let col = 0; col < 4; col++) {
    let piv = col;
    for (let r = col + 1; r < 4; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-18) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let k = col; k < 5; k++) M[r][k] -= f * M[col][k];
    }
  }
  const x = M.map((row, i) => row[4] / row[i]);
  const c: Vec3 = [x[0], x[1], x[2]];
  const r2 = x[3] + c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2);
  let e = 0;
  for (const p of pts) e += (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r) ** 2;
  return { c, r, err: Math.sqrt(e / pts.length) / r };
}

/** Look for a round eye near a guess: rays out from points around it, kept where they all land as far away. */
function fitEye(mesh: SculptMesh, c0: Vec3, r0: number): { c: Vec3; r: number; err: number } | null {
  let best: { c: Vec3; r: number; err: number } | null = null;
  const steps = [-0.5, -0.25, 0, 0.25, 0.5];
  for (const dx of steps) for (const dy of steps) for (const dz of [-0.6, -0.3, 0, 0.3, 0.6]) {
    const c: Vec3 = [c0[0] + dx * r0, c0[1] + dy * r0, c0[2] + dz * r0];
    const pts = hits(mesh, c, COARSE, 3 * r0);
    if (!pts) continue;
    const ds = pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
    const r = ds.reduce((s, d) => s + d, 0) / ds.length;
    if (r < 0.5 * r0 || r > 1.8 * r0) continue;
    const err = Math.sqrt(ds.reduce((s, d) => s + (d - r) ** 2, 0) / ds.length) / r;
    if (!best || err < best.err) best = { c, r, err };
  }
  if (!best || best.err > 0.08) return null;
  for (let it = 0; it < 4; it++) {
    const pts = hits(mesh, best.c, FINE, 3 * r0);
    if (!pts) break;
    const fit = fitSphere(pts);
    if (!fit || fit.r < 0.5 * r0 || fit.r > 1.8 * r0) break;
    best = fit;
  }
  return best.err < 0.03 ? best : null;
}

/**
 * Where the eyes are (or should go): a round eye already sculpted in each
 * socket if there is one, else where the proportion rules put eyes. Both
 * sides are made to mirror each other.
 */
export function findEyes(mesh: SculptMesh, rig: Rig | null, head: Uint8Array | null): { frame: HeadFrame; eyes: EyeSpot[] } {
  const frame = headFrame(mesh, rig, head);
  const H = frame.crown - frame.chin;
  type Fit = { dx: number; y: number; z: number; r: number; err: number };
  let best: Fit | null = null;
  let guess: Fit | null = null;
  for (const style of ['realistic', 'cartoon'] as const) {
    const guide = faceGuide(mesh, frame, style);
    const eyes = guide.shapes.filter((s) => s.kind === 'eye') as { centre: Vec3; radius: number }[];
    if (eyes.length !== 2) continue;
    const fits: Fit[] = [];
    for (const e of eyes) {
      const f = fitEye(mesh, e.centre, e.radius);
      if (f) fits.push({ dx: Math.abs(f.c[0] - frame.x), y: f.c[1], z: f.c[2], r: f.r, err: f.err });
      if (style === 'realistic' && !guess) guess = { dx: Math.abs(e.centre[0] - frame.x), y: e.centre[1], z: e.centre[2], r: e.radius, err: 1 };
    }
    if (!fits.length) continue;
    // Both sides found should agree; then take the middle of the two.
    if (fits.length === 2 && Math.abs(fits[0].r - fits[1].r) > 0.25 * fits[0].r) continue;
    const m = (k: keyof Fit) => fits.reduce((s, f) => s + f[k], 0) / fits.length;
    const fit = { dx: m('dx'), y: m('y'), z: m('z'), r: m('r'), err: m('err') };
    if (!best || fit.err < best.err) best = fit;
  }
  const use = best ?? guess;
  if (!use) throw new EyeError('Clay could not find the front of the face. Turn the head to face the front (+z) and try again.');
  const cartoon = use.r / H > 0.085;
  return {
    frame,
    eyes: (['left', 'right'] as const).map((side) => ({
      side,
      centre: [frame.x + (side === 'left' ? 1 : -1) * use.dx, use.y, use.z] as Vec3,
      radius: use.r,
      cartoon,
    })),
  };
}

/** The eyes already put in, from where their balls are. */
export function eyesOf(mesh: SculptMesh, regions: ReadonlyMap<string, Uint8Array>, frame: HeadFrame | null): EyeSpot[] {
  const out: EyeSpot[] = [];
  const p = mesh.positions;
  for (const side of ['left', 'right'] as const) {
    const m = regions.get(EYE_REGIONS[side]);
    if (!m) continue;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < m.length; v++) {
      if (!m[v]) continue;
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[v * 3 + k]);
        hi[k] = Math.max(hi[k], p[v * 3 + k]);
      }
    }
    if (lo[0] === Infinity) continue;
    const radius = (hi[0] - lo[0] + hi[1] - lo[1]) / 4 / BALL;
    const H = frame ? frame.crown - frame.chin : Infinity;
    out.push({ side, centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], radius, cartoon: radius / H > 0.085 });
  }
  return out;
}

// ---- opening the lids -----------------------------------------------------------

/** The ball is a touch smaller than the eye found, the lids a touch bigger: they slide over it. */
const BALL = 1.0;
const LID = 1.05;
const INSIDE = 0.84;

/** Triangles near the eyes that are coarser than the lids need (null: none). */
export function coarseEyeTriangles(mesh: SculptMesh, eyes: EyeSpot[], keep: Uint8Array | null, fine: boolean): Uint8Array | null {
  const T = mesh.triangleCount, idx = mesh.index, p = mesh.positions;
  const marked = new Uint8Array(T);
  let any = false;
  for (let t = 0; t < T; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (keep && !(keep[a] || keep[b] || keep[c])) continue;
    let longest = 0;
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      longest = Math.max(longest, Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]));
    }
    for (const eye of eyes) {
      const R = eye.radius, o = openingOf(eye);
      const q: Vec3 = [
        (p[a * 3] + p[b * 3] + p[c * 3]) / 3 - eye.centre[0],
        (p[a * 3 + 1] + p[b * 3 + 1] + p[c * 3 + 1]) / 3 - eye.centre[1],
        (p[a * 3 + 2] + p[b * 3 + 2] + p[c * 3 + 2]) / 3 - eye.centre[2],
      ];
      const { d, alpha, beta } = anglesOf(q);
      if (d > 1.8 * R + longest || q[2] < -0.5 * R) continue;
      // Everywhere near the eye fine enough for the lids; along the lids' edges finer still.
      const near = fine ? Math.abs(outside(o, alpha, beta)) < 0.22 && d < 1.5 * R : true;
      if (near && longest > (fine ? 0.075 : 0.16) * R) {
        marked[t] = 1;
        any = true;
        break;
      }
    }
  }
  return any ? marked : null;
}

/**
 * Shape the lids: around each eye the head is pushed out to just over the
 * ball, and inside the opening it is pushed in behind the ball. Returns the
 * new positions (only points of `keep`, if given, move).
 */
export function shapeLids(mesh: SculptMesh, eyes: EyeSpot[], keep: Uint8Array | null): Float32Array {
  const V = mesh.vertexCount;
  const p = mesh.positions;
  const out = p.slice();
  for (let v = 0; v < V; v++) {
    if (keep && !keep[v]) continue;
    for (const eye of eyes) {
      const R = eye.radius, o = openingOf(eye), c = eye.centre;
      const q: Vec3 = [p[v * 3] - c[0], p[v * 3 + 1] - c[1], p[v * 3 + 2] - c[2]];
      const { d, alpha, beta } = anglesOf(q);
      if (d > 1.7 * R || q[2] < -0.5 * R || d < 1e-9) continue;
      // Soft "at least": pushed out to the lid, fading smoothly above it.
      const lid = LID * R, k = 0.12 * R;
      const out1 = 0.5 * (d + lid + Math.sqrt((d - lid) ** 2 + k * k));
      const in1 = Math.min(d, INSIDE * R);
      const s = outside(o, alpha, beta);
      const t = smoothstep(-0.05, 0.05, s);
      // Far from the eye the inside rule fades out (nothing else is pulled in).
      const w = smoothstep(1.6 * R, 1.25 * R, d);
      const target = t * out1 + (1 - t) * (w * in1 + (1 - w) * d);
      const f = target / d;
      out[v * 3] = c[0] + q[0] * f;
      out[v * 3 + 1] = c[1] + q[1] * f;
      out[v * 3 + 2] = c[2] + q[2] * f;
      break;
    }
  }
  return out;
}

// ---- the eyeballs ----------------------------------------------------------------

/** Angles (from the front of the ball) where the pupil and iris end. */
function irisAngles(eye: EyeSpot): { pupil: number; iris: number } {
  return eye.cartoon ? { pupil: 0.3, iris: 0.62 } : { pupil: 0.17, iris: 0.5 };
}

const SCLERA = hexToLinear('#efe9df');
const PUPIL = hexToLinear('#120d0b');

function mix(a: readonly number[], b: readonly number[], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** The colour of a ball at angle th from its front. */
function eyeColour(eye: EyeSpot, iris: [number, number, number], th: number): [number, number, number] {
  const { pupil, iris: edge } = irisAngles(eye);
  if (th <= pupil) return [...PUPIL];
  if (th <= edge) {
    // Lighter round the pupil, darker towards the rim (the limbal ring).
    const t = (th - pupil) / (edge - pupil);
    const light = mix(iris, [1, 1, 1], 0.18);
    const dark = mix(iris, [0, 0, 0], 0.55);
    return t < 0.75 ? mix(light, iris, t / 0.75) : mix(iris, dark, (t - 0.75) / 0.25);
  }
  return [...SCLERA];
}

/** The angles of the ball's rings, with tight pairs where the colours change so the edges stay crisp. */
function ringAngles(eye: EyeSpot): number[] {
  const { pupil, iris } = irisAngles(eye);
  const rings = new Set<number>();
  const n = 30;
  for (let i = 1; i < n; i++) rings.add(+((i / n) * Math.PI).toFixed(5));
  for (const a of [pupil - 0.012, pupil, pupil + 0.012, iris - 0.1, iris - 0.012, iris, iris + 0.012]) rings.add(+a.toFixed(5));
  const sorted = [...rings].sort((a, b) => a - b);
  // Drop uniform rings that crowd a colour edge.
  return sorted.filter((a, i) => i === 0 || a - sorted[i - 1] > 0.005);
}

/** A ball for one eye, looking out along +z, painted. */
export function eyeball(eye: EyeSpot, irisHexColour: string): RawMesh {
  const iris = hexToLinear(irisHexColour);
  const rings = ringAngles(eye);
  const seg = 40;
  const R = eye.radius * BALL, c = eye.centre;
  const n = 2 + rings.length * seg;
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const put = (v: number, th: number, ph: number) => {
    positions.set([c[0] + R * Math.sin(th) * Math.cos(ph), c[1] + R * Math.sin(th) * Math.sin(ph), c[2] + R * Math.cos(th)], v * 3);
    colors.set(eyeColour(eye, iris, th), v * 3);
  };
  put(0, 0, 0);
  rings.forEach((th, i) => {
    for (let k = 0; k < seg; k++) put(1 + i * seg + k, th, (k / seg) * Math.PI * 2);
  });
  put(n - 1, Math.PI, 0);
  const index: number[] = [];
  const at = (i: number, k: number) => 1 + i * seg + (k % seg);
  for (let k = 0; k < seg; k++) index.push(0, at(0, k), at(0, k + 1));
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let k = 0; k < seg; k++) {
      const a = at(i, k), b = at(i, k + 1), c2 = at(i + 1, k), d = at(i + 1, k + 1);
      index.push(a, c2, b, b, c2, d);
    }
  }
  const last = rings.length - 1;
  for (let k = 0; k < seg; k++) index.push(at(last, k), n - 1, at(last, k + 1));
  // Facing outward: check one triangle and flip all if needed.
  const fix = new Uint32Array(index);
  const [a, b, cc] = [fix[0], fix[1], fix[2]];
  const e1 = [0, 1, 2].map((k) => positions[b * 3 + k] - positions[a * 3 + k]);
  const e2 = [0, 1, 2].map((k) => positions[cc * 3 + k] - positions[a * 3 + k]);
  const nz = e1[0] * e2[1] - e1[1] * e2[0];
  if (nz < 0) for (let t = 0; t < fix.length; t += 3) [fix[t + 1], fix[t + 2]] = [fix[t + 2], fix[t + 1]];
  const surface = new Float32Array(n * 2);
  for (let v = 0; v < n; v++) surface[v * 2] = 0.12;
  const matIds = new Uint8Array(n).fill(presetId('gloss'));
  return { positions, index: fix, colors, surface, matIds };
}

/** Repaint a ball that is already in (keeps its shape). */
export function repaintEye(p: Float32Array, colours: Float32Array, mask: Uint8Array, eye: EyeSpot, irisHexColour: string): Float32Array {
  const iris = hexToLinear(irisHexColour);
  const colors = colours.slice();
  for (let v = 0; v < mask.length; v++) {
    if (!mask[v]) continue;
    const q: Vec3 = [p[v * 3] - eye.centre[0], p[v * 3 + 1] - eye.centre[1], p[v * 3 + 2] - eye.centre[2]];
    const th = Math.acos(Math.max(-1, Math.min(1, q[2] / (Math.hypot(...q) || 1))));
    colors.set(eyeColour(eye, iris, th), v * 3);
  }
  return colors;
}

// ---- bones and skin ----------------------------------------------------------------

/** Add LeftEye and RightEye under Head (human bones only), at the eyes' centres. */
export function withEyeBones(rig: Rig, eyes: EyeSpot[]): Rig {
  const head = boneIndex(rig, 'Head');
  if (rig.template !== 'human' || head < 0) return rig;
  let next = rig;
  for (const eye of eyes) {
    const name = EYE_BONES[eye.side];
    const at = boneIndex(next, name);
    if (at >= 0) {
      const joints = next.joints.slice();
      joints.set(eye.centre, at * 3);
      next = { ...next, joints };
      continue;
    }
    const B = next.names.length;
    const joints = new Float32Array((B + 1) * 3);
    joints.set(next.joints);
    joints.set(eye.centre, B * 3);
    const tailOffsets = new Float32Array((B + 1) * 3);
    tailOffsets.set(next.tailOffsets);
    tailOffsets.set([0, 0, eye.radius], B * 3);
    let weights: Float32Array | null = null;
    if (next.weights) {
      const V = next.weights.length / B;
      weights = new Float32Array(V * (B + 1));
      for (let v = 0; v < V; v++) weights.set(next.weights.subarray(v * B, v * B + B), v * (B + 1));
    }
    next = { ...next, names: [...next.names, name], parents: [...next.parents, head], joints, tailOffsets, weights };
  }
  return next;
}

/** Each eyeball moves with its eye bone (or the head, without one). */
export function pinEyes(rig: Rig, weights: Float32Array, regions: ReadonlyMap<string, Uint8Array>): Float32Array {
  const B = rig.names.length;
  for (const side of ['left', 'right'] as const) {
    const m = regions.get(EYE_REGIONS[side]);
    if (!m) continue;
    let b = boneIndex(rig, EYE_BONES[side]);
    if (b < 0) b = boneIndex(rig, 'Head');
    if (b < 0) continue;
    for (let v = 0; v < m.length; v++) {
      if (!m[v]) continue;
      weights.fill(0, v * B, v * B + B);
      weights[v * B + b] = 1;
    }
  }
  return weights;
}

/** Auto-skin, with the eyeballs pinned to their eye bones. */
export function skinWithEyes(mesh: SculptMesh, rig: Rig, regions: ReadonlyMap<string, Uint8Array>): Float32Array {
  return pinEyes(rig, autoSkin(mesh, rig), regions);
}

/** All the eyeballs' points (null: no eyes). */
export function eyeMask(regions: ReadonlyMap<string, Uint8Array>): Uint8Array | null {
  let out: Uint8Array | null = null;
  for (const side of ['left', 'right'] as const) {
    const m = regions.get(EYE_REGIONS[side]);
    if (!m) continue;
    out ??= new Uint8Array(m.length);
    for (let v = 0; v < m.length; v++) if (m[v]) out[v] = 1;
  }
  return out;
}

// ---- eye expressions -------------------------------------------------------------------

export type EyeStart = 'blink' | 'wink_left' | 'wink_right' | 'squint' | 'wide' | 'look_left' | 'look_right' | 'look_up' | 'look_down';

/** Turn q about the eye's side-to-side axis by phi (positive turns the front down). */
function turnX(q: Vec3, phi: number): Vec3 {
  const cs = Math.cos(phi), sn = Math.sin(phi);
  return [q[0], q[1] * cs - q[2] * sn, q[1] * sn + q[2] * cs];
}
function turnY(q: Vec3, th: number): Vec3 {
  const cs = Math.cos(th), sn = Math.sin(th);
  return [q[0] * cs + q[2] * sn, q[1], -q[0] * sn + q[2] * cs];
}

/**
 * How far each point moves for an eye expression. The lids turn about the
 * eye's centre, so they slide over the ball; the balls turn to look.
 * upper/lower: how much of the way to closed each lid goes (negative opens it more).
 */
export function eyeDelta(mesh: SculptMesh, regions: ReadonlyMap<string, Uint8Array>, eyes: EyeSpot[], start: EyeStart): Float32Array {
  const V = mesh.vertexCount;
  const p = mesh.positions;
  const delta = new Float32Array(V * 3);
  const balls = eyeMask(regions) ?? new Uint8Array(V);
  for (const eye of eyes) {
    const ball = regions.get(EYE_REGIONS[eye.side]);
    if (!ball) continue;
    let upper = 0, lower = 0, yaw = 0, pitch = 0;
    switch (start) {
      case 'blink': upper = 1; lower = 1; break;
      case 'wink_left': if (eye.side === 'left') { upper = 1; lower = 1; } break;
      case 'wink_right': if (eye.side === 'right') { upper = 1; lower = 1; } break;
      case 'squint': upper = 0.3; lower = 0.75; break;
      case 'wide': upper = -0.45; lower = -0.2; break;
      case 'look_left': yaw = 0.42; break;
      case 'look_right': yaw = -0.42; break;
      case 'look_up': pitch = -0.32; upper = -0.25; lower = -0.1; break;
      case 'look_down': pitch = 0.32; upper = 0.35; lower = -0.15; break;
    }
    const R = eye.radius, o = openingOf(eye), c = eye.centre;
    // Closed, the lids meet a third of the way up the opening (a little past, so no gap shows).
    const meet = 0.3;
    for (let v = 0; v < V; v++) {
      const q: Vec3 = [p[v * 3] - c[0], p[v * 3 + 1] - c[1], p[v * 3 + 2] - c[2]];
      let moved: Vec3 | null = null;
      if (ball[v]) {
        if (yaw === 0 && pitch === 0) continue;
        moved = turnX(turnY(q, yaw), pitch);
      } else {
        if (balls[v] || (upper === 0 && lower === 0)) continue;
        const { d, alpha, beta } = anglesOf(q);
        if (d > 2.4 * R || q[2] < -0.6 * R) continue;
        const ac = Math.min(Math.abs(alpha), o.aw * 0.999);
        const [bu, bl] = lidAngles(o, ac);
        const span = bu - bl;
        const mid = (bu + bl) / 2;
        const wa = smoothstep(o.aw + 0.45, o.aw + 0.05, Math.abs(alpha)) * smoothstep(2.4 * R, 1.7 * R, d);
        if (wa <= 0) continue;
        // Upper lid comes down, lower lid comes up (negative amounts open them; a lift is capped).
        const up = (upper >= 0 ? upper * (1 - meet + 0.03) * span : upper * 0.5) * smoothstep(bu + 0.6, bu + 0.12, beta);
        const down = -(lower >= 0 ? lower * (meet + 0.03) * span : lower * 0.4) * smoothstep(bl - 0.5, bl - 0.1, beta);
        // Between the lids (hidden behind the ball) one blends into the other, so nothing tears at the corners.
        const h = Math.max(span / 2 - 0.06, 0.03);
        const g = smoothstep(mid - h, mid + h, beta);
        const phi = wa * (g * up + (1 - g) * down);
        if (phi === 0) continue;
        moved = turnX(q, phi);
      }
      // Points near both eyes (the bridge of the nose) take both moves.
      delta[v * 3] += moved[0] - q[0];
      delta[v * 3 + 1] += moved[1] - q[1];
      delta[v * 3 + 2] += moved[2] - q[2];
    }
  }
  return delta;
}
