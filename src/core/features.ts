import * as THREE from 'three';
import type { RawMesh } from './mesh/baseMeshes';
import { SculptMesh as SculptMeshClass, type SculptMesh } from './mesh/SculptMesh';
import { headFrame, type HeadFrame } from './proportions';
import type { Rig } from './rig';

/**
 * Noses and ears for your parts library. They are not cut out and put on like
 * a hand: each is kept as a shape on the head, its height above the head
 * around it, on a grid laid over where it may be (measured in head sizes).
 * A nose is seen from the front, an ear from its side of the head (the head
 * is turned so that side faces the front, worked on, and turned back).
 * Putting one on another head first gives that head enough clay there, then
 * lifts or lowers the head there to the saved shape, fading out around it.
 * The old one goes; the rest of the head, the paint and any expressions stay.
 *
 * Seen from one side, a head is a height map: what is hidden (the nostrils
 * seen from below, the gap behind an ear) is not kept. Everything on that
 * side of the middle of the head is moved straight out or in together, so
 * nothing folds through itself.
 */

/** The region a nose that was put on becomes (for Close-up). */
export const NOSE_REGION = 'nose';
/** The regions ears that were put on become. */
export const EAR_REGIONS = { left: 'left_ear', right: 'right_ear' } as const;

export type FeatureKind = 'nose' | 'ear';
export type FeatureSide = 'left' | 'right';

export function featureRegion(kind: FeatureKind, side: FeatureSide = 'left'): string {
  return kind === 'nose' ? NOSE_REGION : EAR_REGIONS[side];
}

type Box = readonly [number, number, number, number];

interface Spec {
  kind: FeatureKind;
  /** The grid: across (u, in head sizes from the middle; for an ear, towards the back) and up (v, in head heights from the chin). */
  U0: number; U1: number; V0: number; V1: number; NU: number; NV: number;
  /** Where it may be: left out when fitting the head around it. */
  zone(u: number, v: number): number;
  /**
   * The head without it: a smooth bowl fitted to the head around it (a nose), or the head around it
   * carried smoothly over where it may be (an ear, on the rounder side of the head).
   */
  ref: 'bowl' | 'fill';
  /** Where the head around it is sampled for the bowl (u0, u1, v0, v1) and how finely. */
  fit: Box; fitSteps: [number, number];
  /** Where its highest point is looked for, and how far it may reach. */
  peak: Box; reach: Box;
  /** Least height of its highest point, and of the rest of it (head heights). */
  least: number; floor: number;
  /** What share of its highest point still counts as it: when saving, and for the old one when putting on. */
  low: number; ownLow: number;
  /** Whether hollows inside it (an ear's bowl) count as it. */
  holes: boolean;
  /** The longest edge its triangles may have when it goes on (head heights). */
  detail: number;
  /** How much the saved shape is softened before it goes on, in grid steps (steep walls, as behind an ear, would show the grid as steps). */
  soften: number;
  /** How it lines up with the old one: at the bottom (a nose) or at the middle (an ear). */
  align: 'base' | 'centre';
  noFace: string; nothing(side: FeatureSide): string; nowhere: string; damaged: string;
}

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const NOSE: Spec = {
  kind: 'nose',
  U0: -0.18, U1: 0.18, V0: 0.16, V1: 0.66, NU: 73, NV: 101,
  // Wider at the nostrils, narrow at the bridge between the eyes.
  zone(u, v) {
    const t = Math.min(1, Math.max(0, (0.54 - v) / 0.29));
    const half = 0.06 + 0.05 * t;
    const wu = 1 - smooth(half, half + 0.045, Math.abs(u));
    const wv = smooth(0.2, 0.25, v) * (1 - smooth(0.54, 0.6, v));
    return wu * wv;
  },
  ref: 'bowl', fit: [-0.22, 0.22, 0.14, 0.66], fitSteps: [36, 40],
  peak: [-0.1, 0.1, 0.28, 0.6], reach: [-0.15, 0.15, 0.2, Infinity],
  least: 0.02, floor: 0.008, low: 0.2, ownLow: 0.1, holes: false, soften: 0, detail: 0.014,
  align: 'base',
  noFace: 'There is no face here: turn the head to face the front.',
  nothing: () => 'There is no nose here to save: the middle of the face is flat. Sculpt a nose first.',
  nowhere: 'There is no face here to put a nose on.',
  damaged: 'This saved nose is damaged.',
};

/** An ear, seen from its side: u is in head depths (front to back) from the middle of the head, towards the back. */
const EAR: Spec = {
  kind: 'ear',
  U0: -0.45, U1: 0.45, V0: 0.1, V1: 0.86, NU: 181, NV: 153,
  // Behind the jaw, from about the brow down to the bottom of the nose (with room for bigger ears).
  zone(u, v) {
    return u > -0.17 && u < 0.37 && v > 0.19 && v < 0.73 ? 1 : 0;
  },
  ref: 'fill', fit: [-0.17, 0.37, 0.19, 0.73], fitSteps: [0, 0],
  peak: [-0.1, 0.28, 0.26, 0.62], reach: [-0.17, 0.37, 0.19, 0.73],
  least: 0.012, floor: 0.005, low: 0.3, ownLow: 0.3, holes: true, soften: 0.8, detail: 0.008,
  align: 'centre',
  noFace: 'There is no head here to find an ear on: turn the head to face the front.',
  nothing: (side) => `There is no ear here to save: the ${side} side of the head is smooth. Sculpt an ear first.`,
  nowhere: 'There is no side of the head here to put an ear on.',
  damaged: 'This saved ear is damaged.',
};

const SPECS: Record<FeatureKind, Spec> = { nose: NOSE, ear: EAR };

export interface FeatureShape {
  /** Grid size across and up. */
  nu: number;
  nv: number;
  /** Height above the head around it, in head heights; NaN where the ray missed. An ear is kept as a left ear. */
  relief: Float32Array;
}
export class FeatureError extends Error {}

/**
 * How a feature is seen: the head frame turned so that the feature's side
 * faces the front (+z). A nose: as it is. An ear: the head turned a quarter
 * round, its side to the front. `m` mirrors across so that a right ear is
 * read and kept as a left one.
 */
export interface FeatureView {
  spec: Spec;
  side: FeatureSide;
  /** The head frame in the turned coordinates. */
  f: HeadFrame;
  /** 0: not turned (a nose); 1: the left side (+x) to the front; -1: the right side. */
  turn: 0 | 1 | -1;
  m: 1 | -1;
}

