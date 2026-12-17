import type { RawMesh } from './mesh/baseMeshes';
import { CLAY_LINEAR, CLAY_ROUGHNESS, type SculptMesh } from './mesh/SculptMesh';
import { surfaceNets } from './mesh/surfaceNets';
import { headFrame } from './proportions';
import { boneIndex, jointOf, type Rig } from './rig';
import type { Vec3 } from './types';

/**
 * Body parts: ready-made starting models for a head and a hand, put on a
 * figure where its own head or hand was. The old part is cut away at the
 * neck or the wrist and the hole is closed; the new part's neck or wrist
 * reaches a little way into the body, so the join is hidden. Parts are built
 * from rounded shapes blended together (like the figure itself), in the
 * classic proportions the Proportions guides show.
 */

export type PartKind = 'head' | 'hand';
export type HeadStyle = 'realistic' | 'cartoon';
export type HandStyle = 'relaxed' | 'open';
export type HandSide = 'left' | 'right' | 'both';

export const PART_STYLES: { head: Record<HeadStyle, { label: string; hint: string }>; hand: Record<HandStyle, { label: string; hint: string }> } = {
  head: {
    realistic: {
      label: 'Realistic head',
      hint: 'Adult proportions: eyes halfway down, the face in thirds, ears from brow to nose. Eye sockets, eyeballs, nose, lips, ears and a jaw line.',
    },
    cartoon: {
      label: 'Cartoon head',
      hint: 'A big skull with big eyes set low and wide, a small nose and mouth, round cheeks.',
    },
  },
  hand: {
    relaxed: { label: 'Relaxed hand', hint: 'Fingers gently curled, as a hand rests. Five fingers with knuckles, the thumb on the front.' },
    open: { label: 'Open hand', hint: 'Fingers straight and spread a little: easy to sculpt between them.' },
  },
};

export function isPartKind(v: unknown): v is PartKind {
  return v === 'head' || v === 'hand';
}
export function isHeadStyle(v: unknown): v is HeadStyle {
  return v === 'realistic' || v === 'cartoon';
}
export function isHandStyle(v: unknown): v is HandStyle {
  return v === 'relaxed' || v === 'open';
}
export function isHandSide(v: unknown): v is HandSide {
  return v === 'left' || v === 'right' || v === 'both';
}

/** The region names parts get, so Close-up and the paint tools can pick them. */
export const PART_REGIONS = { head: 'head', left: 'left_hand', right: 'right_hand' } as const;

/** Why a part cannot be put on, in words for the person. */
export class PartError extends Error {}

// ---- shapes ---------------------------------------------------------------

type P = readonly number[];

function sphere(x: number, y: number, z: number, c: P, r: number): number {
  return Math.hypot(x - c[0], y - c[1], z - c[2]) - r;
}

/** Distance to an ellipsoid (a good estimate, exact on its surface). */
function ellipsoid(x: number, y: number, z: number, c: P, r: P): number {
  const dx = x - c[0], dy = y - c[1], dz = z - c[2];
  const k0 = Math.hypot(dx / r[0], dy / r[1], dz / r[2]);
  const k1 = Math.hypot(dx / (r[0] * r[0]), dy / (r[1] * r[1]), dz / (r[2] * r[2]));
  return k1 === 0 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
}

function capsule(x: number, y: number, z: number, a: P, b: P, r: number): number {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const t = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz || 1)));
  return Math.hypot(pax - bax * t, pay - bay * t, paz - baz * t) - r;
}

/** A capsule that is thicker at one end (radius ra at a, rb at b). */
function roundCone(x: number, y: number, z: number, a: P, b: P, ra: number, rb: number): number {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const l2 = bx * bx + by * by + bz * bz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const px = x - a[0], py = y - a[1], pz = z - a[2];
  const yy = px * bx + py * by + pz * bz;
  const zz = yy - l2;
  const qx = px * l2 - bx * yy, qy = py * l2 - by * yy, qz = pz * l2 - bz * yy;
  const x2 = qx * qx + qy * qy + qz * qz;
  const y2 = yy * yy * l2;
  const z2 = zz * zz * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - ra;
}

