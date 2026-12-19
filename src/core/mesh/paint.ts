import { quantize, type PathPoint } from './brushes';
import type { PaintDelta, SculptMesh } from './SculptMesh';

/**
 * Painting stores colour on the mesh's points (vertex colour), so there is no
 * UV unwrapping. Each point also carries how rough and how metallic it is, and
 * which material preset it was painted with, so the exported model gets one
 * material per preset with the right shine.
 *
 * Like the sculpt brushes, every paint tool gives exactly the same result when
 * a project is replayed.
 */

// ---- material presets --------------------------------------------------------

export type Pattern = 'smooth' | 'grain' | 'speckle' | 'blotch';
export const PATTERNS: Pattern[] = ['smooth', 'grain', 'speckle', 'blotch'];

/** A small, editable recipe: two colours mixed by a pattern, plus the shine. */
export interface Recipe {
  /** Main colour, #rrggbb. */
  color: string;
  /** Second colour the pattern mixes in, #rrggbb. */
  color2: string;
  pattern: Pattern;
  /** Size of the pattern's features, in metres. */
  scale: number;
  /** 0 = mirror-like, 1 = completely matte. */
  roughness: number;
  /** 0 = not metal, 1 = bare metal. */
  metalness: number;
}

/** The order is the material id stored on each vertex: never reorder, only append. */
export const PRESET_NAMES = [
  'clay',
  'wood',
  'wet_wood',
  'rusty_iron',
  'stone',
  'earth',
  'cloth',
  'pale_skin',
  'dead_skin',
  'gloss',
] as const;
export type PresetName = (typeof PRESET_NAMES)[number];

export const PRESET_LABELS: Record<PresetName, string> = {
  clay: 'Clay',
  wood: 'Wood',
  wet_wood: 'Wet wood',
  rusty_iron: 'Rusty iron',
  stone: 'Stone',
  earth: 'Earth',
  cloth: 'Cloth',
  pale_skin: 'Pale skin',
  dead_skin: 'Dead skin',
  gloss: 'Gloss',
};

export const PRESETS: Record<PresetName, Recipe> = {
  clay: { color: '#b8a48c', color2: '#ad9a83', pattern: 'smooth', scale: 0.05, roughness: 0.75, metalness: 0 },
  wood: { color: '#8b5e34', color2: '#664024', pattern: 'grain', scale: 0.01, roughness: 0.7, metalness: 0 },
  wet_wood: { color: '#54402a', color2: '#33261a', pattern: 'grain', scale: 0.01, roughness: 0.32, metalness: 0 },
  rusty_iron: { color: '#7a4325', color2: '#4a3d36', pattern: 'blotch', scale: 0.03, roughness: 0.85, metalness: 0.35 },
  stone: { color: '#8e8a82', color2: '#68645d', pattern: 'speckle', scale: 0.006, roughness: 0.92, metalness: 0 },
  earth: { color: '#4e3826', color2: '#2c1f14', pattern: 'blotch', scale: 0.025, roughness: 0.97, metalness: 0 },
  cloth: { color: '#c8bc9f', color2: '#b0a487', pattern: 'speckle', scale: 0.003, roughness: 1, metalness: 0 },
  pale_skin: { color: '#e9cbb3', color2: '#dcb299', pattern: 'blotch', scale: 0.04, roughness: 0.55, metalness: 0 },
  dead_skin: { color: '#b4b8a6', color2: '#8c917f', pattern: 'blotch', scale: 0.04, roughness: 0.6, metalness: 0 },
  gloss: { color: '#efe9df', color2: '#e6dfd3', pattern: 'smooth', scale: 0.05, roughness: 0.12, metalness: 0 },
};

export function isPresetName(value: unknown): value is PresetName {
  return typeof value === 'string' && (PRESET_NAMES as readonly string[]).includes(value);
}

export function presetId(name: PresetName): number {
  return PRESET_NAMES.indexOf(name);
}