export function featureView(mesh: SculptMesh, rig: Rig | null, head: Uint8Array | null, kind: FeatureKind, side: FeatureSide = 'left'): FeatureView {
  const f = headFrame(mesh, rig, head);
  const spec = SPECS[kind];
  if (kind === 'nose') return { spec, side, f, turn: 0, m: 1 };
  const s = side === 'left' ? 1 : -1;
  // (x, y, z) -> (-s z, y, s x): the side to the front.
  const tf: HeadFrame = {
    ...f,
    x: -s * f.z, z: s * f.x, width: f.front - f.back,
    front: s * f.x + f.width / 2, back: s * f.x - f.width / 2,
  };
  // On the left side, across (-s z, from the middle) runs towards the back already; the right is mirrored.
  return { spec, side, f: tf, turn: s, m: s as 1 | -1 };
}

/** Turn a mesh's points (in place) into the view's coordinates, or back. */
export function turnRaw(raw: RawMesh, view: FeatureView, back = false): RawMesh {
  const s = view.turn;
  if (!s) return raw;
  for (const arr of [raw.positions, raw.base]) {
    if (!arr) continue;
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i], z = arr[i + 2];
      if (back) { arr[i] = s * z; arr[i + 2] = -s * x; }
      else { arr[i] = -s * z; arr[i + 2] = s * x; }
    }
  }
  return raw;
}

const ray = new THREE.Ray();

/** The head at (x, y), seen from the front: the first surface, if it is in front of the head's middle. */
function front(mesh: SculptMesh, f: HeadFrame, x: number, y: number): number | null {
  ray.origin.set(x, y, f.front + (f.crown - f.chin));
  ray.direction.set(0, 0, -1);
  const hit = mesh.raycast(ray);
  if (!hit || hit.point.z < f.z) return null;
  return hit.point.z;
}

/** Across (u) of a point, and back; mirrored for a right ear. */
const uOf = (w: FeatureView, x: number) => (w.m * (x - w.f.x)) / w.f.width;
const toX = (w: FeatureView, u: number) => w.f.x + w.m * u * w.f.width;
const vOf = (w: FeatureView, y: number) => (y - w.f.chin) / (w.f.crown - w.f.chin);
const toY = (w: FeatureView, v: number) => w.f.chin + v * (w.f.crown - w.f.chin);

/**
 * The head as it would be without it: a smooth bowl fitted (least squares,
 * z = a + bu + cv + du² + ev² + fuv) to the head around it. Points far
 * from it (eye sockets, lips, a jaw) are dropped and it is fitted again.
 */
function faceAround(mesh: SculptMesh, w: FeatureView): (u: number, v: number) => number {
  const { spec, f } = w;
  if (spec.ref === 'fill') {
    const S = surfaceGrid(mesh, w);
    const found = findFeature({ nu: spec.NU, nv: spec.NV, relief: highPass(S, w) }, spec);
    const Z = new Uint8Array(spec.NU * spec.NV);
    if (found) found.weight.forEach((x, i) => { if (x > 0) Z[i] = 1; });
    return fillRef(w, S, Z);
  }
  const [a0, a1, b0, b1] = spec.fit, [ni, nj] = spec.fitSteps;
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= ni; i++) {
    for (let j = 0; j <= nj; j++) {
      const u = a0 + ((a1 - a0) * i) / ni, v = b0 + ((b1 - b0) * j) / nj;
      if (spec.zone(u, v) > 0) continue;
      const z = front(mesh, f, toX(w, u), toY(w, v));
      if (z !== null) pts.push([u, v, z]);
    }
  }
  if (pts.length < 12) throw new FeatureError(spec.noFace);
  const basis = (u: number, v: number) => [1, u, v, u * u, v * v, u * v];
  let use = pts;
  let coef = [f.front, 0, 0, 0, 0, 0];
  for (let pass = 0; pass < 3; pass++) {
    const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const b = new Array(6).fill(0);
    for (const [u, v, z] of use) {
      const r = basis(u, v);
      for (let a = 0; a < 6; a++) {
        b[a] += r[a] * z;
        for (let c = 0; c < 6; c++) A[a][c] += r[a] * r[c];
      }
    }
    for (let a = 0; a < 6; a++) A[a][a] += 1e-9;
    coef = solve(A, b);
    const res = use.map(([u, v, z]) => z - dotBasis(coef, u, v));
    const sd = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / res.length);
    const keep = use.filter((_, i) => Math.abs(res[i]) <= 1.5 * sd + 1e-6);
    if (keep.length < 12 || keep.length === use.length) break;
    use = keep;
  }
  return (u, v) => dotBasis(coef, u, v);
}

/** The head's front on the fine grid (NaN where not seen). */
function surfaceGrid(mesh: SculptMesh, w: FeatureView): Float64Array {
  const { spec: { U0, U1, V0, V1, NU, NV }, f } = w;
  const S = new Float64Array(NU * NV).fill(NaN);
  for (let j = 0; j < NV; j++) {
    for (let i = 0; i < NU; i++) {
      const at = front(mesh, f, toX(w, U0 + ((U1 - U0) * i) / (NU - 1)), toY(w, V0 + ((V1 - V0) * j) / (NV - 1)));
      if (at !== null) S[j * NU + i] = at;
    }
  }
  return S;
}

/**
 * What stands out of the head nearby, in head heights: the head less a
 * blurred copy of itself. Enough to find an ear by, not to measure it.
 */
function highPass(S: Float64Array, w: FeatureView): Float32Array {
  const { spec: { U0, U1, NU, NV }, f } = w;
  const H = f.crown - f.chin;
  const r = Math.round(0.08 / ((U1 - U0) / (NU - 1)));
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / (r / 2.5)) ** 2));
  const pass = (src: Float64Array, wt: Float64Array, dx: number, dy: number) => {
    const out = new Float64Array(src.length), ow = new Float64Array(src.length);
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        let sv = 0, sw = 0;
        for (let t = -r; t <= r; t++) {
          const x = i + t * dx, y = j + t * dy;
          if (x < 0 || y < 0 || x >= NU || y >= NV) continue;
          const q = y * NU + x;
          sv += k[t + r] * src[q];
          sw += k[t + r] * wt[q];
        }
        out[j * NU + i] = sv;
        ow[j * NU + i] = sw;
      }
    }
    return [out, ow];
  };
  const val = new Float64Array(S.length), wt = new Float64Array(S.length);
  S.forEach((z, i) => { if (!Number.isNaN(z)) { val[i] = z; wt[i] = 1; } });
  const [v1, w1] = pass(val, wt, 1, 0);
  const [v2, w2] = pass(v1, w1, 0, 1);
  const out = new Float32Array(S.length).fill(NaN);
  S.forEach((z, i) => { if (!Number.isNaN(z) && w2[i] > 0) out[i] = (z - v2[i] / w2[i]) / H; });
  return out;
}

/**
 * The head carried smoothly over where the feature is (Z, on the fine grid):
 * the head is sampled on a coarse grid, and inside Z it is filled in as
 * smoothly as can be (least bending: the sum of the squared Laplacians is
 * least), which keeps the roundness of the head around it. Out of Z it is
 * the head itself.
 */