function roundBox(x: number, y: number, z: number, c: P, half: P, r: number): number {
  const qx = Math.abs(x - c[0]) - half[0] + r, qy = Math.abs(y - c[1]) - half[1] + r, qz = Math.abs(z - c[2]) - half[2] + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

/** Smooth union: shapes blend into each other like clay. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
/** Smooth cut: take b away from a with a soft edge. */
function scut(a: number, b: number, k: number): number {
  return -smin(-a, b, k);
}

// ---- head -----------------------------------------------------------------

interface HeadShape {
  cranium: [P, P]; face: [P, P]; lowerFace: [P, P]; jaw: [P, P, number]; chin: [P, number]; cheek: [P, number];
  brow: [P, P, number]; socket: [P, number]; eye: [P, number];
  nose: [P, P, number, number]; wing: [P, number];
  upperLip: [P, P, number]; lowerLip: [P, P, number]; mouth: [P, P, number];
  ear: [P, P, number, number];
}

/**
 * Heads in head heights: chin at y = 0, crown at y = 1, the middle of the head
 * at z = 0, facing +z. Realistic: eyes at 1/2, brow at 4/7, the bottom of the
 * nose at 2/7, the mouth a third of the way from nose to chin, five eye-widths
 * across, ears from the brow line to the bottom of the nose.
 */
const HEADS: Record<HeadStyle, HeadShape> = {
  realistic: {
    cranium: [[0, 0.6, -0.05], [0.33, 0.4, 0.42]],
    face: [[0, 0.42, 0.08], [0.315, 0.2, 0.28]],
    lowerFace: [[0, 0.25, 0.08], [0.27, 0.19, 0.26]],
    jaw: [[0.27, 0.24, -0.06], [0.09, 0.06, 0.23], 0.07],
    chin: [[0, 0.08, 0.27], 0.08],
    cheek: [[0.2, 0.4, 0.21], 0.075],
    brow: [[0, 0.585, 0.33], [0.19, 0.58, 0.28], 0.045],
    socket: [[0.135, 0.5, 0.38], 0.08],
    eye: [[0.135, 0.5, 0.275], 0.065],
    nose: [[0, 0.5, 0.36], [0, 0.33, 0.45], 0.03, 0.04],
    wing: [[0.045, 0.31, 0.39], 0.035],
    upperLip: [[0, 0.225, 0.35], [0.085, 0.215, 0.32], 0.026],
    lowerLip: [[0, 0.17, 0.335], [0.075, 0.18, 0.31], 0.029],
    mouth: [[0, 0.198, 0.39], [0.1, 0.2, 0.33], 0.011],
    ear: [[0.32, 0.43, -0.07], [0.035, 0.14, 0.075], 0.26, 0.045],
  },
  cartoon: {
    cranium: [[0, 0.6, -0.03], [0.42, 0.42, 0.44]],
    face: [[0, 0.36, 0.08], [0.34, 0.2, 0.3]],
    lowerFace: [[0, 0.24, 0.08], [0.3, 0.2, 0.28]],
    jaw: [[0.3, 0.25, -0.02], [0.1, 0.1, 0.2], 0.1],
    chin: [[0, 0.11, 0.2], 0.11],
    cheek: [[0.22, 0.3, 0.2], 0.12],
    brow: [[0, 0.56, 0.38], [0.2, 0.57, 0.33], 0.03],
    socket: [[0.17, 0.43, 0.42], 0.1],
    eye: [[0.17, 0.43, 0.3], 0.11],
    nose: [[0, 0.42, 0.4], [0, 0.33, 0.46], 0.02, 0.045],
    wing: [[0.035, 0.31, 0.42], 0.03],
    upperLip: [[0, 0.215, 0.4], [0.06, 0.21, 0.37], 0.02],
    lowerLip: [[0, 0.18, 0.39], [0.05, 0.185, 0.36], 0.022],
    mouth: [[0, 0.198, 0.43], [0.07, 0.2, 0.38], 0.01],
    ear: [[0.42, 0.42, -0.02], [0.04, 0.12, 0.09], 0.15, 0.05],
  },
};

interface Neck {
  /** Where the body is cut, in head heights below the chin (negative). */
  cut: number;
  /** Middle of the neck, z. */
  z: number;
  /** Radius of the body's neck at the cut. */
  r: number;
}

function headField(style: HeadStyle, neck: Neck) {
  const s = HEADS[style];
  const [earC, earR, tilt, bowl] = s.ear;
  const cos = Math.cos(tilt), sin = Math.sin(tilt);
  return (x: number, y: number, z: number): number => {
    const ax = Math.abs(x); // mirror-symmetric by construction
    let d = ellipsoid(ax, y, z, s.cranium[0], s.cranium[1]);
    d = smin(d, ellipsoid(ax, y, z, s.face[0], s.face[1]), 0.1);
    d = smin(d, ellipsoid(ax, y, z, s.lowerFace[0], s.lowerFace[1]), 0.1);
    d = smin(d, capsule(ax, y, z, s.jaw[0], s.jaw[1], s.jaw[2]), 0.1);
    d = smin(d, sphere(ax, y, z, s.chin[0], s.chin[1]), 0.06);
    d = smin(d, sphere(ax, y, z, s.cheek[0], s.cheek[1]), 0.08);
    d = smin(d, capsule(ax, y, z, s.brow[0], s.brow[1], s.brow[2]), 0.05);
    d = scut(d, sphere(ax, y, z, s.socket[0], s.socket[1]), 0.04);
    d = Math.min(d, sphere(ax, y, z, s.eye[0], s.eye[1]));
    let n = roundCone(ax, y, z, s.nose[0], s.nose[1], s.nose[2], s.nose[3]);
    n = smin(n, sphere(ax, y, z, s.wing[0], s.wing[1]), 0.03);
    d = smin(d, n, 0.04);
    d = smin(d, capsule(ax, y, z, s.upperLip[0], s.upperLip[1], s.upperLip[2]), 0.025);
    d = smin(d, capsule(ax, y, z, s.lowerLip[0], s.lowerLip[1], s.lowerLip[2]), 0.025);
    d = scut(d, capsule(ax, y, z, s.mouth[0], s.mouth[1], s.mouth[2]), 0.012);
    // The ear, tilted back, with a bowl in it.
    const dy = y - earC[1], dz = z - earC[2];
    let ear = ellipsoid(ax, dy * cos + dz * sin, -dy * sin + dz * cos, [earC[0], 0, 0], earR);
    ear = scut(ear, sphere(ax, y, z, [earC[0] + earR[0] * 0.9, earC[1] - 0.01, earC[2] + 0.01], bowl), 0.02);
    d = smin(d, ear, 0.03);
    // The neck: as wide as the body's at the cut, narrowing below it so it sinks into the body.
    const top = [0, 0.25, neck.z - 0.02];
    const cut = [0, neck.cut, neck.z];
    const nk = Math.min(capsule(ax, y, z, cut, top, neck.r * 1.03), roundCone(ax, y, z, [0, neck.cut - 0.3, neck.z], cut, neck.r * 0.8, neck.r * 1.03));
    return smin(d, nk, 0.1);
  };
}

// ---- hand -----------------------------------------------------------------

/**
 * A left hand in hand lengths: the wrist at the origin, the fingers along +x,
 * the back of the hand up (+y), the thumb to the front (+z), as a figure in a
 * T-pose holds it. The middle finger's tip is at about x = 1.
 */
function handField(style: HandStyle, wristR: number) {
  const curl = style === 'relaxed' ? 0.28 : 0.05;
  const spread = style === 'open' ? 1.8 : 1;
  const fingers = [
    { z: 0.17, x: 0.46, len: 0.43, a: 0.07, r: 1 },
    { z: 0.057, x: 0.48, len: 0.5, a: 0.02, r: 1 },
    { z: -0.057, x: 0.465, len: 0.47, a: -0.05, r: 0.95 },
    { z: -0.168, x: 0.43, len: 0.37, a: -0.12, r: 0.86 },
  ];
  const SEG = [0.45, 0.3, 0.25];
  const RAD = [0.04, 0.036, 0.032];
  // Each finger: four points (knuckle, two joints, tip) and their radii.
  const chains = fingers.map((f) => {
    const pts: number[][] = [[f.x, 0.005, f.z]];
    const a = f.a * spread;
    for (let i = 0; i < 3; i++) {
      const c = curl * (0.5 + i);
      const prev = pts[i];
      const l = f.len * SEG[i];
      pts.push([prev[0] + l * Math.cos(a) * Math.cos(c), prev[1] - l * Math.sin(c), prev[2] + l * Math.sin(a) * Math.cos(c)]);
    }
    return { pts, r: [...RAD, RAD[2] * 0.9].map((v) => v * f.r) };
  });
  const thumb = style === 'relaxed'
    ? [[0.08, -0.03, 0.16], [0.27, -0.06, 0.29], [0.39, -0.09, 0.35], [0.48, -0.12, 0.37]]
    : [[0.08, -0.02, 0.17], [0.25, -0.03, 0.33], [0.34, -0.04, 0.45], [0.41, -0.045, 0.54]];
  const thumbR = [0.06, 0.05, 0.045, 0.039];
  return (x: number, y: number, z: number): number => {
    let palm = roundBox(x, y, z, [0.25, 0, 0], [0.21, 0.045, 0.2], 0.035);
    palm = smin(palm, ellipsoid(x, y, z, [0.17, -0.05, 0.13], [0.13, 0.06, 0.09]), 0.04); // thumb muscle
    palm = smin(palm, ellipsoid(x, y, z, [0.22, -0.035, -0.15], [0.15, 0.05, 0.06]), 0.04); // little-finger side
    let fd = Infinity;
    for (const c of chains) {
      for (let i = 0; i < 3; i++) fd = Math.min(fd, roundCone(x, y, z, c.pts[i], c.pts[i + 1], c.r[i], c.r[i + 1]));
    }
    let d = smin(palm, fd, 0.035);
    let td = Infinity;
    for (let i = 0; i < 3; i++) td = Math.min(td, roundCone(x, y, z, thumb[i], thumb[i + 1], thumbR[i], thumbR[i + 1]));
    d = smin(d, td, 0.05);
    // The wrist: as wide as the arm at the cut, narrowing into the forearm.
    const wrist = Math.min(
      capsule(x, y, z, [0, 0, 0], [0.08, 0, 0], wristR * 1.03),
      roundCone(x, y, z, [-0.32, 0, 0], [0, 0, 0], wristR * 0.8, wristR * 1.03),
    );
    return smin(d, wrist, 0.12);
  };
}

/** Mesh a field inside a box (any box: the grid is moved to sit around it). */
function meshField(field: (x: number, y: number, z: number) => number, min: Vec3, max: Vec3, cell: number, symmetric: boolean): RawMesh {
  const ox = symmetric ? 0 : (min[0] + max[0]) / 2, oz = (min[2] + max[2]) / 2;
  const raw = surfaceNets((x, y, z) => field(x + ox, y, z + oz), [min[0] - ox, min[1], min[2] - oz], [max[0] - ox, max[1], max[2] - oz], cell, symmetric);
  const p = raw.positions;
  for (let i = 0; i < p.length; i += 3) {
    p[i] += ox;
    p[i + 2] += oz;
  }
  return raw;
}

// ---- where parts go -------------------------------------------------------

export interface HeadSlot {
  chin: number;
  height: number;
  z: number;
  cutY: number;
  /** Which points of the model belong to the old head. */
  inSlot: (p: Float32Array, v: number) => boolean;
}

/** Where a head goes: the figure's head, found from the Head bone or the neck. */
export function headSlot(mesh: SculptMesh, rig: Rig | null): HeadSlot {
  const f = headFrame(mesh, rig);
  if (f.source === 'whole') throw new PartError('A head goes on a figure with a neck. Start from New shape → Figure.');
  const height = f.crown - f.chin;
  const cutY = f.chin - 0.12 * height;
  const reach = Math.max(f.width, 0.7 * height) * 0.9;
  return {
    chin: f.chin,
    height,
    z: (f.front + f.back) / 2,
    cutY,
    inSlot: (p, v) => p[v * 3 + 1] > cutY && Math.abs(p[v * 3]) < reach,
  };
}

export interface HandSlot {
  /** The middle of the wrist. */
  wrist: Vec3;
  /** Along the arm, towards the fingers. */
  dir: Vec3;
  /** Hand length (wrist to the tip of the middle finger). */
  length: number;
  side: 'left' | 'right';
  inSlot: (p: Float32Array, v: number) => boolean;
}

const norm = (v: number[]): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

function handSlotFrom(wrist: Vec3, dir: Vec3, length: number, side: 'left' | 'right'): HandSlot {
  const s = side === 'left' ? 1 : -1;
  const reach = length * 1.6;
  return {
    wrist, dir, length, side,
    inSlot: (p, v) => {
      const x = p[v * 3] - wrist[0], y = p[v * 3 + 1] - wrist[1], z = p[v * 3 + 2] - wrist[2];
      return p[v * 3] * s > 0 && x * dir[0] + y * dir[1] + z * dir[2] > 0 && x * x + y * y + z * z < reach * reach;
    },
  };
}

/** Where a hand goes: at the wrist, from the arm bones, or (no bones) at the end of a T-pose arm. */
export function handSlot(mesh: SculptMesh, rig: Rig | null, side: 'left' | 'right'): HandSlot {
  const box = mesh.bounds();
  const height = box.max.y - box.min.y;
  const k = height / 1.75;
  const length = 0.107 * height;
  const s = side === 'left' ? 1 : -1;
  const p = mesh.positions, V = mesh.vertexCount;
  const prefix = side === 'left' ? 'Left' : 'Right';
  const hand = rig && rig.template === 'human' ? boneIndex(rig, `${prefix}Hand`) : -1;
  const lower = rig && rig.template === 'human' ? boneIndex(rig, `${prefix}LowerArm`) : -1;
  let wrist: Vec3, dir: Vec3;
  if (hand >= 0 && lower >= 0) {
    wrist = jointOf(rig!, hand);
    const e = jointOf(rig!, lower);
    dir = norm([wrist[0] - e[0], wrist[1] - e[1], wrist[2] - e[2]]);
  } else {
    if (headFrame(mesh, null).source === 'whole') throw new PartError('Hands go on a figure: start from New shape → Figure, or add bones (Bones → Human).');
    let tip = 0;
    for (let v = 0; v < V; v++) tip = Math.max(tip, p[v * 3] * s);
    if (tip < 0.3 * height) {
      throw new PartError('Clay cannot find the hands. Hold the arms out (a T-pose), or add bones first: Bones → Human.');
    }
    wrist = [s * (tip - 0.12 * k), 0, 0];
    dir = [s, 0, 0];
    // The arm's height and depth at the wrist.
    let n = 0, cy = 0, cz = 0;
    for (let v = 0; v < V; v++) {
      const ax = p[v * 3] * s;
      if (ax > tip - 0.15 * k && ax < tip - 0.12 * k) { cy += p[v * 3 + 1]; cz += p[v * 3 + 2]; n++; }
    }
    if (!n) throw new PartError('Clay cannot find the wrist. Add bones first: Bones → Human.');
    wrist[1] = cy / n;
    wrist[2] = cz / n;
  }
  // Centre the wrist on the arm itself (bones may sit a little off it).
  let n = 0;
  const c = [0, 0, 0];
  for (let v = 0; v < V; v++) {
    const x = p[v * 3] - wrist[0], y = p[v * 3 + 1] - wrist[1], z = p[v * 3 + 2] - wrist[2];
    const t = x * dir[0] + y * dir[1] + z * dir[2];
    if (p[v * 3] * s > 0 && Math.abs(t) < 0.012 * k && x * x + y * y + z * z < (0.09 * k) ** 2) {
      c[0] += p[v * 3]; c[1] += p[v * 3 + 1]; c[2] += p[v * 3 + 2]; n++;
    }
  }
  if (n) wrist = [c[0] / n, c[1] / n, c[2] / n];
  return handSlotFrom(wrist, dir, length, side);
}

/** The same slot on the other side of the body (exactly mirrored, so mirrored sculpting stays exact). */
export function mirrorSlot(slot: HandSlot): HandSlot {
  return handSlotFrom([-slot.wrist[0], slot.wrist[1], slot.wrist[2]], [-slot.dir[0], slot.dir[1], slot.dir[2]], slot.length, slot.side === 'left' ? 'right' : 'left');
}

// ---- cutting the old part away -------------------------------------------

/** Connected pieces of a mesh: a piece number per vertex. */
function pieces(index: Uint32Array, V: number): Int32Array {
  const parent = new Int32Array(V);
  for (let v = 0; v < V; v++) parent[v] = v;
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = find(index[t]);
    parent[find(index[t + 1])] = a;
    parent[find(index[t + 2])] = a;
  }
  const out = new Int32Array(V);
  for (let v = 0; v < V; v++) out[v] = find(v);
  return out;
}