export function presetName(id: number): PresetName {
  return PRESET_NAMES[id] ?? 'clay';
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

/** Check a recipe (from a project file or a script); missing or bad fields come from `base`. */
export function cleanRecipe(value: unknown, base: Recipe): Recipe {
  const r = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  return {
    color: isHexColor(r.color) ? r.color.toLowerCase() : base.color,
    color2: isHexColor(r.color2) ? r.color2.toLowerCase() : base.color2,
    pattern: (PATTERNS as unknown[]).includes(r.pattern) ? (r.pattern as Pattern) : base.pattern,
    scale: num(r.scale, base.scale, 0.001, 1),
    roughness: num(r.roughness, base.roughness, 0, 1),
    metalness: num(r.metalness, base.metalness, 0, 1),
  };
}

// ---- colour ------------------------------------------------------------------

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** "#rrggbb" to linear RGB. */
export function hexToLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

export function linearToHex(r: number, g: number, b: number): string {
  const h = (c: number) => Math.round(linearToSrgb(c) * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

// ---- noise (deterministic, no Math.random) -----------------------------------

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in 0..1. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), sx), lerp(c(0, 1, 0), c(1, 1, 0), sx), sy),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), sx), lerp(c(0, 1, 1), c(1, 1, 1), sx), sy),
    sz,
  );
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** How much of color2 to mix in at a point, 0..1. */
export function patternValue(pattern: Pattern, scale: number, x: number, y: number, z: number): number {
  const s = 1 / scale;
  switch (pattern) {
    case 'smooth':
      return 0.5 + (noise3(x * s, y * s, z * s) - 0.5) * 0.4;
    case 'blotch':
      return 0.65 * noise3(x * s, y * s, z * s) + 0.35 * noise3(x * s * 2.7 + 17, y * s * 2.7 + 5, z * s * 2.7 + 11);
    case 'speckle':
      return smoothstep(0.3, 0.8, noise3(x * s, y * s, z * s));
    case 'grain':
      // Long streaks along X (the length of a plank), fine across it.
      return Math.min(1, Math.max(0,
        0.65 * noise3(x * s / 12, y * s, z * s) + 0.45 * noise3(x * s / 4 + 3, y * s / 3 + 5, z * s / 3 + 9) - 0.05));
  }
}

// ---- what to paint with ---------------------------------------------------------

/** A plain colour keeps the surface's material and shine; a preset sets all three. */
export type PaintTarget = { color: string } | { preset: PresetName; recipe: Recipe };

interface Resolved {
  rgb: [number, number, number];
  rgb2: [number, number, number];
  preset: { id: number; recipe: Recipe } | null;
}

function resolve(target: PaintTarget): Resolved {
  if ('color' in target) {
    const rgb = hexToLinear(target.color);
    return { rgb, rgb2: rgb, preset: null };
  }
  return {
    rgb: hexToLinear(target.recipe.color),
    rgb2: hexToLinear(target.recipe.color2),
    preset: { id: presetId(target.preset), recipe: target.recipe },
  };
}

/** The full paint `target` would give vertex v, written to out (given its current paint in `start`). */
function sample(res: Resolved, mesh: SculptMesh, v: number, start: number[], out: number[]): void {
  if (!res.preset) {
    out[0] = res.rgb[0]; out[1] = res.rgb[1]; out[2] = res.rgb[2];
    out[3] = start[3]; out[4] = start[4]; out[5] = start[5];
    return;
  }
  const { recipe, id } = res.preset;
  const p = mesh.positions, i = v * 3;
  const t = patternValue(recipe.pattern, recipe.scale, p[i], p[i + 1], p[i + 2]);
  out[0] = res.rgb[0] + (res.rgb2[0] - res.rgb[0]) * t;
  out[1] = res.rgb[1] + (res.rgb2[1] - res.rgb[1]) * t;
  out[2] = res.rgb[2] + (res.rgb2[2] - res.rgb[2]) * t;
  out[3] = recipe.roughness;
  out[4] = recipe.metalness;
  out[5] = id;
}

/** Blend from `start` towards `full` by alpha and write it to the mesh. */
function blendInto(mesh: SculptMesh, v: number, start: number[], full: number[], a: number): void {
  const l = (k: number) => start[k] + (full[k] - start[k]) * a;
  mesh.setPaint(v, l(0), l(1), l(2), l(3), l(4), a >= 0.5 ? full[5] : start[5]);
}

// ---- brush and soften -------------------------------------------------------

export type PaintTool = 'brush' | 'soften';
export const PAINT_TOOLS: PaintTool[] = ['brush', 'soften'];

export interface PaintStrokeOptions {
  tool: PaintTool;
  /** Brush radius in metres. */
  radius: number;
  /** 0..1: how much colour one stroke lays down (opacity). */
  strength: number;
  /** 0 = soft edge, 1 = hard edge. */
  hardness: number;
  symmetry: boolean;
  snap: boolean;
  /** What the brush paints with (not used by soften). */
  target: PaintTarget | null;
}

