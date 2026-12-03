import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { RawMesh } from './baseMeshes';

/** Old positions of the vertices one step moved, so the step can be undone. */
export interface Delta {
  indices: Uint32Array;
  old: Float32Array;
}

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
    g.setIndex(new THREE.BufferAttribute(this.index, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    this.geometry = g;
  }

  /** Bytes held, for the undo memory budget. */
  get byteSize(): number {
    return this.positions.byteLength * 2 + this.index.byteLength * 3 + this.vertexCount * 16;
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

  /**
   * Nearest point on the surface to (x, y, z), using the closest vertex and
   * its tangent plane. Exact enough to snap script paths onto the model.
   */
  snapToSurface(point: [number, number, number]): [number, number, number] {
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
      if (best >= 0) {
        const p = this.positions, n = this.normals, i = best * 3;
        const dx = point[0] - p[i], dy = point[1] - p[i + 1], dz = point[2] - p[i + 2];
        const along = dx * n[i] + dy * n[i + 1] + dz * n[i + 2];
        return [point[0] - along * n[i], point[1] - along * n[i + 1], point[2] - along * n[i + 2]];
      }
      if (radius > diag * 4 + 1) return point;
      radius *= 2;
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
    if (this.dirtyMin > this.dirtyMax) return false;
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

  /** Mark every vertex for upload (after undo of many changes, or a new mesh). */
  markAllDirty(): void {
    this.dirtyMin = 0;
    this.dirtyMax = this.vertexCount - 1;
  }

  bounds(): THREE.Box3 {
    const box = new THREE.Box3();
    const p = this.positions;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.length; i += 3) box.expandByPoint(v.set(p[i], p[i + 1], p[i + 2]));
    return box;
  }

  // ---- detail -------------------------------------------------------------------

  /** Split every triangle into four. The shape stays exactly as it is. */
  subdivide(): RawMesh {
    const V = this.vertexCount;
    const oldIndex = this.index;
    const edgeMid = new Map<number, number>();
    const positions = new Float32Array((V + (this.vnList.length >> 1)) * 3);
    positions.set(this.positions);
    let next = V;
    const mid = (a: number, b: number): number => {
      const lo = a < b ? a : b, hi = a < b ? b : a;
      const key = lo * V + hi;
      let m = edgeMid.get(key);
      if (m === undefined) {
        m = next++;
        edgeMid.set(key, m);
        const p = this.positions;
        positions[m * 3] = (p[lo * 3] + p[hi * 3]) / 2;
        positions[m * 3 + 1] = (p[lo * 3 + 1] + p[hi * 3 + 1]) / 2;
        positions[m * 3 + 2] = (p[lo * 3 + 2] + p[hi * 3 + 2]) / 2;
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
    return { positions: positions.slice(0, next * 3), index };
  }

  copyRaw(): RawMesh {
    return { positions: this.positions.slice(), index: this.index.slice() };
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