export interface Cut {
  raw: RawMesh;
  /** New number of each old point, or -1 if it was cut away. */
  map: Int32Array;
  /** Points added to close the holes (they come right after the kept points). */
  caps: number;
}

/**
 * Cut away the points in a slot: whole pieces that are mostly in it (an
 * earlier part), and the triangles of other pieces that reach into it. Each
 * hole this leaves is closed with a fan, so the model stays watertight.
 */
export function cutAway(raw: RawMesh, inSlot: (p: Float32Array, v: number) => boolean): Cut {
  const p = raw.positions, index = raw.index;
  const V = p.length / 3;
  const piece = pieces(index, V);
  const total = new Map<number, number>(), inside = new Map<number, number>();
  const marked = new Uint8Array(V);
  for (let v = 0; v < V; v++) {
    total.set(piece[v], (total.get(piece[v]) ?? 0) + 1);
    if (inSlot(p, v)) {
      marked[v] = 1;
      inside.set(piece[v], (inside.get(piece[v]) ?? 0) + 1);
    }
  }
  for (let v = 0; v < V; v++) if ((inside.get(piece[v]) ?? 0) > 0.5 * total.get(piece[v])!) marked[v] = 1;

  // Keep triangles with no marked corner; remember the edges of the ones cut.
  const kept: number[] = [];
  const cutEdges = new Set<number>();
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (marked[a] || marked[b] || marked[c]) {
      cutEdges.add(a * V + b).add(b * V + c).add(c * V + a);
    } else {
      kept.push(a, b, c);
    }
  }
  // Edges of kept triangles whose other side was cut: the rims of the holes.
  const rim: [number, number][] = [];
  for (let t = 0; t < kept.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = kept[t + k], b = kept[t + ((k + 1) % 3)];
      if (cutEdges.has(b * V + a)) rim.push([a, b]);
    }
  }
  // Group rim edges into holes.
  const parent = new Map<number, number>();
  const find = (v: number): number => {
    let r = v;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(v, r);
    return r;
  };
  for (const [a, b] of rim) {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    parent.set(find(a), find(b));
  }
  const holes = new Map<number, number[]>();
  for (const v of parent.keys()) {
    const r = find(v);
    if (!holes.has(r)) holes.set(r, []);
    holes.get(r)!.push(v);
  }

  // Number the kept points.
  const map = new Int32Array(V).fill(-1);
  let n = 0;
  for (const v of kept) if (map[v] < 0) map[v] = n++;
  const caps = holes.size;
  const N = n + caps;
  const positions = new Float32Array(N * 3), base = new Float32Array(N * 3), colors = new Float32Array(N * 3);
  const surface = new Float32Array(N * 2), matIds = new Uint8Array(N);
  for (let v = 0; v < V; v++) {
    const m = map[v];
    if (m < 0) continue;
    for (let k = 0; k < 3; k++) {
      positions[m * 3 + k] = p[v * 3 + k];
      base[m * 3 + k] = raw.base ? raw.base[v * 3 + k] : p[v * 3 + k];
      colors[m * 3 + k] = raw.colors ? raw.colors[v * 3 + k] : CLAY_LINEAR[k];
    }
    surface[m * 2] = raw.surface ? raw.surface[v * 2] : CLAY_ROUGHNESS;
    surface[m * 2 + 1] = raw.surface ? raw.surface[v * 2 + 1] : 0;
    matIds[m] = raw.matIds ? raw.matIds[v] : 0;
  }
  const out: number[] = kept.map((v) => map[v]);
  const centreOf = new Map<number, number>();
  let c = n;
  for (const [r, verts] of holes) {
    centreOf.set(r, c);
    const sum = [0, 0, 0], col = [0, 0, 0], surf = [0, 0];
    for (const v of verts) {
      for (let k = 0; k < 3; k++) {
        sum[k] += positions[map[v] * 3 + k];
        col[k] += colors[map[v] * 3 + k];
      }
      surf[0] += surface[map[v] * 2];
      surf[1] += surface[map[v] * 2 + 1];
    }
    for (let k = 0; k < 3; k++) {
      positions[c * 3 + k] = base[c * 3 + k] = sum[k] / verts.length;
      colors[c * 3 + k] = col[k] / verts.length;
    }
    surface[c * 2] = surf[0] / verts.length;
    surface[c * 2 + 1] = surf[1] / verts.length;
    matIds[c] = matIds[map[verts[0]]];
    c++;
  }
  for (const [a, b] of rim) out.push(map[b], map[a], centreOf.get(find(a))!);
  return { raw: { positions, index: Uint32Array.from(out), colors, surface, matIds, base }, map, caps };
}