function fillRef(w: FeatureView, S: Float64Array, Z: Uint8Array): (u: number, v: number) => number {
  const { spec: { U0, U1, V0, V1, NU, NV, noFace }, f } = w;
  const step = 4;
  const nx = (NU - 1) / step + 1, ny = (NV - 1) / step + 1;
  const du = ((U1 - U0) * step) / (NU - 1), dv = ((V1 - V0) * step) / (NV - 1);
  const z = new Float64Array(nx * ny).fill(NaN);
  const unknown = new Int32Array(nx * ny).fill(-1);
  let n = 0, seen = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i, fine = j * step * NU + i * step;
      if (Z[fine]) { unknown[c] = n++; continue; }
      if (!Number.isNaN(S[fine])) { z[c] = S[fine]; seen++; }
    }
  }
  if (seen < 12) throw new FeatureError(noFace);
  // The Laplacian at every point whose neighbours are all known or filled in.
  const has = (c: number) => unknown[c] >= 0 || !Number.isNaN(z[c]);
  const rows: number[] = [];
  for (let j = 1; j < ny - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const c = j * nx + i, around = [c, c - 1, c + 1, c - nx, c + nx];
      if (around.every(has) && around.some((q) => unknown[q] >= 0)) rows.push(c);
    }
  }
  const sx = 1 / (du * du), sy = 1 / (dv * dv);
  const lap = (c: number, val: (q: number) => number) =>
    sx * (val(c - 1) + val(c + 1) - 2 * val(c)) + sy * (val(c - nx) + val(c + nx) - 2 * val(c));
  // Least squares, A x = -b, by conjugate gradients on the normal equations (CGLS).
  const b = rows.map((c) => lap(c, (q) => (unknown[q] >= 0 ? 0 : z[q])));
  const Ax = (x: Float64Array) => rows.map((c) => lap(c, (q) => (unknown[q] >= 0 ? x[unknown[q]] : 0)));
  const ATy = (y: number[]) => {
    const out = new Float64Array(n);
    rows.forEach((c, r) => {
      const add = (q: number, k: number) => { if (unknown[q] >= 0) out[unknown[q]] += k * y[r]; };
      add(c, -2 * (sx + sy));
      add(c - 1, sx); add(c + 1, sx); add(c - nx, sy); add(c + nx, sy);
    });
    return out;
  };
  // Start from the mean of the head around it.
  let mean = 0, count = 0;
  for (let c = 0; c < z.length; c++) if (!Number.isNaN(z[c])) { mean += z[c]; count++; }
  const x = new Float64Array(n).fill(mean / count);
  if (n && rows.length) {
    let r = Ax(x).map((v, i) => -b[i] - v);
    let s2 = ATy(r);
    const d = Float64Array.from(s2);
    let gamma = s2.reduce((a, v) => a + v * v, 0);
    const first = gamma;
    for (let it = 0; it < 4 * n && gamma > 1e-24 * first; it++) {
      const q = Ax(d);
      const alpha = gamma / (q.reduce((a, v) => a + v * v, 0) || 1e-300);
      for (let i = 0; i < n; i++) x[i] += alpha * d[i];
      r = r.map((v, i) => v - alpha * q[i]);
      s2 = ATy(r);
      const g2 = s2.reduce((a, v) => a + v * v, 0);
      const beta = g2 / gamma;
      gamma = g2;
      for (let i = 0; i < n; i++) d[i] = s2[i] + beta * d[i];
    }
  }
  for (let c = 0; c < z.length; c++) if (unknown[c] >= 0) z[c] = x[unknown[c]];
  return (u, v) => {
    const gx = Math.min(nx - 1, Math.max(0, (u - U0) / du)), gy = Math.min(ny - 1, Math.max(0, (v - V0) / dv));
    const i = Math.min(nx - 2, Math.floor(gx)), j = Math.min(ny - 2, Math.floor(gy));
    const fx = gx - i, fy = gy - j;
    const vals = [z[j * nx + i], z[j * nx + i + 1], z[(j + 1) * nx + i], z[(j + 1) * nx + i + 1]];
    const wts = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
    let sum = 0, sw = 0;
    vals.forEach((val, k) => { if (!Number.isNaN(val)) { sum += val * wts[k]; sw += wts[k]; } });
    return sw > 0 ? sum / sw : f.z;
  };
}

const dotBasis = (c: number[], u: number, v: number) => c[0] + c[1] * u + c[2] * v + c[3] * u * u + c[4] * v * v + c[5] * u * v;

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / d;
      for (let k2 = c; k2 <= n; k2++) M[r][k2] -= k * M[c][k2];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}

/** The head's height above the head around it, on the grid (in head heights; NaN where not seen). */
function readGrid(mesh: SculptMesh, w: FeatureView, ref: (u: number, v: number) => number): Float32Array {
  const { spec: { U0, U1, V0, V1, NU, NV }, f } = w;
  const H = f.crown - f.chin;
  const relief = new Float32Array(NU * NV).fill(NaN);
  for (let j = 0; j < NV; j++) {
    for (let i = 0; i < NU; i++) {
      const u = U0 + ((U1 - U0) * i) / (NU - 1), v = V0 + ((V1 - V0) * j) / (NV - 1);
      const z = front(mesh, f, toX(w, u), toY(w, v));
      if (z !== null) relief[j * NU + i] = (z - ref(u, v)) / H;
    }
  }
  return relief;
}

/** Read a nose (or an ear, of one side) off a head. The mesh is as it is: this turns a copy for an ear. */
export function readFeature(
  mesh: SculptMesh, rig: Rig | null, head: Uint8Array | null, kind: FeatureKind, side: FeatureSide = 'left',
): FeatureShape {
  const w = featureView(mesh, rig, head, kind, side);
  const seen = w.turn ? new SculptMeshClass(turnRaw(mesh.copyRaw(), w)) : mesh;
  try {
    const shape = { nu: w.spec.NU, nv: w.spec.NV, relief: readGrid(seen, w, faceAround(seen, w)) };
    if (!findFeature(shape, w.spec)) throw new FeatureError(w.spec.nothing(side));
    return shape;
  } finally {
    if (seen !== mesh) seen.dispose();
  }
}

/** Read the nose off a face. */
export function readNose(mesh: SculptMesh, rig: Rig | null, head: Uint8Array | null = null): FeatureShape {
  return readFeature(mesh, rig, head, 'nose');
}

/** How far around it its shape fades into the head (in head sizes). */
const FADE = 0.04;

interface Found {
  /** 1 on it, fading to 0 around it, on the grid. */
  weight: Float32Array;
  /** Its lowest point (v). */
  base: number;
  /** Its middle (u, v), by height. */
  centre: [number, number];
}

