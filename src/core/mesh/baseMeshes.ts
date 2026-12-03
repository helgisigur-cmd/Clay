import type { ShapeName, Vec3 } from '../types';
import { surfaceNets } from './surfaceNets';

/**
 * Dense, watertight starting meshes for sculpting.
 *
 * Every shape is built from one "grid box": six face grids that share their
 * edge vertices, so the surface is closed and evenly divided. Spheres and
 * cylinders are that box bent into shape, which gives even triangles with no
 * pinched poles. Shapes are mirror-symmetric across x = 0 down to the bit,
 * so symmetric sculpting stays exactly symmetric.
 */

export interface RawMesh {
  positions: Float32Array;
  index: Uint32Array;
  /** Paint, if any: linear RGB per vertex. */
  colors?: Float32Array;
  /** Roughness and metalness per vertex. */
  surface?: Float32Array;
  /** Material preset id per vertex (see paint.ts). */
  matIds?: Uint8Array;
  /** Where each point was in the starting shape (for the Reset brush); defaults to positions. */
  base?: Float32Array;
  /** After subdivide: the two old vertices each new vertex sits between (pairs, for vertices from the old count on). */
  parents?: Uint32Array;
}

/** About this many triangles at the Low detail level. */
export const LOW_DETAIL_TRIANGLES = 16000;

export function buildBaseMesh(shape: ShapeName, size: Vec3): RawMesh {
  switch (shape) {
    case 'cube':
    case 'plank':
      return boxMesh(size);
    case 'crate':
      return crateMesh(size);
    case 'sphere':
      return sphereMesh(size);
    case 'cylinder':
      return cylinderMesh(size);
    case 'figure':
      return fieldMesh(figureField, [-0.9, -0.05, -0.2], [0.9, 1.8, 0.25], size);
    case 'animal':
      return fieldMesh(animalField, [-0.2, -0.05, -0.55], [0.2, 0.65, 0.62], size);
  }
}

// ---------------------------------------------------------------------------

/** Symmetric coordinates from -half to +half in `n` equal steps. */
function symmetricLine(half: number, n: number): number[] {
  const out = new Array<number>(n + 1);
  for (let i = 0; i <= n; i++) out[i] = half * ((2 * i) / n - 1);
  for (let i = 0; i < (n + 1) / 2; i++) out[n - i] = -out[i];
  if (n % 2 === 0) out[n / 2] = 0;
  return out;
}

/** Edge length that gives about `triangles` triangles over `area` square metres. */
function edgeForArea(area: number, triangles = LOW_DETAIL_TRIANGLES): number {
  return Math.sqrt((2 * area) / triangles);
}

function segments(length: number, edge: number): number {
  return Math.max(2, Math.round(length / edge));
}

/**
 * Six face grids over the coordinate lines xs, ys, zs, welded into one closed
 * mesh with outward-facing triangles.
 */
