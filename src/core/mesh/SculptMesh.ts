import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { RawMesh } from './baseMeshes';

/** Old positions of the vertices one step moved, so the step can be undone. */
export interface Delta {
  indices: Uint32Array;
  old: Float32Array;
}

/** Old paint of the vertices one step painted: r, g, b, roughness, metalness, material per vertex. */
export interface PaintDelta {
  indices: Uint32Array;
  old: Float32Array;
}

/** Values stored per vertex in a PaintDelta. */
export const PAINT_STRIDE = 6;

/** Unpainted clay: #b8a48c in linear RGB, fairly rough, not metal. */
export const CLAY_LINEAR: [number, number, number] = [0.4793, 0.3712, 0.2623];
export const CLAY_ROUGHNESS = 0.75;

/**
 * The mesh being sculpted. Positions, normals and triangles live in typed
 * arrays that the 3D view shares directly, so a brush stroke only uploads
 * the part of the mesh it changed.
 *
 * Brushes find vertices through a spatial grid that updates as vertices
 * move. The BVH is only for picking (finger on model?) and probes, never for
 * brush maths, so replaying a project always gives exactly the same result.
 */
export class SculptMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly index: Uint32Array;
  /** Paint: linear RGB per vertex (glTF COLOR_0). */
  readonly colors: Float32Array;
  /** Roughness and metalness per vertex. */
  readonly surface: Float32Array;
  /** Material preset per vertex, so export can give each material its own shine. */
  readonly matIds: Uint8Array;
  /** The starting shape's point positions; the Reset brush pulls back towards them. */
  readonly base: Float32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  /** Average edge length, in metres. */
  readonly edgeLength: number;
  readonly geometry: THREE.BufferGeometry;

  // vertex -> triangles and vertex -> neighbouring vertices (compressed lists)
  private vtStart: Uint32Array;
  private vtList: Uint32Array;
  private vnStart: Uint32Array;
  private vnList: Uint32Array;

  private grid: VertexGrid;
  private bvh: MeshBVH | null = null;
  private bvhDirty = false;
  private lastRefit = 0;

  private dirtyMin = Infinity;
  private dirtyMax = -Infinity;
  private paintDirtyMin = Infinity;
  private paintDirtyMax = -Infinity;

  // paint undo recording: slot of each touched vertex in paintOld
  private paintRecording = false;
  private paintStamp: Uint32Array;
  private paintStampId = 1;
  private paintSlot: Uint32Array;
  private paintTouched: number[] = [];
  private paintOld: number[] = [];

  // undo recording
  private recording = false;
  private stamp: Uint32Array;
  private stampId = 1;
  private touched: number[] = [];
  private touchedOld: number[] = [];

  constructor(raw: RawMesh) {
    this.positions = raw.positions;
    this.index = raw.index;
    this.vertexCount = raw.positions.length / 3;
    this.triangleCount = raw.index.length / 3;
    this.normals = new Float32Array(this.positions.length);
    this.stamp = new Uint32Array(this.vertexCount);
    this.paintStamp = new Uint32Array(this.vertexCount);
    this.paintSlot = new Uint32Array(this.vertexCount);
    const V = this.vertexCount;
    this.colors = raw.colors ?? new Float32Array(V * 3);
    this.surface = raw.surface ?? new Float32Array(V * 2);
    this.matIds = raw.matIds ?? new Uint8Array(V);
    this.base = raw.base ?? raw.positions.slice();
    if (!raw.colors) {
      for (let v = 0; v < V; v++) this.colors.set(CLAY_LINEAR, v * 3);
    }
    if (!raw.surface) {
      for (let v = 0; v < V; v++) this.surface[v * 2] = CLAY_ROUGHNESS;
    }

    [this.vtStart, this.vtList] = buildVertexTriangles(this.index, this.vertexCount);
    [this.vnStart, this.vnList] = buildVertexNeighbours(this.index, this.vertexCount);
    this.edgeLength = averageEdgeLength(this.positions, this.vnStart, this.vnList);
    this.grid = new VertexGrid(this.positions, Math.max(this.edgeLength * 3, 1e-4));
    this.recomputeAllNormals();

    const g = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    const nor = new THREE.BufferAttribute(this.normals, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', pos);
    g.setAttribute('normal', nor);
    g.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('surface', new THREE.BufferAttribute(this.surface, 2).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.index, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    this.geometry = g;
  }

  /** Bytes held, for the undo memory budget. */
  get byteSize(): number {
    return this.positions.byteLength * 2 + this.index.byteLength * 3 + this.vertexCount * 53;
  }

  // ---- brush support ------------------------------------------------------

  /** Call fn(vertex, distanceSquared) for every vertex within `radius` of (x, y, z). */
  forVerticesInSphere(x: number, y: number, z: number, radius: number, fn: (v: number, d2: number) => void): void {
    this.grid.query(x, y, z, radius, fn);
  }

  /** Average of a vertex's neighbours, written into out. */
  neighbourAverage(v: number, out: Float32Array | number[], offset = 0): void {
    const p = this.positions;
    let sx = 0, sy = 0, sz = 0;
    const start = this.vnStart[v], end = this.vnStart[v + 1];
    for (let k = start; k < end; k++) {
      const n = this.vnList[k] * 3;
      sx += p[n]; sy += p[n + 1]; sz += p[n + 2];
    }
    const count = Math.max(1, end - start);
    out[offset] = sx / count;
    out[offset + 1] = sy / count;
    out[offset + 2] = sz / count;
  }

  /** The vertex closest to (x, y, z); ties go to the lower index. */
  nearestVertex(point: ArrayLike<number>): number {
    let radius = this.edgeLength * 3;
    const diag = this.grid.extent;
    for (;;) {
      let best = -1;
      let bestD2 = Infinity;
      this.grid.query(point[0], point[1], point[2], radius, (v, d2) => {
        if (d2 < bestD2 || (d2 === bestD2 && v < best)) {
          bestD2 = d2;
          best = v;
        }
      });
      if (best >= 0) return best;
      if (radius > diag * 4 + 1) return 0;
      radius *= 2;
    }
  }

  /**
   * Nearest point on the surface to (x, y, z), using the closest vertex and
   * its tangent plane. Exact enough to snap script paths onto the model.
   */
  snapToSurface(point: [number, number, number]): [number, number, number] {
    const p = this.positions, n = this.normals, i = this.nearestVertex(point) * 3;
    const dx = point[0] - p[i], dy = point[1] - p[i + 1], dz = point[2] - p[i + 2];
    const along = dx * n[i] + dy * n[i + 1] + dz * n[i + 2];
    return [point[0] - along * n[i], point[1] - along * n[i + 1], point[2] - along * n[i + 2]];
  }

  /** Neighbours of v are neighbourList[neighbourStart[v] .. neighbourStart[v + 1]). */
  get neighbourStart(): Uint32Array {
    return this.vnStart;
  }

  get neighbourList(): Uint32Array {
    return this.vnList;
  }

  /**
   * Cosine of the sharpest angle between the triangles on either side of the
   * edge v-w (1 = flat). Unlike vertex normals, this sees a sharp corner even
   * when narrow strips of triangles run along it.
   */
  edgeFlatness(v: number, w: number): number {
    const idx = this.index, p = this.positions;
    let n0x = 0, n0y = 0, n0z = 0, found = 0, flat = 1;
    for (let t = this.vtStart[v]; t < this.vtStart[v + 1]; t++) {
      const tri = this.vtList[t] * 3;
      const a = idx[tri], b = idx[tri + 1], c = idx[tri + 2];
      if (a !== w && b !== w && c !== w) continue;
      const e1x = p[b * 3] - p[a * 3], e1y = p[b * 3 + 1] - p[a * 3 + 1], e1z = p[b * 3 + 2] - p[a * 3 + 2];
      const e2x = p[c * 3] - p[a * 3], e2y = p[c * 3 + 1] - p[a * 3 + 1], e2z = p[c * 3 + 2] - p[a * 3 + 2];
      let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      if (found++ === 0) {
        n0x = nx; n0y = ny; n0z = nz;
      } else {
        flat = Math.min(flat, n0x * nx + n0y * ny + n0z * nz);
      }
    }
    return flat;
  }

  // ---- paint ------------------------------------------------------------------

  /** Set a vertex's paint. Paint tools must call this, never write the arrays directly. */
  setPaint(v: number, r: number, g: number, b: number, roughness: number, metalness: number, mat: number): void {
    const c = this.colors, s = this.surface, i = v * 3;
    if (this.paintRecording && this.paintStamp[v] !== this.paintStampId) {
      this.paintStamp[v] = this.paintStampId;
      this.paintSlot[v] = this.paintTouched.length;
      this.paintTouched.push(v);
      this.paintOld.push(c[i], c[i + 1], c[i + 2], s[v * 2], s[v * 2 + 1], this.matIds[v]);
    }
    c[i] = r; c[i + 1] = g; c[i + 2] = b;
    s[v * 2] = roughness;
    s[v * 2 + 1] = metalness;
    this.matIds[v] = mat;
    if (v < this.paintDirtyMin) this.paintDirtyMin = v;
    if (v > this.paintDirtyMax) this.paintDirtyMax = v;
  }

  /** A vertex's paint as it was when recording began: [r, g, b, roughness, metalness, material]. */
  paintAtStart(v: number, out: number[]): number[] {
    if (this.paintRecording && this.paintStamp[v] === this.paintStampId) {
      const o = this.paintSlot[v] * PAINT_STRIDE;
      for (let k = 0; k < PAINT_STRIDE; k++) out[k] = this.paintOld[o + k];
    } else {
      const i = v * 3;
      out[0] = this.colors[i]; out[1] = this.colors[i + 1]; out[2] = this.colors[i + 2];
      out[3] = this.surface[v * 2]; out[4] = this.surface[v * 2 + 1]; out[5] = this.matIds[v];
    }
    return out;
  }

  beginPaintRecord(): void {
    this.paintRecording = true;
    this.paintStampId = this.paintStampId >= 0xfffffff0 ? (this.paintStamp.fill(0), 1) : this.paintStampId + 1;
    this.paintTouched = [];
    this.paintOld = [];
  }

  endPaintRecord(): PaintDelta {
    this.paintRecording = false;
    const delta = { indices: Uint32Array.from(this.paintTouched), old: Float32Array.from(this.paintOld) };
    this.paintTouched = [];
    this.paintOld = [];
    return delta;
  }

  revertPaint(delta: PaintDelta): void {
    const { indices, old } = delta;
    for (let k = 0; k < indices.length; k++) {
      const o = k * PAINT_STRIDE;
      this.setPaint(indices[k], old[o], old[o + 1], old[o + 2], old[o + 3], old[o + 4], old[o + 5]);
    }
  }

  /** Move vertex v to (x, y, z). Brushes must call this, never write positions directly. */
  moveVertex(v: number, x: number, y: number, z: number): void {
    const p = this.positions;
    const i = v * 3;
    if (this.recording && this.stamp[v] !== this.stampId) {
      this.stamp[v] = this.stampId;
      this.touched.push(v);
      this.touchedOld.push(p[i], p[i + 1], p[i + 2]);
    }
    p[i] = x; p[i + 1] = y; p[i + 2] = z;
    this.grid.update(v);
    if (v < this.dirtyMin) this.dirtyMin = v;
    if (v > this.dirtyMax) this.dirtyMax = v;
    this.bvhDirty = true;
  }

  /** Recompute normals around the given vertices (after moving them). */
  updateNormalsAround(vertices: ArrayLike<number>): void {
    // Every vertex sharing a triangle with a moved vertex has a new normal.
    const id = this.nextStamp();
    const affected: number[] = [];
    for (let k = 0; k < vertices.length; k++) {
      const v = vertices[k];
      for (let t = this.vtStart[v]; t < this.vtStart[v + 1]; t++) {
        const tri = this.vtList[t] * 3;
        for (let c = 0; c < 3; c++) {
          const w = this.index[tri + c];
          if (this.normalStamp[w] !== id) {
            this.normalStamp[w] = id;
            affected.push(w);
          }
        }
      }
    }
    for (const w of affected) this.computeVertexNormal(w);
    for (const w of affected) {
      if (w < this.dirtyMin) this.dirtyMin = w;
      if (w > this.dirtyMax) this.dirtyMax = w;
    }
  }

  // ---- undo -----------------------------------------------------------------

  beginRecord(): void {
    this.recording = true;
    this.stampId = this.stampId >= 0xfffffff0 ? (this.stamp.fill(0), 1) : this.stampId + 1;
    this.touched = [];
    this.touchedOld = [];
  }

  endRecord(): Delta {
    this.recording = false;
    const delta = { indices: Uint32Array.from(this.touched), old: Float32Array.from(this.touchedOld) };
    this.touched = [];
    this.touchedOld = [];
    return delta;
  }

  /** Put the vertices in a delta back where they were. */
  revert(delta: Delta): void {
    const { indices, old } = delta;
    for (let k = 0; k < indices.length; k++) {
      this.moveVertex(indices[k], old[k * 3], old[k * 3 + 1], old[k * 3 + 2]);
    }
    this.updateNormalsAround(indices);
  }

  // ---- picking ----------------------------------------------------------------

  raycast(ray: THREE.Ray, maxAgeMs = 0): THREE.Intersection | null {
    this.ensureBvh(maxAgeMs);
    return this.bvh!.raycastFirst(ray, THREE.DoubleSide);
  }

  closestPoint(point: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
    this.ensureBvh(0);
    const hit = this.bvh!.closestPointToPoint(point);
    if (!hit) return null;
    const normal = new THREE.Vector3();
    const tri = hit.faceIndex * 3;
    const a = new THREE.Vector3().fromArray(this.positions, this.index[tri] * 3);
    const b = new THREE.Vector3().fromArray(this.positions, this.index[tri + 1] * 3);
    const c = new THREE.Vector3().fromArray(this.positions, this.index[tri + 2] * 3);
    new THREE.Triangle(a, b, c).getNormal(normal);
    return { point: hit.point.clone(), normal };
  }

  private sampleTri = new THREE.Triangle();
  private sampleBary = new THREE.Vector3();
  private sampleHit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

  /**
   * The paint (linear colour) of the surface nearest `point`, blended across
   * the triangle there. Used to bake the paint into a texture.
   */
  sampleColor(point: THREE.Vector3, out: number[], normalOut?: number[]): boolean {
    this.ensureBvh(0);
    const hit = this.bvh!.closestPointToPoint(point, this.sampleHit as never);
    if (!hit) return false;
    const tri = hit.faceIndex * 3;
    const ia = this.index[tri], ib = this.index[tri + 1], ic = this.index[tri + 2];
    const t = this.sampleTri;
    t.a.fromArray(this.positions, ia * 3);
    t.b.fromArray(this.positions, ib * 3);
    t.c.fromArray(this.positions, ic * 3);
    const w = t.getBarycoord(hit.point, this.sampleBary) ?? this.sampleBary.set(1 / 3, 1 / 3, 1 / 3);
    const c = this.colors;
    for (let k = 0; k < 3; k++) out[k] = Math.max(0, c[ia * 3 + k] * w.x + c[ib * 3 + k] * w.y + c[ic * 3 + k] * w.z);
    if (normalOut) {
      // The smooth surface direction there (for baking a normal map).
      const n = this.normals;
      for (let k = 0; k < 3; k++) normalOut[k] = n[ia * 3 + k] * w.x + n[ib * 3 + k] * w.y + n[ic * 3 + k] * w.z;
      const len = Math.hypot(normalOut[0], normalOut[1], normalOut[2]) || 1;
      for (let k = 0; k < 3; k++) normalOut[k] /= len;
    }
    return true;
  }

  private ensureBvh(maxAgeMs: number): void {
    if (!this.bvh) {
      this.bvh = new MeshBVH(this.geometry, { indirect: true });
      this.bvhDirty = false;
      this.lastRefit = now();
    } else if (this.bvhDirty && now() - this.lastRefit >= maxAgeMs) {
      this.bvh.refit();
      this.bvhDirty = false;
      this.lastRefit = now();
    }
  }

  // ---- GPU and bounds -----------------------------------------------------------

  /** Mark the changed range of the shared arrays for upload; returns true if anything changed. */
  flushToGpu(): boolean {
    const painted = this.flushPaint();
    if (this.dirtyMin > this.dirtyMax) return painted;
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const nor = this.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const start = this.dirtyMin * 3;
    const count = (this.dirtyMax - this.dirtyMin + 1) * 3;
    for (const attr of [pos, nor]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(start, count);
      attr.needsUpdate = true;
    }
    this.dirtyMin = Infinity;
    this.dirtyMax = -Infinity;
    return true;
  }

  private flushPaint(): boolean {
    if (this.paintDirtyMin > this.paintDirtyMax) return false;
    const count = this.paintDirtyMax - this.paintDirtyMin + 1;
    for (const [name, size] of [['color', 3], ['surface', 2]] as const) {
      const attr = this.geometry.getAttribute(name) as THREE.BufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(this.paintDirtyMin * size, count * size);
      attr.needsUpdate = true;
    }
    this.paintDirtyMin = Infinity;
    this.paintDirtyMax = -Infinity;
    return true;
  }

  /** Mark every vertex for upload (after undo of many changes, or a new mesh). */
  markAllDirty(): void {
    this.dirtyMin = 0;
    this.dirtyMax = this.vertexCount - 1;
    this.paintDirtyMin = 0;
    this.paintDirtyMax = this.vertexCount - 1;
  }

  bounds(): THREE.Box3 {
    const box = new THREE.Box3();
    const p = this.positions;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.length; i += 3) box.expandByPoint(v.set(p[i], p[i + 1], p[i + 2]));
    return box;
  }

  // ---- detail -------------------------------------------------------------------

  /** Split every triangle into four. The shape and the paint stay exactly as they are. */
  subdivide(): RawMesh {
    const V = this.vertexCount;
    const oldIndex = this.index;
    const edgeMid = new Map<number, number>();
    const maxV = V + (this.vnList.length >> 1);
    const positions = new Float32Array(maxV * 3);
    const colors = new Float32Array(maxV * 3);
    const surface = new Float32Array(maxV * 2);
    const matIds = new Uint8Array(maxV);
    const parents = new Uint32Array((maxV - V) * 2);
    const base = new Float32Array(maxV * 3);
    base.set(this.base);
    positions.set(this.positions);
    colors.set(this.colors);
    surface.set(this.surface);
    matIds.set(this.matIds);
    let next = V;
    const mid = (a: number, b: number): number => {
      const lo = a < b ? a : b, hi = a < b ? b : a;
      const key = lo * V + hi;
      let m = edgeMid.get(key);
      if (m === undefined) {
        m = next++;
        edgeMid.set(key, m);
        parents[(m - V) * 2] = lo;
        parents[(m - V) * 2 + 1] = hi;
        const p = this.positions;
        positions[m * 3] = (p[lo * 3] + p[hi * 3]) / 2;
        positions[m * 3 + 1] = (p[lo * 3 + 1] + p[hi * 3 + 1]) / 2;
        positions[m * 3 + 2] = (p[lo * 3 + 2] + p[hi * 3 + 2]) / 2;
        const q = this.base;
        base[m * 3] = (q[lo * 3] + q[hi * 3]) / 2;
        base[m * 3 + 1] = (q[lo * 3 + 1] + q[hi * 3 + 1]) / 2;
        base[m * 3 + 2] = (q[lo * 3 + 2] + q[hi * 3 + 2]) / 2;
        const c = this.colors, s = this.surface;
        colors[m * 3] = (c[lo * 3] + c[hi * 3]) / 2;
        colors[m * 3 + 1] = (c[lo * 3 + 1] + c[hi * 3 + 1]) / 2;
        colors[m * 3 + 2] = (c[lo * 3 + 2] + c[hi * 3 + 2]) / 2;
        surface[m * 2] = (s[lo * 2] + s[hi * 2]) / 2;
        surface[m * 2 + 1] = (s[lo * 2 + 1] + s[hi * 2 + 1]) / 2;
        matIds[m] = this.matIds[lo];
      }
      return m;
    };
    const index = new Uint32Array(oldIndex.length * 4);
    let o = 0;
    for (let t = 0; t < oldIndex.length; t += 3) {
      const a = oldIndex[t], b = oldIndex[t + 1], c = oldIndex[t + 2];
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      index.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], o);
      o += 12;
    }
    return {
      positions: positions.slice(0, next * 3),
      index,
      colors: colors.slice(0, next * 3),
      surface: surface.slice(0, next * 2),
      matIds: matIds.slice(0, next),
      parents: parents.slice(0, (next - V) * 2),
      base: base.slice(0, next * 3),
    };
  }

  /**
   * More detail in one area only: split the marked triangles into four.
   * A neighbour that would end up with two split sides is split into four
   * too, and one with a single split side is cut in two, so the surface has
   * no cracks. The shape and the paint stay exactly as they are.
   */
  refine(marked: Uint8Array): RawMesh {
    const V = this.vertexCount, T = this.triangleCount, idx = this.index;
    const key = (a: number, b: number) => (a < b ? a * V + b : b * V + a);
    const split = new Set<number>();
    for (let t = 0; t < T; t++) {
      if (!marked[t]) continue;
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      split.add(key(a, b)).add(key(b, c)).add(key(c, a));
    }
    for (let changed = true; changed;) {
      changed = false;
      for (let t = 0; t < T; t++) {
        const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
        const ab = split.has(key(a, b)), bc = split.has(key(b, c)), ca = split.has(key(c, a));
        if (+ab + +bc + +ca === 2) {
          split.add(key(a, b)).add(key(b, c)).add(key(c, a));
          changed = true;
        }
      }
    }
    const maxV = V + split.size;
    const positions = new Float32Array(maxV * 3);
    const base = new Float32Array(maxV * 3);
    const colors = new Float32Array(maxV * 3);
    const surface = new Float32Array(maxV * 2);
    const matIds = new Uint8Array(maxV);
    const parents = new Uint32Array(split.size * 2);
    positions.set(this.positions);
    base.set(this.base);
    colors.set(this.colors);
    surface.set(this.surface);
    matIds.set(this.matIds);
    const midOf = new Map<number, number>();
    let next = V;
    const mid = (a: number, b: number): number => {
      const k = key(a, b);
      let m = midOf.get(k);
      if (m !== undefined) return m;
      m = next++;
      midOf.set(k, m);
      const lo = a < b ? a : b, hi = a < b ? b : a;
      parents[(m - V) * 2] = lo;
      parents[(m - V) * 2 + 1] = hi;
      for (let i = 0; i < 3; i++) {
        positions[m * 3 + i] = (this.positions[lo * 3 + i] + this.positions[hi * 3 + i]) / 2;
        base[m * 3 + i] = (this.base[lo * 3 + i] + this.base[hi * 3 + i]) / 2;
        colors[m * 3 + i] = (this.colors[lo * 3 + i] + this.colors[hi * 3 + i]) / 2;
      }
      surface[m * 2] = (this.surface[lo * 2] + this.surface[hi * 2]) / 2;
      surface[m * 2 + 1] = (this.surface[lo * 2 + 1] + this.surface[hi * 2 + 1]) / 2;
      matIds[m] = this.matIds[lo];
      return m;
    };
    const out: number[] = [];
    for (let t = 0; t < T; t++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      const sab = split.has(key(a, b)), sbc = split.has(key(b, c)), sca = split.has(key(c, a));
      if (sab && sbc && sca) {
        const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
        out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      } else if (sab) {
        const m = mid(a, b);
        out.push(a, m, c, m, b, c);
      } else if (sbc) {
        const m = mid(b, c);
        out.push(a, b, m, a, m, c);
      } else if (sca) {
        const m = mid(c, a);
        out.push(a, b, m, m, b, c);
      } else {
        out.push(a, b, c);
      }
    }
    return {
      positions: positions.slice(0, next * 3),
      index: Uint32Array.from(out),
      colors: colors.slice(0, next * 3),
      surface: surface.slice(0, next * 2),
      matIds: matIds.slice(0, next),
      parents: parents.slice(0, (next - V) * 2),
      base: base.slice(0, next * 3),
    };
  }

  copyRaw(): RawMesh {
    return {
      positions: this.positions.slice(),
      index: this.index.slice(),
      colors: this.colors.slice(),
      surface: this.surface.slice(),
      matIds: this.matIds.slice(),
      base: this.base.slice(),
    };
  }

  dispose(): void {
    this.geometry.dispose();
    this.bvh = null;
  }

  // ---- internals ----------------------------------------------------------------

  private normalStamp = new Uint32Array(0);
  private normalStampId = 0;

  private nextStamp(): number {
    if (this.normalStamp.length !== this.vertexCount) this.normalStamp = new Uint32Array(this.vertexCount);
    if (++this.normalStampId >= 0xfffffff0) {
      this.normalStamp.fill(0);
      this.normalStampId = 1;
    }
    return this.normalStampId;
  }

  private computeVertexNormal(v: number): void {
    const p = this.positions, idx = this.index;
    let nx = 0, ny = 0, nz = 0;
    for (let t = this.vtStart[v]; t < this.vtStart[v + 1]; t++) {
      const tri = this.vtList[t] * 3;
      const a = idx[tri] * 3, b = idx[tri + 1] * 3, c = idx[tri + 2] * 3;
      const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
      const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
      // Cross product length is twice the area: bigger triangles count more.
      nx += e1y * e2z - e1z * e2y;
      ny += e1z * e2x - e1x * e2z;
      nz += e1x * e2y - e1y * e2x;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    const i = v * 3;
    this.normals[i] = nx / len;
    this.normals[i + 1] = ny / len;
    this.normals[i + 2] = nz / len;
  }

  private recomputeAllNormals(): void {
    for (let v = 0; v < this.vertexCount; v++) this.computeVertexNormal(v);
  }
}

