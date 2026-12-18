import type { RawMesh } from './mesh/baseMeshes';
import type { SculptMesh } from './mesh/SculptMesh';
import {
  PartError, findPartSlots, isPartKind, mirrorLimbSlot, mirrorSlot, staying,
  type AnySlot, type HandSlot, type HeadSlot, type LimbSlot, type PartKind, type TorsoSlot,
} from './parts';
import type { Rig } from './rig';
import type { Vec3 } from './types';

/**
 * Your own parts: a head, hand, foot, torso, arm or leg you sculpted, saved so
 * it can go on other figures. A part is kept in its slot's own frame (the
 * wrist, the hip, the chin …) and in that slot's size, so on another figure it
 * lands in the same place and grows or shrinks with the figure. Where it joins
 * the body, it is fitted to the new body's width there; Melt joins then hides
 * the line. A right hand or foot is kept as a left one and mirrored.
 *
 * The saved part goes into the project's step as it is, so the project stays
 * complete on its own: it opens the same on any device, library or not.
 */

export const PART_FORMAT = 'clay-part';

/** What can be kept in the library: the body parts, and noses and ears (kept as a shape on the head, see features.ts). */
export type LibraryKind = PartKind | 'nose' | 'ear';
export const isLibraryKind = (v: unknown): v is LibraryKind => v === 'nose' || v === 'ear' || isPartKind(v);

export interface SavedPart {
  format: typeof PART_FORMAT;
  version: 1;
  name: string;
  kind: LibraryKind;
  points: number;
  triangles: number;
  /** Names of the expressions it carries (a head saved with its faces). */
  expressions: string[];
  /** Where it joins the body, in the part's own frame: the middle of each cut and the way into the part. */
  openings: { at: Vec3; n: Vec3 }[];
  /** The mesh, packed (base64). */
  data: string;
}

/** A saved part in the library, with a picture for its card. */
export interface LibraryEntry extends SavedPart {
  saved: string;
  picture?: string;
}

/** Where saved parts are kept: in memory for scripts and tests; the app keeps them on the device. */
export interface PartLibrary {
  list(): LibraryEntry[];
  get(name: string): LibraryEntry | undefined;
  put(entry: LibraryEntry): void;
  remove(name: string): boolean;
}

export class MemoryLibrary implements PartLibrary {
  protected entries = new Map<string, LibraryEntry>();
  list(): LibraryEntry[] {
    return [...this.entries.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  get(name: string): LibraryEntry | undefined {
    return this.entries.get(name);
  }
  put(entry: LibraryEntry): void {
    this.entries.set(entry.name, entry);
  }
  remove(name: string): boolean {
    return this.entries.delete(name);
  }
}

export function isSavedPart(v: unknown): v is SavedPart {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  return p.format === PART_FORMAT && p.version === 1 && typeof p.name === 'string' && isLibraryKind(p.kind) &&
    typeof p.data === 'string' && Array.isArray(p.openings) && Array.isArray(p.expressions);
}

export function isLibraryEntry(v: unknown): v is LibraryEntry {
  return isSavedPart(v) && typeof (v as LibraryEntry).saved === 'string';
}

/** A part as a file of its own (.clay-part), to move it to another device or give it to someone. */
export const PART_FILE_EXTENSION = '.clay-part';

export function partFileText(entry: LibraryEntry): string {
  return JSON.stringify(entry);
}

export class PartFileError extends Error {}

/** Read a .clay-part file. Its picture is kept only if it is a picture. */
export function parsePartFile(text: string): LibraryEntry {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new PartFileError('This file is not a Clay part.');
  }
  if (!isSavedPart(data)) throw new PartFileError('This file is not a Clay part.');
  const entry = data as LibraryEntry;
  const name = entry.name.trim().slice(0, 40) || 'Part';
  const picture = typeof entry.picture === 'string' && entry.picture.startsWith('data:image/') ? entry.picture : undefined;
  return { ...partOnly({ ...entry, name }), saved: typeof entry.saved === 'string' ? entry.saved : new Date().toISOString(), ...(picture ? { picture } : {}) };
}

/** Just the part, without what only the library card needs. */
export function partOnly(p: SavedPart): SavedPart {
  const { format, version, name, kind, points, triangles, expressions, openings, data } = p;
  return { format, version, name, kind, points, triangles, expressions, openings, data };
}

// ---- frames ---------------------------------------------------------------

interface Frame {
  o: Vec3;
  ax: [Vec3, Vec3, Vec3];
  sc: Vec3;
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v: readonly number[]): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mirrorV = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];