/**
 * It on a grid: what stands out from the head around it, joined to its
 * highest point where it may be. Lips, cheeks, brow and jaw are left out.
 */
function findFeature(n: FeatureShape, spec: Spec, low = spec.low): Found | null {
  const { nu, nv, relief } = n;
  const { U0, U1, V0, V1 } = spec;
  const du = (U1 - U0) / (nu - 1), dv = (V1 - V0) / (nv - 1);
  const uOfI = (i: number) => U0 + i * du, vOfJ = (j: number) => V0 + j * dv;
  const [pu0, pu1, pv0, pv1] = spec.peak, [ru0, ru1, rv0, rv1] = spec.reach;
  let peak = 0, at = -1;
  for (let j = 0; j < nv; j++) {
    const v = vOfJ(j);
    if (v < pv0 || v > pv1) continue;
    for (let i = 0; i < nu; i++) {
      const u = uOfI(i), r = relief[j * nu + i];
      if (u >= pu0 && u <= pu1 && r > peak) { peak = r; at = j * nu + i; }
    }
  }
  if (peak < spec.least) return null;
  const thr = Math.max(low * peak, spec.floor);
  const inside = new Uint8Array(nu * nv);
  inside[at] = 1;
  const stack = [at];
  let base = Infinity, su = 0, sv = 0, sw = 0;
  while (stack.length) {
    const c = stack.pop()!;
    const i = c % nu, j = (c - i) / nu;
    base = Math.min(base, vOfJ(j));
    su += uOfI(i) * relief[c]; sv += vOfJ(j) * relief[c]; sw += relief[c];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = i + di, y = j + dj;
      if (x < 0 || y < 0 || x >= nu || y >= nv) continue;
      const q = y * nu + x, u = uOfI(x), v = vOfJ(y);
      if (inside[q] || !(relief[q] > thr) || u < ru0 || u > ru1 || v < rv0 || v > rv1) continue;
      inside[q] = 1;
      stack.push(q);
    }
  }
  if (spec.holes) {
    // What the outside cannot reach without crossing it is inside it.
    const out = new Uint8Array(nu * nv);
    const todo: number[] = [];
    for (let c = 0; c < nu * nv; c++) {
      const i = c % nu, j = (c - i) / nu;
      if ((i === 0 || j === 0 || i === nu - 1 || j === nv - 1) && !inside[c]) { out[c] = 1; todo.push(c); }
    }
    while (todo.length) {
      const c = todo.pop()!;
      const i = c % nu, j = (c - i) / nu;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = i + di, y = j + dj;
        if (x < 0 || y < 0 || x >= nu || y >= nv) continue;
        const q = y * nu + x;
        if (out[q] || inside[q]) continue;
        out[q] = 1;
        todo.push(q);
      }
    }
    for (let c = 0; c < nu * nv; c++) if (!out[c]) inside[c] = 1;
  }
  const weight = new Float32Array(nu * nv);
  const ri = Math.ceil(FADE / du), rj = Math.ceil(FADE / dv);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      if (inside[j * nu + i]) { weight[j * nu + i] = 1; continue; }
      let d = Infinity;
      for (let y = Math.max(0, j - rj); y <= Math.min(nv - 1, j + rj); y++) {
        for (let x = Math.max(0, i - ri); x <= Math.min(nu - 1, i + ri); x++) {
          if (inside[y * nu + x]) d = Math.min(d, Math.hypot((x - i) * du, (y - j) * dv));
        }
      }
      if (d < FADE) weight[j * nu + i] = 1 - smooth(0, FADE, d);
    }
  }
  return { weight, base, centre: [su / sw, sv / sw] };
}

/** A grid's value at (u, v), or null outside it or where it was not seen. */
function sample(spec: Spec, grid: Float32Array, nu: number, nv: number, u: number, v: number): number | null {
  const { U0, U1, V0, V1 } = spec;
  const x = ((u - U0) / (U1 - U0)) * (nu - 1), y = ((v - V0) / (V1 - V0)) * (nv - 1);
  if (!(x >= 0 && y >= 0 && x <= nu - 1 && y <= nv - 1)) return null;
  const i = Math.min(nu - 2, Math.floor(x)), j = Math.min(nv - 2, Math.floor(y));
  const fx = x - i, fy = y - j;
  const a = grid[j * nu + i], b = grid[j * nu + i + 1], c = grid[(j + 1) * nu + i], d = grid[(j + 1) * nu + i + 1];
  if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(d)) return null;
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/**
 * Where on this head the saved shape goes, and how much: a nose sits where
 * the face's own nose ends at the bottom (above the mouth), an ear where the
 * old ear's middle was; on a head without one, where it was on its own head.
 * The old one is flattened away where the new one does not cover it.
 * Worked out once, on the head (turned to the view) before anything changes.
 */
export interface FeaturePlan {
  view: FeatureView;
  H: number;
  ref: (u: number, v: number) => number;
  /** How much of the head at (u, v) is replaced. */
  weight(u: number, v: number): number;
  /** The new height above the head there (head heights). */
  relief(u: number, v: number): number;
}

/** The plan for a shape on this mesh, which is already turned to the view. */
export function planFeature(mesh: SculptMesh, view: FeatureView, shape: FeatureShape): FeaturePlan {
  const { spec, f } = view;
  const H = f.crown - f.chin;
  if (shape.nu !== spec.NU || shape.nv !== spec.NV) throw new FeatureError(spec.damaged);
  const ref = faceAround(mesh, view);
  const src = findFeature(shape, spec);
  if (!src) throw new FeatureError(spec.damaged);
  const relief = spec.soften ? softened(shape, spec.soften) : shape.relief;
  // The old one to its edges (a nose's wings fade out low), so none of it is left half there.
  const own = findFeature({ nu: spec.NU, nv: spec.NV, relief: readGrid(mesh, view, ref) }, spec, spec.ownLow);
  let su = 0, sv = 0;
  if (own && spec.align === 'base') sv = own.base - src.base;
  if (own && spec.align === 'centre') { su = own.centre[0] - src.centre[0]; sv = own.centre[1] - src.centre[1]; }
  const ws = (u: number, v: number) => sample(spec, src.weight, shape.nu, shape.nv, u - su, v - sv) ?? 0;
  return {
    view, H, ref,
    weight: (u, v) => Math.max(ws(u, v), own ? Math.min(1, 1.6 * (sample(spec, own.weight, spec.NU, spec.NV, u, v) ?? 0)) : 0),
    relief: (u, v) => ws(u, v) * (sample(spec, relief, shape.nu, shape.nv, u - su, v - sv) ?? 0),
  };
}