// ---------------------------------------------------------------------------

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function buildVertexTriangles(index: Uint32Array, V: number): [Uint32Array, Uint32Array] {
  const start = new Uint32Array(V + 1);
  for (let i = 0; i < index.length; i++) start[index[i] + 1]++;
  for (let v = 0; v < V; v++) start[v + 1] += start[v];
  const fill = start.slice(0, V);
  const list = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) list[fill[index[i]]++] = (i / 3) | 0;
  return [start, list];
}

function buildVertexNeighbours(index: Uint32Array, V: number): [Uint32Array, Uint32Array] {
  // Every directed edge of every triangle, sorted, without repeats.
  const keys = new Float64Array(index.length * 2);
  let k = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    keys[k++] = a * V + b; keys[k++] = b * V + a;
    keys[k++] = b * V + c; keys[k++] = c * V + b;
    keys[k++] = c * V + a; keys[k++] = a * V + c;
  }
  keys.sort();
  const start = new Uint32Array(V + 1);
  const list: number[] = [];
  let prev = -1;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === prev) continue;
    prev = key;
    const a = Math.floor(key / V);
    list.push(key - a * V);
    start[a + 1]++;
  }
  for (let v = 0; v < V; v++) start[v + 1] += start[v];
  return [start, Uint32Array.from(list)];
}