const SPACING = 0.25; // of the radius
const SOFTEN_RATE = 0.5;

/** Weight of a brush at distance² d2 for radius² r2: flat up to `hardness`, then a smooth edge. */
export function paintFalloff(d2: number, r2: number, hardness: number): number {
  if (d2 >= r2) return 0;
  const d = Math.sqrt(d2 / r2);
  const inner = Math.min(0.95, Math.max(0, hardness) * 0.9);
  if (d <= inner) return 1;
  const t = (1 - d) / (1 - inner);
  return t * t * (3 - 2 * t);
}

/**
 * One paint stroke. Within a stroke, colour builds up to the stroke's
 * strength and no further (like a felt pen at a set opacity), so going
 * back over the same spot in one stroke does not darken it.
 */
export class PaintStroke {
  readonly options: PaintStrokeOptions;
  readonly path: PathPoint[] = [];
  private last: number[] | null = null;
  private carry = 0;
  private alpha = new Map<number, number>();
  private resolved: Resolved | null;
  private ended = false;
  private start: number[] = [0, 0, 0, 0, 0, 0];
  private full: number[] = [0, 0, 0, 0, 0, 0];

  constructor(private mesh: SculptMesh, options: PaintStrokeOptions) {
    this.options = {
      ...options,
      radius: quantize(options.radius),
      strength: quantize(Math.min(1, Math.max(0, options.strength)), 1000),
      hardness: quantize(Math.min(1, Math.max(0, options.hardness)), 1000),
    };
    if (options.tool === 'brush' && !options.target) throw new Error('A paint brush needs a colour or a preset.');
    this.resolved = options.target ? resolve(options.target) : null;
    mesh.beginPaintRecord();
  }

