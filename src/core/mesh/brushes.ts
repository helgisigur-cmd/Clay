import type { Delta, SculptMesh } from './SculptMesh';

export type Tool = 'add' | 'carve' | 'smooth' | 'grab' | 'flatten' | 'pinch' | 'reset';
export const TOOLS: Tool[] = ['add', 'carve', 'smooth', 'grab', 'flatten', 'pinch', 'reset'];

export function isTool(value: unknown): value is Tool {
  return typeof value === 'string' && (TOOLS as string[]).includes(value);
}

/** A path point: [x, y, z] in metres, optionally with stylus pressure 0..1. */
export type PathPoint = [number, number, number] | [number, number, number, number];

export interface StrokeOptions {
  tool: Tool;
  /** Brush radius in metres. */
  radius: number;
  /** 0..1 */
  strength: number;
  /** Mirror across x = 0. */
  symmetry: boolean;
  /** Snap path points onto the surface (for scripts, whose points are approximate). */
  snap: boolean;
}

// How hard each brush pushes per dab at full strength. Dabs are spaced a
// quarter radius apart, so a point under a stroke gets about 4 dabs' worth.
const ADD_RATE = 0.05; // of the radius
const SMOOTH_RATE = 0.5;
const FLATTEN_RATE = 0.3;
const PINCH_RATE = 0.12;
const RESET_RATE = 0.3;
const SPACING = 0.25; // of the radius

/** Round to 0.01 mm so a stroke replays exactly as it was drawn. */
export function quantize(v: number, step = 1e5): number {
  return Math.round(v * step) / step;
}

function falloff(d2: number, r2: number): number {
  const t = 1 - d2 / r2;
  return t <= 0 ? 0 : t * t;
}

/**
 * One brush stroke. Points come in one at a time (from a finger or a
 * script); the stroke places dabs evenly along the path between them.
 * Feeding the same points to a new Stroke on the same mesh gives exactly the
 * same result, which is how saved projects replay.
 */
export class Stroke {
  readonly options: StrokeOptions;
  readonly path: PathPoint[] = [];
  private last: number[] | null = null;
  private carry = 0;
  private grab: GrabState | null = null;
  private ended = false;

  constructor(private mesh: SculptMesh, options: StrokeOptions) {
    this.options = {
      ...options,
      radius: quantize(options.radius),
      strength: quantize(Math.min(1, Math.max(0, options.strength)), 1000),
    };
    mesh.beginRecord();
  }

  /** Add the next point of the path. Returns the point as recorded. */
  addPoint(point: PathPoint): PathPoint {
    if (this.ended) throw new Error('This stroke has already ended.');
    const p: PathPoint = point.length === 4
      ? [quantize(point[0]), quantize(point[1]), quantize(point[2]), quantize(point[3], 100)]
      : [quantize(point[0]), quantize(point[1]), quantize(point[2])];
    this.path.push(p);
    const pressure = p.length === 4 ? p[3] : 1;
    const { tool, radius } = this.options;

    if (tool === 'grab') {
      if (!this.grab) this.grab = startGrab(this.mesh, p, radius, this.options.symmetry);
      else moveGrab(this.mesh, this.grab, [p[0] - this.grab.anchor[0], p[1] - this.grab.anchor[1], p[2] - this.grab.anchor[2]]);
      return p;
    }

    const here = [p[0], p[1], p[2], pressure];
    if (!this.last) {
      this.dab(here);
      this.last = here;
      return p;
    }
    const from = this.last;
    const len = Math.hypot(here[0] - from[0], here[1] - from[1], here[2] - from[2]);
    const spacing = Math.max(radius * SPACING, 1e-5);
    let along = spacing - this.carry;
    while (along <= len) {
      const t = along / len;
      this.dab([
        from[0] + (here[0] - from[0]) * t,
        from[1] + (here[1] - from[1]) * t,
        from[2] + (here[2] - from[2]) * t,
        from[3] + (here[3] - from[3]) * t,
      ]);
      along += spacing;
    }
    this.carry = len - (along - spacing);
    this.last = here;
    return p;
  }