function averageEdgeLength(p: Float32Array, start: Uint32Array, list: Uint32Array): number {
  let sum = 0;
  let count = 0;
  const V = start.length - 1;
  const stride = Math.max(1, Math.floor(V / 2000));
  for (let v = 0; v < V; v += stride) {
    for (let k = start[v]; k < start[v + 1]; k++) {
      const w = list[k];
      sum += Math.hypot(p[v * 3] - p[w * 3], p[v * 3 + 1] - p[w * 3 + 1], p[v * 3 + 2] - p[w * 3 + 2]);
      count++;
    }
  }
  return count ? sum / count : 0.01;
}

/**
 * Uniform grid of vertices, kept up to date as vertices move: each cell
 * holds a doubly linked list threaded through typed arrays.
 */
class VertexGrid {
  private head = new Map<number, number>();
  private next: Int32Array;
  private prev: Int32Array;
  private cellOf: Float64Array;
  readonly extent: number;

  constructor(private positions: Float32Array, private cell: number) {
    const V = positions.length / 3;
    this.next = new Int32Array(V).fill(-1);
    this.prev = new Int32Array(V).fill(-1);
    this.cellOf = new Float64Array(V);
    let max = 0;
    for (let v = 0; v < V; v++) {
      const key = this.keyOf(v);
      this.cellOf[v] = key;
      this.link(v, key);
      max = Math.max(max, Math.abs(positions[v * 3]), Math.abs(positions[v * 3 + 1]), Math.abs(positions[v * 3 + 2]));
    }
    this.extent = max * 2;
  }