/** How wide the model is around an axis, at the rim of a cut: the largest distance of rim-band points from the axis. */
function rimRadius(p: Float32Array, keep: (v: number) => boolean, centre: Vec3, axis: Vec3, band: [number, number]): { r: number; centre: Vec3 } {
  const V = p.length / 3;
  const pts: number[] = [];
  for (let v = 0; v < V; v++) {
    if (!keep(v)) continue;
    const x = p[v * 3] - centre[0], y = p[v * 3 + 1] - centre[1], z = p[v * 3 + 2] - centre[2];
    const t = x * axis[0] + y * axis[1] + z * axis[2];
    if (t >= band[0] && t <= band[1]) pts.push(v);
  }
  if (!pts.length) return { r: 0, centre };
  const c = [0, 0, 0];
  for (const v of pts) for (let k = 0; k < 3; k++) c[k] += p[v * 3 + k] / pts.length;
  let r = 0;
  for (const v of pts) {
    const x = p[v * 3] - c[0], y = p[v * 3 + 1] - c[1], z = p[v * 3 + 2] - c[2];
    const t = x * axis[0] + y * axis[1] + z * axis[2];
    r = Math.max(r, Math.hypot(x - t * axis[0], y - t * axis[1], z - t * axis[2]));
  }
  return { r, centre: c as Vec3 };
}