/** Axes along a limb: along it, then up (or, for a leg or foot that points down, forward), then across. */
function limbAxes(d: Vec3): [Vec3, Vec3, Vec3] {
  const ref: Vec3 = Math.abs(d[1]) > 0.7 ? [0, 0, 1] : [0, 1, 0];
  const t = dot(ref, d);
  const u = norm([ref[0] - t * d[0], ref[1] - t * d[1], ref[2] - t * d[2]]);
  return [d, u, cross(d, u)];
}

const IDENTITY: [Vec3, Vec3, Vec3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function frameOf(kind: PartKind, slot: AnySlot, k: number): Frame {
  if (kind === 'head') {
    const s = slot as HeadSlot;
    return { o: [0, s.chin, s.z], ax: IDENTITY, sc: [s.height, s.height, s.height] };
  }
  if (kind === 'torso') {
    const s = slot as TorsoSlot;
    return { o: [0, s.hipY, s.z], ax: IDENTITY, sc: [Math.abs(s.arm.at[0]), s.neckY - s.hipY, k] };
  }
  if (kind === 'arm' || kind === 'leg') {
    const s = slot as LimbSlot;
    return { o: s.root, ax: limbAxes(s.dir), sc: [s.length, k, k] };
  }
  const s = slot as HandSlot;
  return { o: s.wrist, ax: limbAxes(s.dir), sc: [s.length, s.length, s.length] };
}

function toWorld(f: Frame, l: ArrayLike<number>): Vec3 {
  const out: Vec3 = [f.o[0], f.o[1], f.o[2]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[j] += f.ax[i][j] * l[i] * f.sc[i];
  return out;
}

function vecToWorld(f: Frame, l: ArrayLike<number>): Vec3 {
  const out: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[j] += f.ax[i][j] * l[i] * f.sc[i];
  return out;
}

function toLocal(f: Frame, q: readonly number[]): Vec3 {
  const d = [q[0] - f.o[0], q[1] - f.o[1], q[2] - f.o[2]];
  return [dot(d, f.ax[0]) / f.sc[0], dot(d, f.ax[1]) / f.sc[1], dot(d, f.ax[2]) / f.sc[2]];
}

function vecToLocal(f: Frame, d: readonly number[]): Vec3 {
  return [dot(d, f.ax[0]) / f.sc[0], dot(d, f.ax[1]) / f.sc[1], dot(d, f.ax[2]) / f.sc[2]];
}

interface Join {
  at: Vec3;
  /** From the body into the part. */
  n: Vec3;
}

/** Where a part in a slot meets the rest of the body. */
function openingsOf(kind: PartKind, slot: AnySlot): Join[] {
  if (kind === 'head') {
    const s = slot as HeadSlot;
    return [{ at: [0, s.cutY, s.z], n: [0, 1, 0] }];
  }
  if (kind === 'torso') {
    const s = slot as TorsoSlot;
    const inward = (d: Vec3): Vec3 => [-d[0], -d[1], -d[2]];
    return [
      { at: s.neck.at, n: inward(s.neck.dir) },
      { at: s.arm.at, n: inward(s.arm.dir) },
      { at: mirrorV(s.arm.at), n: inward(mirrorV(s.arm.dir)) },
      { at: s.leg.at, n: inward(s.leg.dir) },
      { at: mirrorV(s.leg.at), n: inward(mirrorV(s.leg.dir)) },
    ];
  }
  if (kind === 'arm' || kind === 'leg') {
    const s = slot as LimbSlot;
    return [{ at: s.root, n: s.dir }, { at: s.end, n: [-s.dir[0], -s.dir[1], -s.dir[2]] }];
  }
  const s = slot as HandSlot;
  return [{ at: s.wrist, n: s.dir }];
}

function sided(kind: PartKind): boolean {
  return kind === 'hand' || kind === 'foot' || kind === 'arm' || kind === 'leg';
}

function mirrorAny(kind: PartKind, slot: AnySlot): AnySlot {
  return kind === 'arm' || kind === 'leg' ? mirrorLimbSlot(slot as LimbSlot) : mirrorSlot(slot as HandSlot);
}

function figureScale(mesh: SculptMesh): number {
  const box = mesh.bounds();
  return (box.max.y - box.min.y) / 1.75;
}

// ---- packing ----------------------------------------------------------------

interface PartMesh {
  positions: Float32Array;
  index: Uint32Array;
  colors: Float32Array;
  surface: Float32Array;
  matIds: Uint8Array;
  deltas: Float32Array[];
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const pad4 = (n: number) => (n + 3) & ~3;

function pack(m: PartMesh): string {
  const V = m.positions.length / 3, T = m.index.length / 3, E = m.deltas.length;
  const small = V <= 0xffff;
  let size = 16 + V * 12;
  const colAt = size; size += pad4(V * 6);
  const surfAt = size; size += pad4(V * 2);
  const matAt = size; size += pad4(V);
  const idxAt = size; size += pad4(T * 3 * (small ? 2 : 4));
  const delAt = size; size += E * V * 12;
  const buf = new ArrayBuffer(size);
  const head = new Uint32Array(buf, 0, 4);
  head.set([V, T, E, small ? 1 : 0]);
  new Float32Array(buf, 16, V * 3).set(m.positions);
  const col = new Uint16Array(buf, colAt, V * 3);
  for (let i = 0; i < V * 3; i++) col[i] = Math.round(Math.min(1, Math.max(0, m.colors[i])) * 65535);
  const surf = new Uint8Array(buf, surfAt, V * 2);
  for (let i = 0; i < V * 2; i++) surf[i] = Math.round(Math.min(1, Math.max(0, m.surface[i])) * 255);
  new Uint8Array(buf, matAt, V).set(m.matIds);
  if (small) new Uint16Array(buf, idxAt, T * 3).set(m.index);
  else new Uint32Array(buf, idxAt, T * 3).set(m.index);
  for (let e = 0; e < E; e++) new Float32Array(buf, delAt + e * V * 12, V * 3).set(m.deltas[e]);
  return toBase64(new Uint8Array(buf));
}

function unpack(text: string): PartMesh {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(text);
  } catch {
    throw new PartError('This saved part is damaged and cannot be read.');
  }
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (buf.byteLength < 16) throw new PartError('This saved part is damaged and cannot be read.');
  const [V, T, E, small] = new Uint32Array(buf, 0, 4);
  let size = 16 + V * 12;
  const colAt = size; size += pad4(V * 6);
  const surfAt = size; size += pad4(V * 2);
  const matAt = size; size += pad4(V);
  const idxAt = size; size += pad4(T * 3 * (small ? 2 : 4));
  const delAt = size; size += E * V * 12;
  if (size !== buf.byteLength || !V || !T) throw new PartError('This saved part is damaged and cannot be read.');
  const positions = new Float32Array(new Float32Array(buf, 16, V * 3));
  const col = new Uint16Array(buf, colAt, V * 3);
  const colors = new Float32Array(V * 3);
  for (let i = 0; i < V * 3; i++) colors[i] = col[i] / 65535;
  const surf = new Uint8Array(buf, surfAt, V * 2);
  const surface = new Float32Array(V * 2);
  for (let i = 0; i < V * 2; i++) surface[i] = surf[i] / 255;
  const matIds = new Uint8Array(new Uint8Array(buf, matAt, V));
  const index = Uint32Array.from(small ? new Uint16Array(buf, idxAt, T * 3) : new Uint32Array(buf, idxAt, T * 3));
  for (let i = 0; i < index.length; i++) if (index[i] >= V) throw new PartError('This saved part is damaged and cannot be read.');
  const deltas: Float32Array[] = [];
  for (let e = 0; e < E; e++) deltas.push(new Float32Array(new Float32Array(buf, delAt + e * V * 12, V * 3)));
  return { positions, index, colors, surface, matIds, deltas };
}

// ---- saving ---------------------------------------------------------------

export interface PartSource {
  mesh: SculptMesh;
  rig: Rig | null;
  /** Where parts went before (used only without human bones). */
  anchors: ReadonlyMap<string, [Vec3, Vec3]>;
  regions: ReadonlyMap<string, Uint8Array>;
  expressions: readonly { name: string; delta: Float32Array }[];
}

/**
 * Take a part off the figure as a saved part: the part's region if it was put
 * on, or else what is in its slot. Where it is open (melted on), each opening
 * gets a short stub into the body, so it goes on closed.
 */
export function savePart(src: PartSource, kind: PartKind, side: 'left' | 'right', name: string): SavedPart {
  const mesh = src.mesh;
  const k = figureScale(mesh);
  const [job] = findPartSlots(mesh, src.rig, src.anchors, kind, sided(kind) ? side : 'left', src.regions.get('head') ?? null);
  const V = mesh.vertexCount, p = mesh.positions;
  const region = src.regions.get(job.region);
  const marked = new Uint8Array(V);
  const idx = mesh.index;
  // A part put on and not melted is a closed piece of its own: take it, less what reaches into the body.
  let whole = !!region;
  for (let t = 0; whole && t < idx.length; t += 3) {
    const a = region![idx[t]], b = region![idx[t + 1]], c = region![idx[t + 2]];
    if (a !== b || b !== c) whole = false;
  }
  if (whole) {
    const cuts = openingsOf(kind, job.slot);
    for (let v = 0; v < V; v++) {
      if (!region![v]) continue;
      const beyond = cuts.some((j) => (p[v * 3] - j.at[0]) * j.n[0] + (p[v * 3 + 1] - j.at[1]) * j.n[1] + (p[v * 3 + 2] - j.at[2]) * j.n[2] < 0);
      if (!beyond) marked[v] = 1;
    }
  } else {
    // Melted on, or the figure's own: what is in the slot (where it melted, a region's edge
    // is ragged; the slot's is clean). A head is taken from where the neck is narrowest
    // (lower down, the shoulders may reach up beside it); its tube still reaches down past
    // the cut, as a new head's does.
    const from = kind === 'head' ? narrowestNeck(mesh, job.slot as HeadSlot, k) : -Infinity;
    for (let v = 0; v < V; v++) if (job.slot.inSlot(p, v) && p[v * 3 + 1] > from) marked[v] = 1;
  }

  // Only the part itself: the largest connected piece of what is marked (not, say, the tops of the shoulders beside the neck).
  {
    const parent = new Int32Array(V).fill(-1);
    const find = (v: number): number => {
      while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v]; }
      return v;
    };
    for (let v = 0; v < V; v++) if (marked[v]) parent[v] = v;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      if (!marked[a] || !marked[b] || !marked[c]) continue;
      const r = find(a);
      parent[find(b)] = r;
      parent[find(c)] = find(r);
    }
    const size = new Map<number, number>();
    for (let v = 0; v < V; v++) if (marked[v]) size.set(find(v), (size.get(find(v)) ?? 0) + 1);
    let best = -1, most = 0;
    for (const [r, c] of size) if (c > most) { most = c; best = r; }
    for (let v = 0; v < V; v++) if (marked[v] && find(v) !== best) marked[v] = 0;
  }

  // The part's triangles and points.
  const map = new Int32Array(V).fill(-1);
  const tris: number[] = [];
  let n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (!marked[a] || !marked[b] || !marked[c]) continue;
    for (const v of [a, b, c]) if (map[v] < 0) map[v] = n++;
    tris.push(map[a], map[b], map[c]);
  }
  if (n < 30) throw new PartError(`There is no ${kind} here to save.`);
  const pos: number[] = new Array(n * 3), col: number[] = new Array(n * 3), surf: number[] = new Array(n * 2), mat: number[] = new Array(n);
  const moving = src.expressions.filter((e) => {
    for (let v = 0; v < V; v++) if (map[v] >= 0 && (e.delta[v * 3] || e.delta[v * 3 + 1] || e.delta[v * 3 + 2])) return true;
    return false;
  });
  const dels: number[][] = moving.map(() => new Array(n * 3));
  const right = sided(kind) && job.slot && 'side' in job.slot && job.slot.side === 'right';
  const sx = right ? -1 : 1;
  for (let v = 0; v < V; v++) {
    const m = map[v];
    if (m < 0) continue;
    pos[m * 3] = p[v * 3] * sx; pos[m * 3 + 1] = p[v * 3 + 1]; pos[m * 3 + 2] = p[v * 3 + 2];
    for (let i = 0; i < 3; i++) col[m * 3 + i] = mesh.colors[v * 3 + i];
    surf[m * 2] = mesh.surface[v * 2]; surf[m * 2 + 1] = mesh.surface[v * 2 + 1];
    mat[m] = mesh.matIds[v];
    moving.forEach((e, i) => {
      dels[i][m * 3] = e.delta[v * 3] * sx; dels[i][m * 3 + 1] = e.delta[v * 3 + 1]; dels[i][m * 3 + 2] = e.delta[v * 3 + 2];
    });
  }
  if (right) for (let t = 0; t < tris.length; t += 3) [tris[t + 1], tris[t + 2]] = [tris[t + 2], tris[t + 1]];
  const slot = right ? mirrorAny(kind, job.slot) : job.slot;
  const joins = openingsOf(kind, slot);
  closeOpenings(pos, tris, col, surf, mat, dels, joins, k);

  // Into the slot's own frame.
  const f = frameOf(kind, slot, k);
  const N = pos.length / 3;
  const positions = new Float32Array(N * 3);
  for (let v = 0; v < N; v++) positions.set(toLocal(f, [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]), v * 3);
  const deltas = dels.map((d) => {
    const out = new Float32Array(N * 3);
    for (let v = 0; v < N; v++) out.set(vecToLocal(f, [d[v * 3], d[v * 3 + 1], d[v * 3 + 2]]), v * 3);
    return out;
  });
  const data = pack({
    positions, index: Uint32Array.from(tris), colors: Float32Array.from(col), surface: Float32Array.from(surf),
    matIds: Uint8Array.from(mat), deltas,
  });
  return {
    format: PART_FORMAT, version: 1, name, kind, points: N, triangles: tris.length / 3,
    expressions: moving.map((e) => e.name),
    openings: joins.map((j) => ({ at: round(toLocal(f, j.at)), n: round(norm(vecToLocal(f, j.n))) })),
    data,
  };
}