/** A grid blurred a little (sigma in grid steps), leaving out what was not seen. */
function softened(n: FeatureShape, sigma: number): Float32Array {
  const { nu, nv, relief } = n;
  const r = Math.ceil(2.5 * sigma);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2));
  const run = (src: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(src.length).fill(NaN);
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        if (Number.isNaN(src[j * nu + i])) continue;
        let sv = 0, sw = 0;
        for (let t = -r; t <= r; t++) {
          const x = i + t * dx, y = j + t * dy;
          if (x < 0 || y < 0 || x >= nu || y >= nv) continue;
          const q = src[y * nu + x];
          if (Number.isNaN(q)) continue;
          sv += k[t + r] * q;
          sw += k[t + r];
        }
        out[j * nu + i] = sv / sw;
      }
    }
    return out;
  };
  return run(run(relief, 1, 0), 0, 1);
}

/** A plan's weight at a point of the (turned) mesh. */
const weightAt = (pl: FeaturePlan, x: number, y: number) => pl.weight(uOf(pl.view, x), vOf(pl.view, y));

/**
 * Triangles on and around it that are bigger than its detail needs: these
 * get split (a few times over) before it goes on.
 */
export function coarseFeatureTriangles(mesh: SculptMesh, pl: FeaturePlan): Uint8Array | null {
  const { f } = pl.view;
  const want = pl.view.spec.detail * pl.H;
  const p = mesh.positions, idx = mesh.index, T = mesh.triangleCount;
  const marked = new Uint8Array(T);
  let any = false;
  const len = (a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  const on = (x: number, y: number) => weightAt(pl, x, y) > 0;
  for (let t = 0; t < T; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (p[a * 3 + 2] < f.z && p[b * 3 + 2] < f.z && p[c * 3 + 2] < f.z) continue;
    if (Math.max(len(a, b), len(b, c), len(c, a)) <= want) continue;
    const cx = (p[a * 3] + p[b * 3] + p[c * 3]) / 3, cy = (p[a * 3 + 1] + p[b * 3 + 1] + p[c * 3 + 1]) / 3;
    if (!on(cx, cy) && !on(p[a * 3], p[a * 3 + 1]) && !on(p[b * 3], p[b * 3 + 1]) && !on(p[c * 3], p[c * 3 + 1])) continue;
    marked[t] = 1;
    any = true;
  }
  return any ? marked : null;
}

/** Where the new shape fully takes over: points in front of the head's middle with at least half of it. */
function coreTest(pl: FeaturePlan): (p: ArrayLike<number>, v: number) => boolean {
  const { f } = pl.view;
  return (p, v) => p[v * 3 + 2] > f.z && weightAt(pl, p[v * 3], p[v * 3 + 1]) >= 0.5;
}

/**
 * The old one, taken out: its triangles go (with whatever was hidden in it:
 * nostrils, folds, the gap behind an ear, places where the surface pinched)
 * and the hole is closed with even triangles, seen from the front. These
 * are split up small before the new one goes on. Returns null if the hole
 * is not one simple loop (then it goes on over the old one as it is).
 * `map` takes each old point to its new number (-1: gone); the new points
 * come after (`count` on), each with the rim point it copies as both parents.
 */
export function clearFeature(
  mesh: SculptMesh, pl: FeaturePlan,
): { raw: RawMesh; map: Int32Array; count: number; parents: Uint32Array } | null {
  const { f } = pl.view;
  const core = coreTest(pl);
  const p = mesh.positions, idx = mesh.index, V = mesh.vertexCount, T = mesh.triangleCount;
  const isCore = new Uint8Array(V);
  for (let v = 0; v < V; v++) if (core(p, v)) isCore[v] = 1;
  const keep: number[] = [];
  let gone = 0;
  for (let t = 0; t < T; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (isCore[a] && isCore[b] && isCore[c]) gone++;
    else keep.push(a, b, c);
  }
  if (gone < 8) return null;
  // The hole's rim: edges of the triangles kept that no kept triangle has the other way round.
  const key = (a: number, b: number) => a * V + b;
  const edges = new Set<number>();
  for (let t = 0; t < keep.length; t += 3) for (let e = 0; e < 3; e++) edges.add(key(keep[t + e], keep[t + ((e + 1) % 3)]));
  const next = new Map<number, number>();
  for (let t = 0; t < keep.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = keep[t + e], b = keep[t + ((e + 1) % 3)];
      if (edges.has(key(b, a))) continue;
      if (next.has(a)) return null; // the rim touches itself
      next.set(a, b);
    }
  }
  if (next.size < 3) return null;
  const start = next.keys().next().value as number;
  const loop: number[] = [start];
  for (let v = next.get(start)!; v !== start; v = next.get(v)!) {
    if (v === undefined || loop.length > next.size) return null;
    loop.push(v);
  }
  if (loop.length !== next.size) return null; // more than one hole
  // Closed the other way round from the rim, as seen from the front: new points spread evenly over the
  // hole, joined into even triangles (or, if that fails, the rim alone, in big triangles split up later).
  const poly = loop.slice().reverse();
  const rim = poly.map((v) => [p[v * 3], p[v * 3 + 1]] as [number, number]);
  let rimLength = 0;
  for (let i = 0; i < rim.length; i++) rimLength += Math.hypot(rim[i][0] - rim[(i + 1) % rim.length][0], rim[i][1] - rim[(i + 1) % rim.length][1]);
  const filled = evenFill(rim, rimLength / rim.length);
  const fill = filled ?? (() => { const t = earClip(rim); return t ? { triangles: t, points: [] as [number, number][] } : null; })();
  if (!fill) return null;
  // New points: numbered after the old ones; each is like the nearest point on the rim.
  const extra = fill.points;
  const like = extra.map(([x, y]) => {
    let best = poly[0], d = Infinity;
    for (const v of poly) {
      const e = (p[v * 3] - x) ** 2 + (p[v * 3 + 1] - y) ** 2;
      if (e < d) { d = e; best = v; }
    }
    return best;
  });
  let rimZ = 0;
  for (const v of poly) rimZ += p[v * 3 + 2];
  rimZ /= poly.length;
  const id = (i: number) => (i < poly.length ? poly[i] : V + i - poly.length);
  for (const [i, j, k] of fill.triangles) keep.push(id(i), id(j), id(k));
  // Drop the points no triangle uses now.
  const used = new Uint8Array(V);
  for (const v of keep) if (v < V) used[v] = 1;
  const map = new Int32Array(V).fill(-1);
  let count = 0;
  for (let v = 0; v < V; v++) if (used[v]) map[v] = count++;
  const total = count + extra.length;
  const raw = mesh.copyRaw();
  const take = <A extends Float32Array | Uint8Array>(arr: A, n: number): A => {
    const out = new (arr.constructor as { new(len: number): A })(total * n);
    for (let v = 0; v < V; v++) if (map[v] >= 0) out.set(arr.subarray(v * n, v * n + n), map[v] * n);
    like.forEach((v, i) => out.set(arr.subarray(v * n, v * n + n), (count + i) * n));
    return out;
  };
  const positions = take(raw.positions, 3), base = take(raw.base!, 3);
  // Each new point where the face was (the front of the old face there), so the face around the new nose,
  // where it only partly takes over, stays as it was.
  extra.forEach(([x, y], i) => {
    const z = front(mesh, f, x, y) ?? rimZ;
    positions.set([x, y, z], (count + i) * 3);
    base.set([x, y, z], (count + i) * 3);
  });
  const parents = new Uint32Array(extra.length * 2);
  like.forEach((v, i) => { parents[i * 2] = map[v]; parents[i * 2 + 1] = map[v]; });
  return {
    raw: {
      positions, index: Uint32Array.from(keep, (v) => (v < V ? map[v] : count + v - V)),
      colors: take(raw.colors!, 3), surface: take(raw.surface!, 2), matIds: take(raw.matIds!, 1), base,
    },
    map,
    count,
    parents,
  };
}