  addPoint(point: PathPoint): PathPoint {
    if (this.ended) throw new Error('This stroke has already ended.');
    const p: PathPoint = point.length === 4
      ? [quantize(point[0]), quantize(point[1]), quantize(point[2]), quantize(point[3], 100)]
      : [quantize(point[0]), quantize(point[1]), quantize(point[2])];
    this.path.push(p);
    const here = [p[0], p[1], p[2], p.length === 4 ? p[3] : 1];
    if (!this.last) {
      this.dab(here);
      this.last = here;
      return p;
    }
    const from = this.last;
    const len = Math.hypot(here[0] - from[0], here[1] - from[1], here[2] - from[2]);
    const spacing = Math.max(this.options.radius * SPACING, 1e-5);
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

  end(): PaintDelta {
    this.ended = true;
    return this.mesh.endPaintRecord();
  }

  cancel(): void {
    this.mesh.revertPaint(this.end());
  }

  private dab(at: number[]): void {
    let center: [number, number, number] = [at[0], at[1], at[2]];
    if (this.options.snap) center = this.mesh.snapToSurface(center);
    const strength = this.options.strength * at[3];
    if (strength <= 0) return;
    const centers = [center];
    if (this.options.symmetry && center[0] !== 0) centers.push([-center[0], center[1], center[2]]);
    if (this.options.tool === 'brush') this.brushDab(centers, strength);
    else softenDab(this.mesh, centers, this.options.radius, this.options.hardness, strength);
  }

  private brushDab(centers: number[][], strength: number): void {
    const { radius, hardness } = this.options;
    const r2 = radius * radius;
    const changed = new Set<number>();
    for (const c of centers) {
      this.mesh.forVerticesInSphere(c[0], c[1], c[2], radius, (v, d2) => {
        const a = paintFalloff(d2, r2, hardness) * strength;
        if (a > (this.alpha.get(v) ?? 0)) {
          this.alpha.set(v, a);
          changed.add(v);
        }
      });
    }
    // Each vertex depends only on its own start paint and alpha, so the order does not matter.
    for (const v of changed) {
      this.mesh.paintAtStart(v, this.start);
      sample(this.resolved!, this.mesh, v, this.start, this.full);
      blendInto(this.mesh, v, this.start, this.full, this.alpha.get(v)!);
    }
  }
}

/** Blend each vertex's paint towards its neighbours' (soften colour edges). */
function softenDab(mesh: SculptMesh, centers: number[][], radius: number, hardness: number, strength: number): void {
  const r2 = radius * radius;
  const c = mesh.colors, s = mesh.surface, ns = mesh.neighbourStart, nl = mesh.neighbourList;
  const deltas = new Map<number, number[]>();
  for (const center of centers) {
    const found: number[] = [];
    const dist = new Map<number, number>();
    mesh.forVerticesInSphere(center[0], center[1], center[2], radius, (v, d2) => {
      found.push(v);
      dist.set(v, d2);
    });
    found.sort((a, b) => a - b);
    for (const v of found) {
      const t = Math.min(1, strength * paintFalloff(dist.get(v)!, r2, hardness) * SOFTEN_RATE);
      if (t <= 0) continue;
      const avg = [0, 0, 0, 0, 0];
      const start = ns[v], end = ns[v + 1];
      for (let k = start; k < end; k++) {
        const w = nl[k];
        avg[0] += c[w * 3]; avg[1] += c[w * 3 + 1]; avg[2] += c[w * 3 + 2];
        avg[3] += s[w * 2]; avg[4] += s[w * 2 + 1];
      }
      const n = Math.max(1, end - start);
      const cur = [c[v * 3], c[v * 3 + 1], c[v * 3 + 2], s[v * 2], s[v * 2 + 1]];
      let d = deltas.get(v);
      if (!d) deltas.set(v, (d = [0, 0, 0, 0, 0]));
      for (let k = 0; k < 5; k++) d[k] += (avg[k] / n - cur[k]) * t;
    }
  }
  for (const v of [...deltas.keys()].sort((a, b) => a - b)) {
    const d = deltas.get(v)!;
    mesh.setPaint(v, c[v * 3] + d[0], c[v * 3 + 1] + d[1], c[v * 3 + 2] + d[2], s[v * 2] + d[3], s[v * 2 + 1] + d[4], mesh.matIds[v]);
  }
}

// ---- whole model, fill, pick ------------------------------------------------------

/** Paint every vertex. */
export function paintAll(mesh: SculptMesh, target: PaintTarget): void {
  const res = resolve(target);
  const start: number[] = [], full: number[] = [];
  for (let v = 0; v < mesh.vertexCount; v++) {
    mesh.paintAtStart(v, start);
    sample(res, mesh, v, start, full);
    blendInto(mesh, v, start, full, 1);
  }
}

/** Triangles meeting at more than this angle are on either side of a sharp edge. */
const SHARP_EDGE_COS = Math.cos((35 * Math.PI) / 180);

/** Default for how different a colour may be and still count as the same part (0..1). */
export const FILL_TOLERANCE = 0.2;

/**
 * Colour a whole part in one go. A part is the area around `seed` that is
 * bounded by sharp edges, a change of material, or a clearly different colour.
 * Points on the bounding sharp edges are painted too, so the colour reaches the corner.
 */
export function fillPart(mesh: SculptMesh, seeds: number[], target: PaintTarget, tolerance = FILL_TOLERANCE): number {
  return paintMask(mesh, partMask(mesh, seeds, tolerance), target);
}

/**
 * The points of the part around each seed: bounded by sharp edges, a change of
 * material, or a clearly different colour (1 = in the part).
 */
export function partMask(mesh: SculptMesh, seeds: number[], tolerance = FILL_TOLERANCE): Uint8Array {
  const ns = mesh.neighbourStart, nl = mesh.neighbourList;
  // 0 unseen, 1 in the part, 2 not in it (different material or colour)
  const state = new Uint8Array(mesh.vertexCount);
  // Points on a sharp edge belong to the faces on both sides: include them, but do not spread from them.
  const sharp = new Int8Array(mesh.vertexCount).fill(-1);
  const onSharpEdge = (v: number) => {
    if (sharp[v] < 0) {
      sharp[v] = 0;
      for (let k = ns[v]; k < ns[v + 1]; k++) {
        if (mesh.edgeFlatness(v, nl[k]) < SHARP_EDGE_COS) {
          sharp[v] = 1;
          break;
        }
      }
    }
    return sharp[v] === 1;
  };
  const other: number[] = [];
  const tone = (c: number[]) => [Math.sqrt(Math.max(0, c[0])), Math.sqrt(Math.max(0, c[1])), Math.sqrt(Math.max(0, c[2]))];
  for (const seed of seeds) {
    if (state[seed] === 1) continue;
    mesh.paintAtStart(seed, other);
    const seedTone = tone(other);
    const seedMat = other[5];
    const queue = [seed];
    state[seed] = 1;
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      if (v !== seed && onSharpEdge(v)) continue;
      for (let k = ns[v]; k < ns[v + 1]; k++) {
        const w = nl[k];
        if (state[w] !== 0) continue;
        // Crossing a sharp edge leaves the part.
        if (mesh.edgeFlatness(v, w) < SHARP_EDGE_COS) continue;
        mesh.paintAtStart(w, other);
        const t = tone(other);
        if (other[5] !== seedMat || Math.hypot(t[0] - seedTone[0], t[1] - seedTone[1], t[2] - seedTone[2]) > tolerance) {
          state[w] = 2;
          continue;
        }
        state[w] = 1;
        queue.push(w);
      }
    }
  }
  const mask = new Uint8Array(mesh.vertexCount);
  for (let v = 0; v < mask.length; v++) mask[v] = state[v] === 1 ? 1 : 0;
  return mask;
}