  update(v: number): void {
    const key = this.keyOf(v);
    if (key === this.cellOf[v]) return;
    this.unlink(v);
    this.cellOf[v] = key;
    this.link(v, key);
  }

  query(x: number, y: number, z: number, r: number, fn: (v: number, d2: number) => void): void {
    const c = this.cell;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const y0 = Math.floor((y - r) / c), y1 = Math.floor((y + r) / c);
    const z0 = Math.floor((z - r) / c), z1 = Math.floor((z + r) / c);
    const r2 = r * r;
    const p = this.positions;
    const visit = (v: number) => {
      const dx = p[v * 3] - x, dy = p[v * 3 + 1] - y, dz = p[v * 3 + 2] - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= r2) fn(v, d2);
    };
    const cells = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
    if (cells > this.next.length / 4) {
      // A huge brush: checking every vertex is quicker than walking the cells.
      for (let v = 0; v < this.next.length; v++) visit(v);
      return;
    }
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let iz = z0; iz <= z1; iz++) {
          let v = this.head.get(cellKey(ix, iy, iz));
          while (v !== undefined && v >= 0) {
            visit(v);
            v = this.next[v];
          }
        }
      }
    }
  }

  private keyOf(v: number): number {
    const c = this.cell, p = this.positions;
    return cellKey(Math.floor(p[v * 3] / c), Math.floor(p[v * 3 + 1] / c), Math.floor(p[v * 3 + 2] / c));
  }

  private link(v: number, key: number): void {
    const h = this.head.get(key);
    this.prev[v] = -1;
    this.next[v] = h ?? -1;
    if (h !== undefined) this.prev[h] = v;
    this.head.set(key, v);
  }

  private unlink(v: number): void {
    const key = this.cellOf[v];
    const n = this.next[v], pr = this.prev[v];
    if (pr >= 0) this.next[pr] = n;
    else if (n >= 0) this.head.set(key, n);
    else this.head.delete(key);
    if (n >= 0) this.prev[n] = pr;
    this.next[v] = -1;
    this.prev[v] = -1;
  }
}

const K = 1 << 16;
const M = 1 << 17;
function cellKey(ix: number, iy: number, iz: number): number {
  return ((ix + K) * M + (iy + K)) * M + (iz + K);
}