/**
 * Fill a polygon with points about `gap` apart (on a triangle grid, away
 * from the rim) and join rim and points into even triangles (Delaunay).
 * Points are numbered after the rim's. Null if the triangles do not follow
 * the rim exactly.
 */
function evenFill(rim: [number, number][], gap: number): { triangles: [number, number, number][]; points: [number, number][] } | null {
  const n = rim.length;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of rim) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const inPoly = (x: number, y: number) => {
    let c = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = rim[i], [xj, yj] = rim[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const distRim = (x: number, y: number) => {
    let d = Infinity;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = rim[i], [bx, by] = rim[(i + 1) % n];
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return d;
  };
  const points: [number, number][] = [];
  const rowH = gap * Math.sqrt(3) / 2;
  for (let r = 0, y = y0 + rowH / 2; y < y1; r++, y += rowH) {
    for (let x = x0 + (r % 2 ? gap / 2 : 0); x < x1; x += gap) {
      if (points.length > 20000) return null;
      if (inPoly(x, y) && distRim(x, y) > 0.6 * gap) points.push([x, y]);
    }
  }
  const all = [...rim, ...points];
  const tris = delaunay(all);
  // Keep the triangles inside the rim, turned the rim's way round.
  let area = 0;
  for (let i = 0; i < n; i++) area += rim[i][0] * rim[(i + 1) % n][1] - rim[(i + 1) % n][0] * rim[i][1];
  const out: [number, number, number][] = [];
  for (const [a, b, c] of tris) {
    const cx = (all[a][0] + all[b][0] + all[c][0]) / 3, cy = (all[a][1] + all[b][1] + all[c][1]) / 3;
    if (!inPoly(cx, cy)) continue;
    const turn = (all[b][0] - all[a][0]) * (all[c][1] - all[a][1]) - (all[b][1] - all[a][1]) * (all[c][0] - all[a][0]);
    out.push(turn * area > 0 ? [a, b, c] : [a, c, b]);
  }
  // A disk: every rim edge once, the right way round, and as many triangles as a disk has.
  const edges = new Set<string>();
  for (const [a, b, c] of out) for (const [u, v] of [[a, b], [b, c], [c, a]]) edges.add(`${u},${v}`);
  for (let i = 0; i < n; i++) if (!edges.has(`${i},${(i + 1) % n}`)) return null;
  if (out.length !== 2 * points.length + n - 2) return null;
  return { triangles: out, points };
}

/** Delaunay triangles of points (Bowyer-Watson). */
function delaunay(pts: [number, number][]): [number, number, number][] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const d = Math.max(x1 - x0, y1 - y0) * 20 || 1;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const P: [number, number][] = [...pts, [cx - d, cy - d], [cx + d, cy - d], [cx, cy + d]];
  const N = pts.length;
  type Tri = { a: number; b: number; c: number; x: number; y: number; r: number };
  const make = (a: number, b: number, c: number): Tri => {
    const [ax, ay] = P[a], [bx, by] = P[b], [qx, qy] = P[c];
    const D = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by)) || 1e-30;
    const ux = ((ax * ax + ay * ay) * (by - qy) + (bx * bx + by * by) * (qy - ay) + (qx * qx + qy * qy) * (ay - by)) / D;
    const uy = ((ax * ax + ay * ay) * (qx - bx) + (bx * bx + by * by) * (ax - qx) + (qx * qx + qy * qy) * (bx - ax)) / D;
    return { a, b, c, x: ux, y: uy, r: (ax - ux) ** 2 + (ay - uy) ** 2 };
  };
  let tris: Tri[] = [make(N, N + 1, N + 2)];
  for (let i = 0; i < N; i++) {
    const [x, y] = P[i];
    const bad: Tri[] = [], good: Tri[] = [];
    for (const t of tris) ((x - t.x) ** 2 + (y - t.y) ** 2 < t.r ? bad : good).push(t);
    const count = new Map<string, [number, number, number]>();
    for (const t of bad) {
      for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
        const k = u < v ? `${u},${v}` : `${v},${u}`;
        const e = count.get(k);
        if (e) e[2]++;
        else count.set(k, [u, v, 1]);
      }
    }
    for (const [u, v, c] of count.values()) if (c === 1) good.push(make(u, v, i));
    tris = good;
  }
  return tris.filter((t) => t.a < N && t.b < N && t.c < N).map((t) => [t.a, t.b, t.c]);
}

/** Triangles filling a polygon (in its own order: its winding is kept), or null if it crosses itself. */
function earClip(pts: [number, number][]): [number, number, number][] | null {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n];
    area += x0 * y1 - x1 * y0;
  }
  const sign = Math.sign(area) || 1;
  const cross = (a: number, b: number, c: number) =>
    ((pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0])) * sign;
  const inside = (q: number, a: number, b: number, c: number) => cross(a, b, q) > 0 && cross(b, c, q) > 0 && cross(c, a, q) > 0;
  const left = pts.map((_, i) => i);
  const out: [number, number, number][] = [];
  let guard = 0;
  while (left.length > 3) {
    if (++guard > n * n) return null;
    let best = -1, bestScore = -Infinity;
    for (let i = 0; i < left.length; i++) {
      const a = left[(i + left.length - 1) % left.length], b = left[i], c = left[(i + 1) % left.length];
      if (cross(a, b, c) <= 0) continue;
      if (left.some((q) => q !== a && q !== b && q !== c && inside(q, a, b, c))) continue;
      // The roundest ear first: fewer slivers.
      const la = Math.hypot(pts[b][0] - pts[a][0], pts[b][1] - pts[a][1]);
      const lb = Math.hypot(pts[c][0] - pts[b][0], pts[c][1] - pts[b][1]);
      const lc = Math.hypot(pts[a][0] - pts[c][0], pts[a][1] - pts[c][1]);
      const score = cross(a, b, c) / (la * la + lb * lb + lc * lc);
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) return null;
    const a = left[(best + left.length - 1) % left.length], b = left[best], c = left[(best + 1) % left.length];
    out.push([a, b, c]);
    left.splice(best, 1);
  }
  out.push([left[0], left[1], left[2]]);
  return out;
}