  /** Finish: returns what to undo. Grab keeps only its start and end points. */
  end(): Delta {
    this.ended = true;
    if (this.options.tool === 'grab' && this.path.length > 2) {
      this.path.splice(1, this.path.length - 2);
    }
    return this.mesh.endRecord();
  }

  /** Throw the stroke away, putting the mesh back as it was. */
  cancel(): void {
    const delta = this.end();
    this.mesh.revert(delta);
  }

  private dab(at: number[]): void {
    let center: [number, number, number] = [at[0], at[1], at[2]];
    if (this.options.snap) center = this.mesh.snapToSurface(center);
    const strength = this.options.strength * at[3];
    if (strength <= 0) return;
    const centers = [center];
    if (this.options.symmetry && center[0] !== 0) centers.push([-center[0], center[1], center[2]]);
    applyDab(this.mesh, this.options.tool, centers, this.options.radius, strength);
  }
}

// ---------------------------------------------------------------------------

/** Vertices within the brush, sorted so sums never depend on memory order. */
function gather(mesh: SculptMesh, c: number[], radius: number): { verts: Uint32Array; weights: Float32Array } {
  const found: number[] = [];
  mesh.forVerticesInSphere(c[0], c[1], c[2], radius, (v) => found.push(v));
  const verts = Uint32Array.from(found).sort();
  const weights = new Float32Array(verts.length);
  const p = mesh.positions;
  const r2 = radius * radius;
  for (let k = 0; k < verts.length; k++) {
    const i = verts[k] * 3;
    const dx = p[i] - c[0], dy = p[i + 1] - c[1], dz = p[i + 2] - c[2];
    weights[k] = falloff(dx * dx + dy * dy + dz * dz, r2);
  }
  return { verts, weights };
}

function averageNormal(mesh: SculptMesh, verts: Uint32Array, weights: Float32Array): number[] {
  const n = mesh.normals;
  let x = 0, y = 0, z = 0;
  for (let k = 0; k < verts.length; k++) {
    const i = verts[k] * 3, w = weights[k];
    x += n[i] * w; y += n[i + 1] * w; z += n[i + 2] * w;
  }
  const len = Math.hypot(x, y, z);
  return len > 0 ? [x / len, y / len, z / len] : [0, 1, 0];
}

/**
 * Apply one dab (or a dab and its mirror) to the mesh. Every center's change
 * is worked out from the same starting positions, then all are applied.
 */