/** Paint every point in a mask (1 = paint). Returns how many were painted. */
export function paintMask(mesh: SculptMesh, mask: ArrayLike<number>, target: PaintTarget): number {
  const res = resolve(target);
  const start: number[] = [], full: number[] = [];
  let painted = 0;
  for (let v = 0; v < mesh.vertexCount; v++) {
    if (!mask[v]) continue;
    mesh.paintAtStart(v, start);
    sample(res, mesh, v, start, full);
    blendInto(mesh, v, start, full, 1);
    painted++;
  }
  return painted;
}

/** The paint at the point of the model nearest to `at`. */
export function pickPaint(mesh: SculptMesh, at: ArrayLike<number>): { color: string; material: PresetName; roughness: number; metalness: number } {
  const v = mesh.nearestVertex(at);
  const c = mesh.colors;
  return {
    color: linearToHex(c[v * 3], c[v * 3 + 1], c[v * 3 + 2]),
    material: presetName(mesh.matIds[v]),
    roughness: Math.round(mesh.surface[v * 2] * 100) / 100,
    metalness: Math.round(mesh.surface[v * 2 + 1] * 100) / 100,
  };
}

// ---- smart wear --------------------------------------------------------------------

export type WearEffect = 'dirt_in_cracks' | 'worn_edges' | 'grime_from_below';
export const WEAR_EFFECTS: WearEffect[] = ['dirt_in_cracks', 'worn_edges', 'grime_from_below'];

export const WEAR_LABELS: Record<WearEffect, string> = {
  dirt_in_cracks: 'Dirt in cracks',
  worn_edges: 'Worn edges',
  grime_from_below: 'Grime from below',
};

export function isWearEffect(value: unknown): value is WearEffect {
  return typeof value === 'string' && (WEAR_EFFECTS as string[]).includes(value);
}

/**
 * How hollow (positive) or ridged (negative) the surface is at each vertex,
 * blurred over a few centimetres so a crack's whole width counts, not just
 * its bottom row of points.
 */
export function cavity(mesh: SculptMesh): Float32Array {
  const V = mesh.vertexCount;
  const p = mesh.positions, n = mesh.normals, ns = mesh.neighbourStart, nl = mesh.neighbourList;
  let k = new Float32Array(V);
  for (let v = 0; v < V; v++) {
    const i = v * 3;
    let ax = 0, ay = 0, az = 0, len = 0;
    const start = ns[v], end = ns[v + 1];
    for (let j = start; j < end; j++) {
      const w = nl[j] * 3;
      ax += p[w]; ay += p[w + 1]; az += p[w + 2];
      len += Math.hypot(p[w] - p[i], p[w + 1] - p[i + 1], p[w + 2] - p[i + 2]);
    }
    const count = Math.max(1, end - start);
    const mean = len / count || 1;
    const dx = ax / count - p[i], dy = ay / count - p[i + 1], dz = az / count - p[i + 2];
    k[v] = (dx * n[i] + dy * n[i + 1] + dz * n[i + 2]) / mean;
  }
  const box = mesh.bounds();
  const diag = box.max.distanceTo(box.min);
  const iterations = Math.max(1, Math.min(12, Math.round(Math.max(mesh.edgeLength, diag * 0.01) / mesh.edgeLength)));
  let next = new Float32Array(V);
  for (let it = 0; it < iterations; it++) {
    for (let v = 0; v < V; v++) {
      let sum = 0;
      const start = ns[v], end = ns[v + 1];
      for (let j = start; j < end; j++) sum += k[nl[j]];
      next[v] = 0.5 * k[v] + (0.5 * sum) / Math.max(1, end - start);
    }
    [k, next] = [next, k];
  }
  // Scale so the effect looks the same at every detail level: one blur pass halves a one-row crease.
  const gain = iterations ** 0.75;
  for (let v = 0; v < V; v++) k[v] *= gain;
  return k;
}