/** The pieces of the model that stay (not mostly inside the slot), as a test per point. */
function staying(raw: RawMesh, inSlot: (p: Float32Array, v: number) => boolean): (v: number) => boolean {
  const V = raw.positions.length / 3;
  const piece = pieces(raw.index, V);
  const total = new Map<number, number>(), inside = new Map<number, number>();
  for (let v = 0; v < V; v++) {
    total.set(piece[v], (total.get(piece[v]) ?? 0) + 1);
    if (inSlot(raw.positions, v)) inside.set(piece[v], (inside.get(piece[v]) ?? 0) + 1);
  }
  return (v) => (inside.get(piece[v]) ?? 0) <= 0.5 * total.get(piece[v])!;
}

// ---- building parts -------------------------------------------------------

/** Grid steps, in head heights and hand lengths: fine enough for lips and the gaps between fingers. */
const HEAD_CELL = 0.02;
const HAND_CELL = 0.02;

/** A head for the slot, in the model's space. */
export function buildHead(raw: RawMesh, slot: HeadSlot, style: HeadStyle): RawMesh {
  const H = slot.height;
  const stay = staying(raw, slot.inSlot);
  const rim = rimRadius(raw.positions, stay, [0, slot.cutY, slot.z], [0, 1, 0], [-0.02 * H, 0]);
  if (rim.r === 0) throw new PartError('Clay cannot find the neck to put the head on.');
  const neck: Neck = { cut: (slot.cutY - slot.chin) / H, z: (rim.centre[2] - slot.z) / H, r: rim.r / H };
  const mesh = meshField(headField(style, neck), [-0.55, neck.cut - 0.36 - neck.r, -0.6], [0.55, 1.06, 0.62], HEAD_CELL, true);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    p[i] *= H;
    p[i + 1] = slot.chin + p[i + 1] * H;
    p[i + 2] = slot.z + p[i + 2] * H;
  }
  return mesh;
}