function gridBox(xs: number[], ys: number[], zs: number[]): RawMesh {
  const positions: number[] = [];
  const index: number[] = [];
  const lookup = new Map<string, number>();
  const vertex = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x * 1e7)},${Math.round(y * 1e7)},${Math.round(z * 1e7)}`;
    let id = lookup.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      positions.push(x, y, z);
      lookup.set(key, id);
    }
    return id;
  };

  const axes = [xs, ys, zs];
  // Each face: the fixed axis, its side, and the two axes it spans (u, v).
  const faces: [number, number, number, number][] = [
    [0, 1, 2, 1], [0, -1, 2, 1],
    [1, 1, 0, 2], [1, -1, 0, 2],
    [2, 1, 0, 1], [2, -1, 0, 1],
  ];
  const p = [0, 0, 0];
  for (const [fixed, side, ua, va] of faces) {
    const fixedLine = axes[fixed];
    const fixedValue = side > 0 ? fixedLine[fixedLine.length - 1] : fixedLine[0];
    const us = axes[ua];
    const vs = axes[va];
    const ids: number[][] = [];
    for (let i = 0; i < us.length; i++) {
      ids.push([]);
      for (let j = 0; j < vs.length; j++) {
        p[fixed] = fixedValue;
        p[ua] = us[i];
        p[va] = vs[j];
        ids[i].push(vertex(p[0], p[1], p[2]));
      }
    }
    for (let i = 0; i < us.length - 1; i++) {
      for (let j = 0; j < vs.length - 1; j++) {
        const a = ids[i][j], b = ids[i + 1][j], c = ids[i + 1][j + 1], d = ids[i][j + 1];
        // Mirror the diagonal across x = 0 so the triangulation is symmetric too.
        const flip = ua === 0 && us[i] + us[i + 1] < 0;
        const tris = flip ? [[a, b, d], [b, c, d]] : [[a, b, c], [a, c, d]];
        for (const [t0, t1, t2] of tris) {
          if (facesOutward(positions, t0, t1, t2, fixed, side)) index.push(t0, t1, t2);
          else index.push(t0, t2, t1);
        }
      }
    }
  }
  return { positions: new Float32Array(positions), index: new Uint32Array(index) };
}

function facesOutward(pos: number[], a: number, b: number, c: number, axis: number, side: number): boolean {
  const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
  const e1 = [pos[b * 3] - ax, pos[b * 3 + 1] - ay, pos[b * 3 + 2] - az];
  const e2 = [pos[c * 3] - ax, pos[c * 3 + 1] - ay, pos[c * 3 + 2] - az];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  return n[axis] * side > 0;
}

function standOnGround(mesh: RawMesh, height: number): RawMesh {
  const p = mesh.positions;
  for (let i = 1; i < p.length; i += 3) p[i] += height / 2;
  return mesh;
}

// ---- box, plank -----------------------------------------------------------

function boxMesh([w, h, d]: Vec3): RawMesh {
  const e = edgeForArea(2 * (w * h + w * d + h * d));
  const mesh = gridBox(symmetricLine(w / 2, segments(w, e)), symmetricLine(h / 2, segments(h, e)), symmetricLine(d / 2, segments(d, e)));
  return standOnGround(mesh, h);
}

// ---- crate ----------------------------------------------------------------

/**
 * A crate as one closed surface: a frame around each face, recessed boards
 * inside it, and a slat across the middle of each side. Extra grid lines sit
 * exactly on the frame edges so the recesses have crisp steps.
 */
function crateMesh([w, h, d]: Vec3): RawMesh {
  const t = Math.min(0.05, Math.min(w, h, d) / 8); // frame width
  const depth = t / 4; // how deep the boards sit
  const eps = Math.min(0.004, t * 0.15); // width of the step
  const e = edgeForArea(2 * (w * h + w * d + h * d));

  const line = (half: number, extra: number[]): number[] => {
    const uniform = symmetricLine(half, segments(2 * half, e)).filter((v) => v > 0 && v < half);
    const keep = uniform.filter((v) => extra.every((x) => Math.abs(v - x) > e * 0.35));
    const positive = [...new Set([...keep, ...extra])].filter((v) => v > 0 && v < half).sort((a, b) => a - b);
    return [-half, ...positive.slice().reverse().map((v) => -v), 0, ...positive, half];
  };
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const xs = line(hx, [hx - t, hx - t - eps]);
  const ys = line(hy, [hy - t, hy - t - eps, t / 2, t / 2 + eps]);
  const zs = line(hz, [hz - t, hz - t - eps]);
  const mesh = gridBox(xs, ys, zs);

  const tol = 1e-7;
  const inPanel = (u: number, uHalf: number, v: number, vHalf: number, slat: boolean) =>
    Math.abs(u) <= uHalf - t - eps + tol &&
    Math.abs(v) <= vHalf - t - eps + tol &&
    (!slat || Math.abs(v) >= t / 2 + eps - tol);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (Math.abs(Math.abs(x) - hx) < tol && inPanel(z, hz, y, hy, true)) p[i] -= Math.sign(x) * depth;
    else if (Math.abs(Math.abs(z) - hz) < tol && inPanel(x, hx, y, hy, true)) p[i + 2] -= Math.sign(z) * depth;
    else if (Math.abs(Math.abs(y) - hy) < tol && inPanel(x, hx, z, hz, false)) p[i + 1] -= Math.sign(y) * depth;
  }
  return standOnGround(mesh, h);
}

// ---- sphere ---------------------------------------------------------------

function sphereMesh([w, h, d]: Vec3): RawMesh {
  // Even, so there is a vertex exactly at each pole (the model's lowest point sits on y = 0).
  const n = Math.max(4, 2 * Math.round(Math.sqrt(LOW_DETAIL_TRIANGLES / 12) / 2));
  const unit = symmetricLine(1, n);
  const mesh = gridBox(unit, unit, unit);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    const x2 = x * x, y2 = y * y, z2 = z * z;
    // Even "spherified cube" mapping.
    p[i] = x * Math.sqrt(1 - y2 / 2 - z2 / 2 + (y2 * z2) / 3) * (w / 2);
    p[i + 1] = y * Math.sqrt(1 - x2 / 2 - z2 / 2 + (x2 * z2) / 3) * (h / 2);
    p[i + 2] = z * Math.sqrt(1 - x2 / 2 - y2 / 2 + (x2 * y2) / 3) * (d / 2);
  }
  return standOnGround(mesh, h);
}

// ---- cylinder -------------------------------------------------------------

function cylinderMesh([w, h, d]: Vec3): RawMesh {
  const diameter = (w + d) / 2;
  // Split the triangle budget between the wall and the two caps by area.
  const area = Math.PI * diameter * h + (Math.PI * diameter * diameter) / 2;
  const e = edgeForArea(area);
  const n = Math.max(4, 2 * Math.round((Math.PI * diameter) / (8 * e)));
  const unit = symmetricLine(1, n);
  const ny = segments(h, e);
  const mesh = gridBox(unit, symmetricLine(h / 2, ny), unit);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], z = p[i + 2];
    // Square-to-disc mapping: the box's sides become the wall, its top a round cap.
    p[i] = x * Math.sqrt(1 - (z * z) / 2) * (w / 2);
    p[i + 2] = z * Math.sqrt(1 - (x * x) / 2) * (d / 2);
  }
  return standOnGround(mesh, h);
}

// ---- figure ---------------------------------------------------------------

/** Distance from p to the segment a-b, minus radius r. */
function capsule(px: number, py: number, pz: number, a: number[], b: number[], r: number): number {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = px - a[0], pay = py - a[1], paz = pz - a[2];
  const t = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz || 1)));
  return Math.hypot(pax - bax * t, pay - bay * t, paz - baz * t) - r;
}

/** Smooth union, so limbs blend into the body like clay. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * A plain human figure standing in a T-pose, 1.75 m tall, facing +Z: the
 * starting point for the sailor and the vampire. Its parts are rounded
 * capsules blended together; joints sit where the Human bone template expects.
 */
function figureField(x: number, y: number, z: number): number {
  const ax = Math.abs(x); // mirror-symmetric by construction
  const k = 0.05;
  let d = capsule(ax, y, z, [0.075, 0.99, 0], [0.085, 1.34, -0.005], 0.115); // torso, one half
  d = smin(d, capsule(ax, y, z, [0.07, 0.9, 0], [0.075, 0.99, 0], 0.11), k); // pelvis
  d = smin(d, capsule(ax, y, z, [0, 1.38, 0], [0, 1.5, 0.005], 0.055), k * 0.6); // neck
  d = Math.min(d, capsule(ax, y, z, [0, 1.56, 0.015], [0, 1.65, 0.01], 0.1)); // head
  d = smin(d, capsule(ax, y, z, [0.13, 1.4, 0], [0.47, 1.4, -0.01], 0.05), k); // upper arm
  d = smin(d, capsule(ax, y, z, [0.47, 1.4, -0.01], [0.72, 1.4, 0], 0.042), k * 0.4); // forearm
  d = smin(d, capsule(ax, y, z, [0.74, 1.4, 0.005], [0.81, 1.4, 0.01], 0.045), k * 0.4); // hand
  d = smin(d, capsule(ax, y, z, [0.1, 0.9, 0], [0.1, 0.5, 0.01], 0.08), k); // thigh
  d = smin(d, capsule(ax, y, z, [0.1, 0.5, 0.01], [0.1, 0.1, -0.01], 0.058), k * 0.4); // shin
  d = smin(d, capsule(ax, y, z, [0.1, 0.06, -0.03], [0.1, 0.05, 0.13], 0.05), k * 0.4); // foot
  return d;
}

/**
 * A plain four-legged animal (about a dog's shape), standing, facing +Z, with
 * a neck, head and tail: the Four-legged animal bone template fits it.
 */
function animalField(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  const k = 0.05;
  let d = capsule(ax, y, z, [0, 0.38, -0.25], [0, 0.4, 0.17], 0.12); // body
  d = smin(d, capsule(ax, y, z, [0, 0.42, 0.16], [0, 0.5, 0.32], 0.065), k * 1.8); // neck
  d = smin(d, capsule(ax, y, z, [0, 0.53, 0.32], [0, 0.49, 0.46], 0.07), k * 0.6); // head and snout
  d = smin(d, capsule(ax, y, z, [0, 0.41, -0.33], [0, 0.37, -0.47], 0.025), k * 0.4); // tail
  d = smin(d, capsule(ax, y, z, [0.075, 0.36, 0.19], [0.075, 0.04, 0.2], 0.038), k); // front leg
  d = smin(d, capsule(ax, y, z, [0.075, 0.035, 0.2], [0.075, 0.03, 0.25], 0.03), k * 0.4); // front paw
  d = smin(d, capsule(ax, y, z, [0.075, 0.36, -0.26], [0.075, 0.04, -0.27], 0.042), k); // back leg
  d = smin(d, capsule(ax, y, z, [0.075, 0.035, -0.27], [0.075, 0.03, -0.22], 0.03), k * 0.4); // back paw
  return d;
}

/** Mesh a shape made of capsules and stretch it to the asked size. */
function fieldMesh(field: (x: number, y: number, z: number) => number, min: [number, number, number], max: [number, number, number], [w, h, d]: Vec3): RawMesh {
  // Pick the grid so the shape has about LOW_DETAIL_TRIANGLES triangles.
  let cell = 0.016 * (max[1] - min[1]) / 1.85;
  let mesh = surfaceNets(field, min, max, cell);
  cell *= Math.sqrt(mesh.index.length / 3 / LOW_DETAIL_TRIANGLES);
  mesh = surfaceNets(field, min, max, cell);
  // Stretch to the asked size exactly: width, height from y = 0, depth centred.
  const p = mesh.positions;
  let maxX = 0, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    maxX = Math.max(maxX, Math.abs(p[i]));
    minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
    minZ = Math.min(minZ, p[i + 2]); maxZ = Math.max(maxZ, p[i + 2]);
  }
  const sx = w / 2 / maxX, sy = h / (maxY - minY), sz = d / (maxZ - minZ), cz = (minZ + maxZ) / 2;
  for (let i = 0; i < p.length; i += 3) {
    p[i] *= sx;
    p[i + 1] = (p[i + 1] - minY) * sy;
    p[i + 2] = (p[i + 2] - cz) * sz;
  }
  return mesh;
}
