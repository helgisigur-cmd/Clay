import * as THREE from 'three';
import type { SculptMesh } from './mesh/SculptMesh';
import { feather, isRegionName, type Mask } from './regions';
import type { Vec3 } from './types';

/**
 * A part of the model to work on close up (a face, a hand, a lock of hair):
 * a spot on the surface and how far round it to reach, or a named region
 * ("head", "left hand", or one you made). Strokes with an area only move
 * the points inside it, fading out at its border.
 */
export type Area = { at: Vec3; radius: number; symmetry?: boolean } | { region: string };

export function isArea(v: unknown): v is Area {
  if (!v || typeof v !== 'object') return false;
  const a = v as Record<string, unknown>;
  if ('region' in a) return isRegionName(a.region);
  return Array.isArray(a.at) && a.at.length === 3 && a.at.every((n) => typeof n === 'number' && Number.isFinite(n))
    && typeof a.radius === 'number' && a.radius > 0 && a.radius <= 100
    && (a.symmetry === undefined || typeof a.symmetry === 'boolean');
}

/** Points nearer the middle than this share of the radius move fully; the rest fade out. */
const SOLID = 0.7;

/**
 * How much each point may move (0..1) for a spot area. Distance is measured
 * along the surface, not through the air, so the next finger along or the
 * lips under a nose stay out even when they are close.
 */
export function spotWeights(mesh: SculptMesh, at: Vec3, radius: number, symmetry: boolean): Float32Array {
  const V = mesh.vertexCount, p = mesh.positions;
  const ns = mesh.neighbourStart, nl = mesh.neighbourList;
  const dist = new Float64Array(V).fill(Infinity);
  const heap = new MinHeap();
  const seed = (point: Vec3) => {
    const v = mesh.nearestVertex(point);
    const d = Math.hypot(p[v * 3] - point[0], p[v * 3 + 1] - point[1], p[v * 3 + 2] - point[2]);
    if (d < dist[v]) {
      dist[v] = d;
      heap.push(d, v);
    }
  };
  seed(at);
  if (symmetry && at[0] !== 0) seed([-at[0], at[1], at[2]]);
  const out = new Float32Array(V);
  while (heap.size) {
    const [d, v] = heap.pop();
    if (d > dist[v] || d > radius) continue;
    const t = d <= radius * SOLID ? 1 : (radius - d) / (radius * (1 - SOLID));
    out[v] = t * t * (3 - 2 * t);
    for (let k = ns[v]; k < ns[v + 1]; k++) {
      const w = nl[k];
      const nd = d + Math.hypot(p[w * 3] - p[v * 3], p[w * 3 + 1] - p[v * 3 + 1], p[w * 3 + 2] - p[v * 3 + 2]);
      if (nd < dist[w] && nd <= radius) {
        dist[w] = nd;
        heap.push(nd, w);
      }
    }
  }
  return out;
}

/** A named region as area weights: 1 inside, softening over a few rings of points at its border. */
export function regionWeights(mesh: SculptMesh, mask: Mask): Float32Array {
  return feather(mesh, mask, 3);
}

/** The box round the points that are well inside the area (for pointing the camera at it). */
export function areaBox(mesh: SculptMesh, weights: Float32Array): THREE.Box3 {
  const box = new THREE.Box3(), p = mesh.positions, v3 = new THREE.Vector3();
  for (let v = 0; v < weights.length; v++) if (weights[v] > 0.5) box.expandByPoint(v3.fromArray(p, v * 3));
  return box;
}

/** Average edge length among the area's triangles (how fine the clay is there). */
export function areaEdgeLength(mesh: SculptMesh, weights: Float32Array): number {
  const idx = mesh.index, p = mesh.positions;
  let sum = 0, n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1];
    if (weights[a] <= 0.5 || weights[b] <= 0.5) continue;
    sum += Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
    n++;
  }
  return n ? sum / n : mesh.edgeLength;
}

/** Triangles with at least one corner in the area: the ones that get split for more detail there. */
export function areaTriangles(mesh: SculptMesh, weights: Float32Array): Uint8Array {
  const idx = mesh.index, out = new Uint8Array(mesh.triangleCount);
  for (let t = 0; t < out.length; t++) {
    if (weights[idx[t * 3]] > 0 || weights[idx[t * 3 + 1]] > 0 || weights[idx[t * 3 + 2]] > 0) out[t] = 1;
  }
  return out;
}

/** A small binary heap of (distance, point), smallest first; ties go to the lower point index. */
class MinHeap {
  private d: number[] = [];
  private v: number[] = [];

  get size(): number {
    return this.d.length;
  }

  private less(i: number, j: number): boolean {
    return this.d[i] < this.d[j] || (this.d[i] === this.d[j] && this.v[i] < this.v[j]);
  }

  private swap(i: number, j: number): void {
    [this.d[i], this.d[j]] = [this.d[j], this.d[i]];
    [this.v[i], this.v[j]] = [this.v[j], this.v[i]];
  }

  push(d: number, v: number): void {
    this.d.push(d);
    this.v.push(v);
    let i = this.d.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!this.less(i, up)) break;
      this.swap(i, up);
      i = up;
    }
  }

  pop(): [number, number] {
    const top: [number, number] = [this.d[0], this.v[0]];
    const lastD = this.d.pop()!, lastV = this.v.pop()!;
    if (this.d.length) {
      this.d[0] = lastD;
      this.v[0] = lastV;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < this.d.length && this.less(l, m)) m = l;
        if (r < this.d.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
}