function applyDab(mesh: SculptMesh, tool: Tool, centers: number[][], radius: number, strength: number): void {
  const p = mesh.positions;
  const deltas = new Map<number, number[]>();
  const add = (v: number, dx: number, dy: number, dz: number) => {
    const d = deltas.get(v);
    if (d) { d[0] += dx; d[1] += dy; d[2] += dz; } else deltas.set(v, [dx, dy, dz]);
  };
  const avg = new Float32Array(3);

  for (const c of centers) {
    const { verts, weights } = gather(mesh, c, radius);
    if (verts.length === 0) continue;
    const n = averageNormal(mesh, verts, weights);

    if (tool === 'add' || tool === 'carve') {
      const amount = (tool === 'add' ? 1 : -1) * strength * radius * ADD_RATE;
      for (let k = 0; k < verts.length; k++) {
        const s = amount * weights[k];
        add(verts[k], n[0] * s, n[1] * s, n[2] * s);
      }
    } else if (tool === 'smooth') {
      for (let k = 0; k < verts.length; k++) {
        const v = verts[k], i = v * 3;
        const t = Math.min(1, strength * weights[k] * SMOOTH_RATE);
        mesh.neighbourAverage(v, avg);
        add(v, (avg[0] - p[i]) * t, (avg[1] - p[i + 1]) * t, (avg[2] - p[i + 2]) * t);
      }
    } else if (tool === 'flatten') {
      let cx = 0, cy = 0, cz = 0, total = 0;
      for (let k = 0; k < verts.length; k++) {
        const i = verts[k] * 3, w = weights[k];
        cx += p[i] * w; cy += p[i + 1] * w; cz += p[i + 2] * w; total += w;
      }
      if (total === 0) continue;
      cx /= total; cy /= total; cz /= total;
      for (let k = 0; k < verts.length; k++) {
        const i = verts[k] * 3;
        const dist = (p[i] - cx) * n[0] + (p[i + 1] - cy) * n[1] + (p[i + 2] - cz) * n[2];
        const t = -dist * Math.min(1, strength * weights[k] * FLATTEN_RATE);
        add(verts[k], n[0] * t, n[1] * t, n[2] * t);
      }
    } else if (tool === 'reset') {
      // Back towards the starting shape (as it was at New shape or the last Detail).
      const b = mesh.base;
      for (let k = 0; k < verts.length; k++) {
        const i = verts[k] * 3;
        const t = Math.min(1, strength * weights[k] * RESET_RATE);
        add(verts[k], (b[i] - p[i]) * t, (b[i + 1] - p[i + 1]) * t, (b[i + 2] - p[i + 2]) * t);
      }
    } else if (tool === 'pinch') {
      for (let k = 0; k < verts.length; k++) {
        const i = verts[k] * 3;
        let dx = c[0] - p[i], dy = c[1] - p[i + 1], dz = c[2] - p[i + 2];
        const along = dx * n[0] + dy * n[1] + dz * n[2];
        dx -= along * n[0]; dy -= along * n[1]; dz -= along * n[2];
        const t = strength * weights[k] * PINCH_RATE;
        add(verts[k], dx * t, dy * t, dz * t);
      }
    }
  }

  const moved = [...deltas.keys()].sort((a, b) => a - b);
  for (const v of moved) {
    const d = deltas.get(v)!, i = v * 3;
    mesh.moveVertex(v, p[i] + d[0], p[i + 1] + d[1], p[i + 2] + d[2]);
  }
  mesh.updateNormalsAround(moved);
}

// ---- grab ------------------------------------------------------------------

interface GrabState {
  anchor: number[];
  verts: Uint32Array;
  base: Float32Array;
  weight: Float32Array; // pulled with the drag
  mirrorWeight: Float32Array; // pulled with the mirrored drag
}

function startGrab(mesh: SculptMesh, anchor: number[], radius: number, symmetry: boolean): GrabState {
  const main = gather(mesh, anchor, radius);
  const weightOf = new Map<number, [number, number]>();
  for (let k = 0; k < main.verts.length; k++) weightOf.set(main.verts[k], [main.weights[k], 0]);
  if (symmetry && anchor[0] !== 0) {
    const mirror = gather(mesh, [-anchor[0], anchor[1], anchor[2]], radius);
    for (let k = 0; k < mirror.verts.length; k++) {
      const w = weightOf.get(mirror.verts[k]);
      if (w) w[1] = mirror.weights[k];
      else weightOf.set(mirror.verts[k], [0, mirror.weights[k]]);
    }
  }
  const verts = Uint32Array.from(weightOf.keys()).sort();
  const base = new Float32Array(verts.length * 3);
  const weight = new Float32Array(verts.length);
  const mirrorWeight = new Float32Array(verts.length);
  for (let k = 0; k < verts.length; k++) {
    const i = verts[k] * 3;
    base[k * 3] = mesh.positions[i];
    base[k * 3 + 1] = mesh.positions[i + 1];
    base[k * 3 + 2] = mesh.positions[i + 2];
    [weight[k], mirrorWeight[k]] = weightOf.get(verts[k])!;
  }
  return { anchor, verts, base, weight, mirrorWeight };
}

/** Grab moves are absolute (from where the grab started), so only the last one counts. */
function moveGrab(mesh: SculptMesh, g: GrabState, d: number[]): void {
  for (let k = 0; k < g.verts.length; k++) {
    const w = g.weight[k], m = g.mirrorWeight[k];
    mesh.moveVertex(
      g.verts[k],
      g.base[k * 3] + d[0] * w - d[0] * m,
      g.base[k * 3 + 1] + d[1] * (w + m),
      g.base[k * 3 + 2] + d[2] * (w + m),
    );
  }
  mesh.updateNormalsAround(g.verts);
}