/** Between the cut and the chin, the height where the neck is narrowest. */
function narrowestNeck(mesh: SculptMesh, slot: HeadSlot, k: number): number {
  const p = mesh.positions, V = mesh.vertexCount;
  let best = slot.cutY, bestR = Infinity;
  for (let i = 0; i <= 12; i++) {
    const y0 = slot.cutY + ((slot.chin - slot.cutY) * i) / 12;
    let r = 0, m = 0;
    for (let v = 0; v < V; v++) {
      if (Math.abs(p[v * 3 + 1] - y0) > 0.004 * k) continue;
      const d = Math.hypot(p[v * 3], p[v * 3 + 2] - slot.z);
      if (d < 0.15 * k) { r = Math.max(r, d); m++; }
    }
    if (m && r < bestR) { bestR = r; best = y0; }
  }
  return best;
}

const round = (v: Vec3): Vec3 => [+v[0].toFixed(6), +v[1].toFixed(6), +v[2].toFixed(6)];

/**
 * Close the holes left where the part was cut from a melted body: near an
 * opening, a short tube goes on into the body first (so the part still reaches
 * in, as a new part does); any other hole is just closed.
 */
function closeOpenings(
  pos: number[], tris: number[], col: number[], surf: number[], mat: number[], dels: number[][], joins: Join[], k: number,
): void {
  const V = pos.length / 3;
  const edges = new Set<number>();
  for (let t = 0; t < tris.length; t += 3) {
    for (let i = 0; i < 3; i++) edges.add(tris[t + i] * V + tris[t + ((i + 1) % 3)]);
  }
  const rim: [number, number][] = [];
  for (let t = 0; t < tris.length; t += 3) {
    for (let i = 0; i < 3; i++) {
      const a = tris[t + i], b = tris[t + ((i + 1) % 3)];
      if (!edges.has(b * V + a)) rim.push([a, b]);
    }
  }
  if (!rim.length) return;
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
  const addPoint = (q: number[], like: number[]): number => {
    const id = pos.length / 3;
    pos.push(q[0], q[1], q[2]);
    let c0 = 0, c1 = 0, c2 = 0, s0 = 0, s1 = 0;
    for (const v of like) {
      c0 += col[v * 3]; c1 += col[v * 3 + 1]; c2 += col[v * 3 + 2];
      s0 += surf[v * 2]; s1 += surf[v * 2 + 1];
    }
    const m = like.length;
    col.push(c0 / m, c1 / m, c2 / m);
    surf.push(s0 / m, s1 / m);
    mat.push(mat[like[0]]);
    for (const d of dels) d.push(0, 0, 0);
    return id;
  };
  const centreOf = new Map<number, number>();
  const ring = new Map<number, number>();
  const stub = 0.04 * k;
  for (const [r, verts] of holes) {
    const c = [0, 0, 0];
    for (const v of verts) for (let i = 0; i < 3; i++) c[i] += pos[v * 3 + i] / verts.length;
    let best: Join | null = null, bestD = 0.2 * k;
    for (const j of joins) {
      const d = Math.hypot(c[0] - j.at[0], c[1] - j.at[1], c[2] - j.at[2]);
      if (d < bestD) { bestD = d; best = j; }
    }
    if (best) {
      // The tube ends flat, a little way past the cut.
      const j = best;
      const depth = (q: number[]) => (q[0] - j.at[0]) * j.n[0] + (q[1] - j.at[1]) * j.n[1] + (q[2] - j.at[2]) * j.n[2] + stub;
      const sunk = (q: number[]) => {
        const s = Math.max(depth(q), 0.5 * stub);
        return [q[0] - j.n[0] * s, q[1] - j.n[1] * s, q[2] - j.n[2] * s];
      };
      const mid = sunk(c);
      for (const v of verts) {
        const q = sunk([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
        ring.set(v, addPoint(q, [v]));
      }
      centreOf.set(r, addPoint(mid, verts));
    } else {
      centreOf.set(r, addPoint(c, verts));
    }
  }
  for (const [a, b] of rim) {
    const centre = centreOf.get(find(a))!;
    const ra = ring.get(a), rb = ring.get(b);
    if (ra !== undefined && rb !== undefined) {
      tris.push(b, a, ra, b, ra, rb, rb, ra, centre);
    } else {
      tris.push(b, a, centre);
    }
  }
}

// ---- putting on -----------------------------------------------------------

export interface PlacedPart {
  mesh: RawMesh;
  expressions: { name: string; delta: Float32Array }[];
}

/**
 * A saved part for a slot, in the model's space: moved and sized into the
 * slot, mirrored for the right side, and fitted to the body's width where it
 * joins (so the join is close enough to melt).
 */
export function placePart(body: RawMesh, slot: AnySlot, saved: SavedPart & { kind: PartKind }, k: number, share: number): PlacedPart {
  const kind = saved.kind;
  const m = unpack(saved.data);
  const right = sided(kind) && 'side' in slot && slot.side === 'right';
  const canon = right ? mirrorAny(kind, slot) : slot;
  const f = frameOf(kind, canon, k);
  const V = m.positions.length / 3;
  const sx = right ? -1 : 1;
  const p = new Float32Array(V * 3);
  for (let v = 0; v < V; v++) {
    const q = toWorld(f, m.positions.subarray(v * 3, v * 3 + 3));
    p[v * 3] = q[0] * sx; p[v * 3 + 1] = q[1]; p[v * 3 + 2] = q[2];
  }
  const index = new Uint32Array(m.index);
  if (right) for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  const expressions = m.deltas.map((d, e) => {
    const out = new Float32Array(V * 3);
    for (let v = 0; v < V; v++) {
      const q = vecToWorld(f, d.subarray(v * 3, v * 3 + 3));
      out[v * 3] = q[0] * sx; out[v * 3 + 1] = q[1]; out[v * 3 + 2] = q[2];
    }
    return { name: saved.expressions[e] ?? `Expression ${e + 1}`, delta: out };
  });

  // Fit each join to the body's width there.
  const targets = openingsOf(kind, slot);
  const limb = kind === 'arm' || kind === 'leg';
  saved.openings.forEach((o, i) => {
    const want = targets[i];
    if (!want) return;
    // At the wrist or ankle, the hand or foot fits the limb (as for a ready-made limb), not the other way.
    if (limb && i === 1) return;
    let at = toWorld(f, o.at), n = norm(vecToWorld(f, o.n));
    if (right) { at = mirrorV(at); n = mirrorV(n); }
    fitJoin(p, body.positions, at, n, want, k);
  });
  if (limb) fitEnd(body, p, slot as LimbSlot, staying(body, slot.inSlot, share), k);

  return {
    mesh: { positions: p, base: new Float32Array(p), index, colors: m.colors, surface: m.surface, matIds: m.matIds },
    expressions,
  };
}

/** The middle and outer width of a mesh across a plane: the round shape that fits its outside. */
function across(
  p: Float32Array, at: Vec3, n: Vec3, side: number, k: number, keep: (v: number) => boolean = () => true, maxR = 0.2 * k,
): { c: Vec3; r: number } | null {
  const V = p.length / 3;
  for (const b of [0.006, 0.012, 0.025, 0.05]) {
    const band = b * k;
    const pts: number[] = [];
    for (let v = 0; v < V; v++) {
      if ((side && p[v * 3] * side < 0.01 * k) || !keep(v)) continue;
      const x = p[v * 3] - at[0], y = p[v * 3 + 1] - at[1], z = p[v * 3 + 2] - at[2];
      const s = x * n[0] + y * n[1] + z * n[2];
      if (Math.abs(s) <= band && x * x + y * y + z * z - s * s < maxR * maxR) pts.push(v);
    }
    if (pts.length < 12) continue;
    const dist = (c: Vec3, v: number) => {
      const x = p[v * 3] - c[0], y = p[v * 3 + 1] - c[1], z = p[v * 3 + 2] - c[2];
      const s = x * n[0] + y * n[1] + z * n[2];
      return Math.sqrt(Math.max(0, x * x + y * y + z * z - s * s));
    };
    const centroid = (list: number[]): Vec3 => {
      const c: Vec3 = [0, 0, 0];
      for (const v of list) for (let i = 0; i < 3; i++) c[i] += p[v * 3 + i] / list.length;
      return c;
    };
    const p90 = (c: Vec3, list: number[]) => {
      const d = list.map((v) => dist(c, v)).sort((a, z) => a - z);
      return d[Math.floor(0.9 * (d.length - 1))];
    };
    let c = centroid(pts);
    // Points well inside (a part's stub within the body) do not count.
    const outer = pts.filter((v) => dist(c, v) > 0.6 * p90(c, pts));
    if (outer.length >= 8) c = centroid(outer);
    const r = p90(c, outer.length >= 8 ? outer : pts);
    if (r > 0) return { c, r };
  }
  return null;
}

const smooth01 = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Narrow or widen the hand or foot beyond a limb put on, from where it begins,
 * to the limb's width at the wrist or ankle.
 */
function fitEnd(body: RawMesh, part: Float32Array, slot: LimbSlot, stays: (v: number) => boolean, k: number): void {
  const P = body.positions, d = slot.dir, end = slot.end;
  const maxR = (slot.kind === 'arm' ? 0.1 : 0.15) * k;
  const keep = (v: number) => stays(v) && !slot.inSlot(P, v);
  const src = across(part, end, d, 0, k);
  if (!src) return;
  const local = (v: number, o: Vec3): [number, number] => {
    const x = P[v * 3] - o[0], y = P[v * 3 + 1] - o[1], z = P[v * 3 + 2] - o[2];
    const t = x * d[0] + y * d[1] + z * d[2];
    return [t, x * x + y * y + z * z - t * t];
  };
  let in1 = Infinity;
  for (let v = 0; v < P.length / 3; v++) {
    if (!keep(v)) continue;
    const [t, lat2] = local(v, end);
    if (t >= -0.002 * k && t < 0.1 * k && lat2 < 0.64 * maxR * maxR) in1 = Math.min(in1, t);
  }
  if (!Number.isFinite(in1)) return;
  const from: Vec3 = [end[0] + d[0] * in1, end[1] + d[1] * in1, end[2] + d[2] * in1];
  const probe: Vec3 = [from[0] + d[0] * 0.006 * k, from[1] + d[1] * 0.006 * k, from[2] + d[2] * 0.006 * k];
  const far = across(P, probe, d, 0, k, keep);
  if (!far) return;
  // A little wider than the limb, so the limb's end goes into it.
  const scale = Math.min(1.6, Math.max(0.4, (1.08 * src.r) / far.r));
  const fall = (slot.kind === 'arm' ? 0.035 : 0.12) * k;
  const moves: [number, number][] = [];
  for (let v = 0; v < P.length / 3; v++) {
    if (!keep(v)) continue;
    const [t, lat2] = local(v, from);
    if (t < -0.002 * k || t > fall || lat2 > maxR * maxR) continue;
    moves.push([v, scale + (1 - scale) * smooth01(0, fall, t)]);
  }
  const c = far.c;
  for (const q of body.base && body.base !== P ? [P, body.base] : [P]) {
    for (const [v, f] of moves) {
      const qx = q[v * 3] - c[0], qy = q[v * 3 + 1] - c[1], qz = q[v * 3 + 2] - c[2];
      const s = qx * d[0] + qy * d[1] + qz * d[2];
      q[v * 3] = c[0] + s * d[0] + (qx - s * d[0]) * f;
      q[v * 3 + 1] = c[1] + s * d[1] + (qy - s * d[1]) * f;
      q[v * 3 + 2] = c[2] + s * d[2] + (qz - s * d[2]) * f;
    }
  }
}

/** Move and widen or narrow the part near a join, so it meets the body there. */
function fitJoin(p: Float32Array, body: Float32Array, at: Vec3, n: Vec3, want: Join, k: number): void {
  const side = Math.abs(want.at[0]) > 0.03 * k ? Math.sign(want.at[0]) : 0;
  const src = across(p, at, n, side, k);
  if (!src) return;
  // Only the body right around the join (not the shoulders beside a neck).
  const dst = across(body, want.at, want.n, side, k, () => true, 1.6 * src.r);
  if (!dst) return;
  const d = [dst.c[0] - src.c[0], dst.c[1] - src.c[1], dst.c[2] - src.c[2]];
  const along = dot(d, n), plane = dot([want.at[0] - at[0], want.at[1] - at[1], want.at[2] - at[2]], n);
  const move = [d[0] - along * n[0] + plane * n[0], d[1] - along * n[1] + plane * n[1], d[2] - along * n[2] + plane * n[2]];

  // The outline around the join, direction by direction: the part's just inside its cut, the
  // body's just outside it (the rim the part must cover).
  const u = norm(Math.abs(n[1]) > 0.7 ? [n[1], -n[0], 0] : [-n[2], 0, n[0]]);
  const w2 = cross(n, u);
  const outline = (q: Float32Array, c: Vec3, lo: number, hi: number, maxR: number): number[] => {
    const bins = new Array(BINS).fill(0);
    for (const band of [0.012, 0.025, 0.05]) {
      for (let v = 0; v < q.length / 3; v++) {
        if (side && q[v * 3] * side < 0.01 * k) continue;
        const x = q[v * 3] - c[0], y = q[v * 3 + 1] - c[1], z = q[v * 3 + 2] - c[2];
        const s = x * n[0] + y * n[1] + z * n[2];
        if (s < lo * band * k || s > hi * band * k) continue;
        const a = x * u[0] + y * u[1] + z * u[2], b = x * w2[0] + y * w2[1] + z * w2[2];
        const r = Math.hypot(a, b);
        if (r > maxR) continue;
        const i = Math.floor(((Math.atan2(b, a) / (2 * Math.PI)) + 1) * BINS) % BINS;
        bins[i] = Math.max(bins[i], r);
      }
      if (bins.filter((r) => r > 0).length >= BINS / 2) break;
    }
    return fillBins(bins);
  };
  // In the part's own place: the body's outline is measured around its own middle, then laid over the part's.
  const srcBins = outline(p, src.c, 0, 1, 2 * src.r);
  const dstBins = outline(body, dst.c, -1, 0, 1.6 * src.r);
  if (!srcBins.length || !dstBins.length) return;
  // A little inside the body's rim, so the part goes through the cut (not along the body's side) and melts cleanly.
  const ratio = srcBins.map((r, i) => Math.min(1.5, Math.max(0.7, (0.95 * dstBins[i]) / r)));
  const fall = Math.max(0.8 * src.r, 0.03 * k);
  const V = p.length / 3;
  for (let v = 0; v < V; v++) {
    const x = p[v * 3] - src.c[0], y = p[v * 3 + 1] - src.c[1], z = p[v * 3 + 2] - src.c[2];
    const s = x * n[0] + y * n[1] + z * n[2];
    if (s >= fall) continue;
    const rx = x - s * n[0], ry = y - s * n[1], rz = z - s * n[2];
    const lat = Math.hypot(rx, ry, rz);
    let w = 1 - smooth01(0, fall, s);
    w *= 1 - smooth01(3 * src.r, 4 * src.r, lat);
    if (side) w *= smooth01(0, 0.03 * k, p[v * 3] * side);
    if (w <= 0) continue;
    const a = rx * u[0] + ry * u[1] + rz * u[2], b = rx * w2[0] + ry * w2[1] + rz * w2[2];
    const f = ((Math.atan2(b, a) / (2 * Math.PI)) + 1) * BINS;
    const i0 = Math.floor(f - 0.5), t = f - 0.5 - i0;
    const r = ratio[((i0 % BINS) + BINS) % BINS] * (1 - t) + ratio[(((i0 + 1) % BINS) + BINS) % BINS] * t;
    p[v * 3] += w * (move[0] + (r - 1) * rx);
    p[v * 3 + 1] += w * (move[1] + (r - 1) * ry);
    p[v * 3 + 2] += w * (move[2] + (r - 1) * rz);
  }
}

const BINS = 24;

/** Fill empty direction bins from their neighbours and smooth them; empty if too few are known. */
function fillBins(bins: number[]): number[] {
  const known = bins.map((r, i) => (r > 0 ? i : -1)).filter((i) => i >= 0);
  if (known.length < BINS / 3) return [];
  const out = bins.slice();
  for (let i = 0; i < BINS; i++) {
    if (out[i] > 0) continue;
    let lo = i, hi = i;
    while (bins[((lo % BINS) + BINS) % BINS] === 0) lo--;
    while (bins[hi % BINS] === 0) hi++;
    const t = (i - lo) / (hi - lo);
    out[i] = bins[((lo % BINS) + BINS) % BINS] * (1 - t) + bins[hi % BINS] * t;
  }
  let r = out;
  for (let pass = 0; pass < 2; pass++) r = r.map((x, i) => (r[(i + BINS - 1) % BINS] + 2 * x + r[(i + 1) % BINS]) / 4);
  return r;
}