/**
 * Clay's surface sometimes has two sheets touching along an edge (where the
 * surface nearly pinched when it was built, as under the nose). Laid out
 * flat, such a pinch would fold. Here each point where sheets touch, on and
 * around the nose, gets one copy per sheet, in the same place: the sheets
 * still touch but no longer share points. Returns null if there is none.
 * New points come after the old ones, each with its original as both
 * "parents" (as after subdivide).
 */
export function unpinchFeature(mesh: SculptMesh, pl: FeaturePlan): RawMesh | null {
  const { f } = pl.view;
  const p = mesh.positions, idx = mesh.index, V = mesh.vertexCount, T = mesh.triangleCount;
  const near = (v: number) => p[v * 3 + 2] > f.z && weightAt(pl, p[v * 3], p[v * 3 + 1]) > 0;
  const count = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * V + b : b * V + a);
  for (let t = 0; t < T; t++) {
    for (let e = 0; e < 3; e++) {
      const k = key(idx[t * 3 + e], idx[t * 3 + ((e + 1) % 3)]);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  const pinched = new Set<number>();
  for (const [k, c] of count) {
    if (c <= 2) continue;
    const a = Math.floor(k / V), b = k % V;
    if (near(a)) pinched.add(a);
    if (near(b)) pinched.add(b);
  }
  if (!pinched.size) return null;
  const around = new Map<number, number[]>();
  for (const v of pinched) around.set(v, []);
  for (let t = 0; t < T; t++) for (let e = 0; e < 3; e++) around.get(idx[t * 3 + e])?.push(t);
  const index = idx.slice();
  const copies: number[] = [];
  for (const [v, ts] of around) {
    // The triangles around v, joined where they share an edge only they two share: one group per sheet.
    const group = ts.map((_, i) => i);
    const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])));
    for (let i = 0; i < ts.length; i++) {
      for (let j = i + 1; j < ts.length; j++) {
        const ti = [idx[ts[i] * 3], idx[ts[i] * 3 + 1], idx[ts[i] * 3 + 2]];
        const tj = [idx[ts[j] * 3], idx[ts[j] * 3 + 1], idx[ts[j] * 3 + 2]];
        const shared = ti.find((w) => w !== v && tj.includes(w));
        if (shared !== undefined && count.get(key(v, shared)) === 2) group[find(i)] = find(j);
      }
    }
    const roots = [...new Set(ts.map((_, i) => find(i)))];
    roots.slice(1).forEach((r) => {
      const copy = V + copies.length;
      copies.push(v);
      ts.forEach((t, i) => {
        if (find(i) !== r) return;
        for (let e = 0; e < 3; e++) if (index[t * 3 + e] === v) index[t * 3 + e] = copy;
      });
    });
  }
  if (!copies.length) return null;
  const raw = mesh.copyRaw();
  const grow = <A extends Float32Array | Uint8Array>(arr: A, n: number, make: (len: number) => A): A => {
    const out = make((V + copies.length) * n);
    out.set(arr);
    copies.forEach((v, i) => out.set(arr.subarray(v * n, v * n + n), (V + i) * n));
    return out;
  };
  const f32 = (len: number) => new Float32Array(len);
  const parents = new Uint32Array(copies.length * 2);
  copies.forEach((v, i) => { parents[i * 2] = v; parents[i * 2 + 1] = v; });
  return {
    positions: grow(raw.positions, 3, f32),
    index,
    colors: grow(raw.colors!, 3, f32),
    surface: grow(raw.surface!, 2, f32),
    matIds: grow(raw.matIds!, 1, (len) => new Uint8Array(len)),
    base: grow(raw.base!, 3, f32),
    parents,
  };
}

/**
 * Put the saved shape on the (turned) head: every point in front of the
 * head's middle is moved out or in with the head in front of it, so the head
 * takes the saved shape where it goes and stays as it was around it.
 * Returns the new mesh and the points that make it up now.
 */
export function placeFeature(mesh: SculptMesh, pl: FeaturePlan): { raw: RawMesh; mask: Uint8Array } {
  const { view, H, ref, weight, relief } = pl;
  const { f } = view;
  const raw = mesh.copyRaw();
  const p = raw.positions, base = raw.base ?? null;
  const V = mesh.vertexCount;
  const mask = new Uint8Array(V);
  /** Points on the front that moved: these are evened out after. */
  const even = new Uint8Array(V);
  const want = (x: number, y: number, at: number) => {
    const u = uOf(view, x), up = vOf(view, y);
    return at + weight(u, up) * (ref(u, up) + relief(u, up) * H - at);
  };
  const wAt = (x: number, y: number) => weightAt(pl, x, y);
  const move = (v: number, x: number, y: number, z: number) => {
    if (base) {
      base[v * 3] += x - p[v * 3];
      base[v * 3 + 1] += y - p[v * 3 + 1];
      base[v * 3 + 2] += z - p[v * 3 + 2];
    }
    p[v * 3] = x;
    p[v * 3 + 1] = y;
    p[v * 3 + 2] = z;
  };

  // Where the new one takes over (core), the old one is laid out flat first: each point goes to the
  // middle of its neighbours, seen from the front, with the head around held still. Nostrils and the
  // folds under the old wings unfold, and every point then sits on the new shape.
  const core: number[] = [];
  const isCore = new Uint8Array(V);
  const inCore = coreTest(pl);
  for (let v = 0; v < V; v++) if (inCore(p, v)) { core.push(v); isCore[v] = 1; }
  if (core.length < 20) throw new FeatureError(view.spec.nowhere);
  const nb = neighbours(mesh.index, core);
  const xy = new Float32Array(V * 2);
  for (let v = 0; v < V; v++) { xy[v * 2] = p[v * 3]; xy[v * 2 + 1] = p[v * 3 + 1]; }
  for (let pass = 0; pass < 4000; pass++) {
    let most = 0;
    for (const v of core) {
      let sx = 0, sy = 0, c = 0;
      for (const o of nb.get(v)!) { sx += xy[o * 2]; sy += xy[o * 2 + 1]; c++; }
      const dx = sx / c - xy[v * 2], dy = sy / c - xy[v * 2 + 1];
      xy[v * 2] += 1.8 * dx;
      xy[v * 2 + 1] += 1.8 * dy;
      most = Math.max(most, Math.abs(dx), Math.abs(dy));
    }
    if (most < 1e-6 * H) break;
  }
  for (const v of core) {
    const x = xy[v * 2], y = xy[v * 2 + 1];
    const at = front(mesh, f, x, y);
    if (at === null) continue;
    move(v, x, y, want(x, y, at));
    mask[v] = 1;
    even[v] = 1;
  }
  // Around it, the head moves out or in with the front, as little as it fades.
  for (let v = 0; v < V; v++) {
    if (isCore[v]) continue;
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    if (z < f.z) continue;
    const w = wAt(x, y);
    if (w <= 0) continue;
    const at = front(mesh, f, x, y);
    if (at === null) continue;
    move(v, x, y, z + want(x, y, at) - at);
    if (w > 0.3) mask[v] = 1;
    if (w > 0.02 && Math.abs(z - at) < 0.004 * H) even[v] = 1;
  }
  evenOut(mesh, view, p, base, even, want);
  return { raw, mask };
}