/** A hand for the slot, in the model's space. */
export function buildHand(raw: RawMesh, slot: HandSlot, style: HandStyle): RawMesh {
  const L = slot.length;
  const d = slot.dir;
  const stay = staying(raw, slot.inSlot);
  const rim = rimRadius(raw.positions, stay, slot.wrist, d, [-0.08 * L, 0]);
  if (rim.r === 0) throw new PartError('Clay cannot find the wrist to put the hand on.');
  // The hand's own directions: along the arm, the back of the hand up, the thumb to the front.
  let up = [0 - d[1] * d[0], 1 - d[1] * d[1], 0 - d[1] * d[2]];
  if (Math.hypot(up[0], up[1], up[2]) < 1e-3) up = [0, 0, 1];
  const ey = norm(up);
  const cx = [d[1] * ey[2] - d[2] * ey[1], d[2] * ey[0] - d[0] * ey[2], d[0] * ey[1] - d[1] * ey[0]];
  const ez: Vec3 = slot.side === 'left' ? [cx[0], cx[1], cx[2]] : [-cx[0], -cx[1], -cx[2]];
  const mesh = meshField(handField(style, rim.r / L), [-0.38 - rim.r / L, -0.42, -0.32], [1.06, 0.32, 0.64], HAND_CELL, false);
  const p = mesh.positions;
  const w = slot.wrist;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] * L, y = p[i + 1] * L, z = p[i + 2] * L;
    p[i] = w[0] + x * d[0] + y * ey[0] + z * ez[0];
    p[i + 1] = w[1] + x * d[1] + y * ey[1] + z * ez[1];
    p[i + 2] = w[2] + x * d[2] + y * ey[2] + z * ez[2];
  }
  if (slot.side === 'right') {
    // A mirrored hand: turn the triangles round so they still face out.
    const idx = mesh.index;
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  }
  return mesh;
}