const DIRT = hexToLinear('#2a2018');
const GRIME = hexToLinear('#20231a');
const BARE_IRON = hexToLinear('#7d7f82');

/**
 * One-tap wear that reads the model's shape. `amount` 0..1.
 * - dirt_in_cracks darkens hollows and gaps between boards,
 * - worn_edges lightens sharp edges (and shows bare metal on rusty iron),
 * - grime_from_below darkens and dampens the lower part, as if it stood in a wet hold.
 */
export function applyWear(mesh: SculptMesh, effect: WearEffect, amount: number, mask: ArrayLike<number> | null = null): number {
  const V = mesh.vertexCount;
  const p = mesh.positions, c = mesh.colors, s = mesh.surface;
  const k = cavity(mesh);
  const box = mesh.bounds();
  const height = Math.max(1e-6, box.max.y - box.min.y);
  const rusty = presetId('rusty_iron');
  let changed = 0;
  for (let v = 0; v < V; v++) {
    if (mask && !mask[v]) continue;
    const i = v * 3;
    const x = p[i], y = p[i + 1], z = p[i + 2];
    // Uneven, so it looks like real wear and not a stencil.
    const vary = 0.45 + 0.9 * (0.7 * noise3(x * 18, y * 18, z * 18) + 0.3 * noise3(x * 60 + 7, y * 60 + 3, z * 60 + 1));
    let m: number;
    if (effect === 'dirt_in_cracks') m = smoothstep(0.02, 0.22, k[v]);
    else if (effect === 'worn_edges') m = smoothstep(0.04, 0.3, -k[v]);
    else {
      // A damp tide line about halfway up, ragged, with dirt creeping higher in the cracks.
      const h = (y - box.min.y) / height;
      const edge = 0.5 + (noise3(x * 9, y * 2, z * 9) - 0.5) * 0.35;
      m = Math.min(1, smoothstep(edge, edge * 0.35, h) + 0.6 * smoothstep(0.02, 0.22, k[v]) * smoothstep(0.85, 0.1, h));
    }
    m = Math.min(1, m * vary) * amount;
    if (m <= 0.002) continue;
    let r = c[i], g = c[i + 1], b = c[i + 2], rough = s[v * 2], metal = s[v * 2 + 1];
    if (effect === 'dirt_in_cracks') {
      const t = m * 0.85;
      r += (r * 0.25 + DIRT[0] * 0.5 - r) * t;
      g += (g * 0.25 + DIRT[1] * 0.5 - g) * t;
      b += (b * 0.25 + DIRT[2] * 0.5 - b) * t;
      rough += (0.95 - rough) * m * 0.5;
    } else if (effect === 'worn_edges') {
      if (mesh.matIds[v] === rusty) {
        r += (BARE_IRON[0] - r) * m; g += (BARE_IRON[1] - g) * m; b += (BARE_IRON[2] - b) * m;
        rough += (0.4 - rough) * m;
        metal += (0.9 - metal) * m;
      } else {
        const t = m * 0.8;
        r += (Math.min(1, r * 1.9 + 0.03) - r) * t;
        g += (Math.min(1, g * 1.9 + 0.03) - g) * t;
        b += (Math.min(1, b * 1.9 + 0.025) - b) * t;
        rough += (rough * 0.85 - rough) * m;
      }
    } else {
      const t = Math.min(1, m * 1.5);
      r += (r * 0.2 + GRIME[0] * 0.5 - r) * t;
      g += (g * 0.2 + GRIME[1] * 0.5 - g) * t;
      b += (b * 0.2 + GRIME[2] * 0.5 - b) * t;
      // Damp: a little shinier.
      rough += (0.38 - rough) * m * 0.6;
    }
    mesh.setPaint(v, r, g, b, rough, metal, mesh.matIds[v]);
    changed++;
  }
  return changed;
}