/** Neighbours of some points (by the triangles). */
function neighbours(index: Uint32Array, list: number[]): Map<number, Set<number>> {
  const nb = new Map<number, Set<number>>();
  for (const v of list) nb.set(v, new Set());
  for (let t = 0; t < index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = index[t + e], b = index[t + ((e + 1) % 3)];
      nb.get(a)?.add(b);
      nb.get(b)?.add(a);
    }
  }
  return nb;
}

/**
 * Moved only forward or back, points pile up on the top of a steep nose and
 * leave its sides with long, jagged triangles. Here each moved point on the
 * front of the face takes a few steps towards the middle of its neighbours
 * and is put back on the new face, so the points spread down the sides.
 */
function evenOut(
  mesh: SculptMesh, w: FeatureView, p: Float32Array, base: Float32Array | null, even: Uint8Array,
  want: (x: number, y: number, at: number) => number,
): void {
  // The new front of the face, as a fine grid of triangles to put points back on.
  const { f, spec: { U0, U1, V0, V1, NU, NV } } = w;
  const H = f.crown - f.chin;
  const gu = 2 * NU - 1, gv = 2 * NV - 1;
  const pos = new Float32Array(gu * gv * 3);
  const ok = new Uint8Array(gu * gv);
  for (let j = 0; j < gv; j++) {
    for (let i = 0; i < gu; i++) {
      const x = toX(w, U0 + ((U1 - U0) * i) / (gu - 1)), y = toY(w, V0 + ((V1 - V0) * j) / (gv - 1));
      const at = front(mesh, f, x, y);
      const k = j * gu + i;
      pos.set([x, y, at === null ? f.z : want(x, y, at)], k * 3);
      ok[k] = at === null ? 0 : 1;
    }
  }
  const tri: number[] = [];
  for (let j = 0; j + 1 < gv; j++) {
    for (let i = 0; i + 1 < gu; i++) {
      const a = j * gu + i, b = a + 1, c = a + gu, d = c + 1;
      if (ok[a] && ok[b] && ok[d]) tri.push(a, b, d);
      if (ok[a] && ok[d] && ok[c]) tri.push(a, d, c);
    }
  }
  if (!tri.length) return;
  const face = new SculptMeshClass({ positions: pos, index: Uint32Array.from(tri) });

  // Neighbours of the points that move.
  const V = mesh.vertexCount, idx = mesh.index;
  const list: number[] = [];
  for (let v = 0; v < V; v++) if (even[v]) list.push(v);
  const nb = neighbours(idx, list);
  const at = new THREE.Vector3();
  const next = new Float32Array(list.length * 3);
  const reach = 0.03 * H;
  for (let pass = 0; pass < 30; pass++) {
    list.forEach((v, n) => {
      let sx = 0, sy = 0, sz = 0, c = 0;
      for (const o of nb.get(v)!) { sx += p[o * 3]; sy += p[o * 3 + 1]; sz += p[o * 3 + 2]; c++; }
      const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
      next.set(c ? [x + 0.5 * (sx / c - x), y + 0.5 * (sy / c - y), z + 0.5 * (sz / c - z)] : [x, y, z], n * 3);
    });
    list.forEach((v, n) => {
      at.set(next[n * 3], next[n * 3 + 1], next[n * 3 + 2]);
      const hit = face.closestPoint(at);
      if (!hit || hit.point.distanceTo(at) > reach) return;
      for (let i = 0; i < 3; i++) {
        const by = hit.point.getComponent(i) - p[v * 3 + i];
        p[v * 3 + i] += by;
        if (base) base[v * 3 + i] += by;
      }
    });
  }
  face.dispose();
}

/** Pack a shape for a saved part: its grid as base64. */
export function packFeature(n: FeatureShape): string {
  const head = new Uint32Array([n.nu, n.nv]);
  const bytes = new Uint8Array(8 + n.relief.byteLength);
  bytes.set(new Uint8Array(head.buffer), 0);
  bytes.set(new Uint8Array(n.relief.buffer, n.relief.byteOffset, n.relief.byteLength), 8);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unpackFeature(text: string, kind: FeatureKind): FeatureShape {
  const { damaged, NU, NV } = SPECS[kind];
  let bytes: Uint8Array;
  try {
    const s = atob(text);
    bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  } catch {
    throw new FeatureError(damaged);
  }
  if (bytes.length < 8) throw new FeatureError(damaged);
  const head = new Uint32Array(bytes.slice(0, 8).buffer);
  const nu = head[0], nv = head[1];
  if (nu !== NU || nv !== NV || bytes.length !== 8 + nu * nv * 4) throw new FeatureError(damaged);
  return { nu, nv, relief: new Float32Array(bytes.slice(8).buffer) };
}

/** Around a nose on a face, or an ear on its side of the head, for a close picture of it. */
export function featureBox(mesh: SculptMesh, rig: Rig | null, head: Uint8Array | null, kind: FeatureKind, side: FeatureSide = 'left'): THREE.Box3 {
  const f = headFrame(mesh, rig, head);
  const H = f.crown - f.chin;
  if (kind === 'nose') {
    return new THREE.Box3(
      new THREE.Vector3(f.x - 0.16 * f.width, f.chin + 0.2 * H, f.front - 0.3 * H),
      new THREE.Vector3(f.x + 0.16 * f.width, f.chin + 0.6 * H, f.front),
    );
  }
  const s = side === 'left' ? 1 : -1, D = f.front - f.back;
  const out = f.x + s * (f.width / 2 + 0.08 * H), mid = f.x + s * 0.2 * f.width;
  return new THREE.Box3(
    new THREE.Vector3(Math.min(out, mid), f.chin + 0.2 * H, f.z - 0.4 * D),
    new THREE.Vector3(Math.max(out, mid), f.chin + 0.72 * H, f.z + 0.2 * D),
  );
}