/** Add a part's points and triangles after the model's. */
export function appendPart(raw: RawMesh, part: RawMesh): RawMesh {
  const V = raw.positions.length / 3, P = part.positions.length / 3;
  const positions = new Float32Array((V + P) * 3);
  positions.set(raw.positions);
  positions.set(part.positions, V * 3);
  const base = new Float32Array((V + P) * 3);
  base.set(raw.base ?? raw.positions);
  base.set(part.positions, V * 3);
  const colors = new Float32Array((V + P) * 3);
  colors.set(raw.colors!);
  const surface = new Float32Array((V + P) * 2);
  surface.set(raw.surface!);
  for (let v = V; v < V + P; v++) {
    colors.set(CLAY_LINEAR, v * 3);
    surface[v * 2] = CLAY_ROUGHNESS;
  }
  const matIds = new Uint8Array(V + P);
  matIds.set(raw.matIds!);
  const index = new Uint32Array(raw.index.length + part.index.length);
  index.set(raw.index);
  for (let i = 0; i < part.index.length; i++) index[raw.index.length + i] = part.index[i] + V;
  return { positions, index, colors, surface, matIds, base };
}

/** Carry a per-point array (stride numbers per point) through a cut, then add zeros for new points. */
export function carryThroughCut<T extends Float32Array | Uint8Array>(arr: T, stride: number, map: Int32Array, newCount: number): T {
  const out = new (arr.constructor as { new(n: number): T })(newCount * stride);
  for (let v = 0; v < map.length; v++) {
    const m = map[v];
    if (m < 0) continue;
    for (let k = 0; k < stride; k++) out[m * stride + k] = arr[v * stride + k];
  }
  return out;
}
