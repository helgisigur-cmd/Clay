import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { RawMesh } from './mesh/baseMeshes';
import { CLAY_LINEAR, CLAY_ROUGHNESS } from './mesh/SculptMesh';
import { pieces } from './parts';

/**
 * Fusing: melt overlapping pieces of a model (a head put on a body, a hand on
 * an arm) into one surface, so no join line is left.
 *
 * Where one piece goes into another, the part inside is hidden. Around the
 * line where the outsides meet (the seam), a band of both surfaces is taken
 * away and rebuilt from the joined volume, snapped back onto the old surfaces
 * (so their shape and detail stay) and then smoothed most at the seam itself,
 * so the two run into each other like clay pressed together. The band is
 * stitched back to the rest; everything away from the seams is kept as it
 * was, point for point.
 */

export class FuseError extends Error {}

export interface FuseOptions {
  /** Grid step for the rebuilt band, in metres. */
  cell: number;
  /** How far from the seam the surface is rebuilt and smoothed, in metres. */
  width: number;
}

/** Where each point of the fused model came from. */
export interface FuseMap {
  /** The old point it is, or -1 for a new point (then `tri` and `bary`). */
  from: Int32Array;
  /** The old triangle a new point sits on. */
  tri: Int32Array;
  /** Its weights on that triangle's three corners. */
  bary: Float32Array;
}

export interface Fused {
  raw: RawMesh;
  map: FuseMap;
  /** How many seams were melted. */
  seams: number;
}

type V3 = THREE.Vector3;

/** Melt the overlapping pieces of a closed model together. */
export function fuseMesh(raw: RawMesh, opts: FuseOptions): Fused {
  const P = raw.positions, I = raw.index;
  const V = P.length / 3, T = I.length / 3;
  const h = opts.cell, D = opts.width;

  // ---- pieces, their boxes and search trees ------------------------------
  const root = pieces(I, V);
  const idOf = new Map<number, number>();
  const pieceOf = new Int32Array(V);
  for (let v = 0; v < V; v++) {
    if (!idOf.has(root[v])) idOf.set(root[v], idOf.size);
    pieceOf[v] = idOf.get(root[v])!;
  }
  const nP = idOf.size;
  if (nP < 2) throw new FuseError('Nothing to fuse: the model is already one piece.');
  const pieceTris: number[][] = Array.from({ length: nP }, () => []);
  for (let t = 0; t < T; t++) pieceTris[pieceOf[I[t * 3]]].push(t);
  const box = Array.from({ length: nP }, () => new THREE.Box3());
  const tmp = new THREE.Vector3();
  for (let v = 0; v < V; v++) box[pieceOf[v]].expandByPoint(tmp.fromArray(P, v * 3));

  const posAttr = new THREE.BufferAttribute(P, 3);
  const bvhOf = (tris: number[]): MeshBVH => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', posAttr);
    const idx = new Uint32Array(tris.length * 3);
    for (let i = 0; i < tris.length; i++) for (let k = 0; k < 3; k++) idx[i * 3 + k] = I[tris[i] * 3 + k];
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return new MeshBVH(g, { indirect: true });
  };
  const bvhs: (MeshBVH | null)[] = new Array(nP).fill(null);
  const bvh = (q: number) => (bvhs[q] ??= bvhOf(pieceTris[q]));

  // ---- which points are hidden inside another piece ------------------------
  const rays = [new THREE.Vector3(0.31, 0.89, 0.33).normalize(), new THREE.Vector3(-0.52, 0.27, 0.81).normalize()];
  const ray = new THREE.Ray();
  const insidePiece = (q: number, p: V3): boolean => {
    for (const d of rays) {
      ray.set(p, d);
      let n = 0;
      for (const hit of bvh(q).raycast(ray, THREE.DoubleSide)) if (hit.distance > 1e-7) n++;
      if (n % 2 === 0) return false;
    }
    return true;
  };
  const hidden = new Uint8Array(V);
  const pt = new THREE.Vector3();
  let overlaps = 0;
  for (let a = 0; a < nP; a++) {
    for (let b = 0; b < nP; b++) {
      if (a === b || !box[a].intersectsBox(box[b])) continue;
      overlaps++;
      for (const t of pieceTris[a]) {
        for (let k = 0; k < 3; k++) {
          const v = I[t * 3 + k];
          if (hidden[v]) continue;
          pt.fromArray(P, v * 3);
          if (box[b].containsPoint(pt) && insidePiece(b, pt)) hidden[v] = 1;
        }
      }
    }
  }

  // ---- the seams: visible points next to hidden ones ----------------------
  const seam: number[] = [];
  const isSeam = new Uint8Array(V);
  for (let t = 0; t < T; t++) {
    const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
    const hid = hidden[a] + hidden[b] + hidden[c];
    if (hid === 0 || hid === 3) continue;
    for (const v of [a, b, c]) {
      if (!hidden[v] && !isSeam[v]) {
        isSeam[v] = 1;
        seam.push(v);
      }
    }
  }
  if (!overlaps || !seam.length) throw new FuseError('Nothing to fuse: no pieces go into each other here.');

  // Distance to the nearest seam point (up to a reach), with a grid of buckets.
  const reach = D + h;
  const bucketKey = (x: number, y: number, z: number) =>
    ((Math.floor(x / reach) + 1024) * 2048 + (Math.floor(y / reach) + 1024)) * 2048 + (Math.floor(z / reach) + 1024);
  const buckets = new Map<number, number[]>();
  for (const v of seam) {
    const key = bucketKey(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(v);
  }
  const seamDist = (x: number, y: number, z: number): number => {
    const bx = Math.floor(x / reach), by = Math.floor(y / reach), bz = Math.floor(z / reach);
    let best = Infinity;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (let k = -1; k <= 1; k++) {
          const list = buckets.get(((bx + i + 1024) * 2048 + (by + j + 1024)) * 2048 + (bz + k + 1024));
          if (!list) continue;
          for (const v of list) {
            const d = (P[v * 3] - x) ** 2 + (P[v * 3 + 1] - y) ** 2 + (P[v * 3 + 2] - z) ** 2;
            if (d < best) best = d;
          }
        }
      }
    }
    return Math.sqrt(best);
  };

  // ---- the old surface that stays ------------------------------------------
  const inner = D - 1.5 * h;
  const vDist = new Float32Array(V);
  for (let v = 0; v < V; v++) vDist[v] = hidden[v] ? 0 : seamDist(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
  let oldFaces: number[] = [];
  const visibleTris: number[] = [];
  for (let t = 0; t < T; t++) {
    const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
    if (!hidden[a] && !hidden[b] && !hidden[c]) visibleTris.push(t);
    if (hidden[a] || hidden[b] || hidden[c]) continue;
    if (vDist[a] < inner || vDist[b] < inner || vDist[c] < inner) continue;
    oldFaces.push(a, b, c);
  }
  oldFaces = tidy(oldFaces, true);

  // ---- the joined volume around the seams, on a grid -------------------------
  // Grid points at x = (i + ½)h, so the grid is a mirror image of itself and
  // mirrored seams are rebuilt as mirror images.
  const normals = vertexNormals(P, I);
  const key = (i: number, j: number, k: number) => ((i + 4096) * 8192 + (j + 4096)) * 8192 + (k + 4096);
  const field = new Map<number, number>();
  const hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const signedTo = (q: number, p: V3): number => {
    const res = bvh(q).closestPointToPoint(p, hit);
    if (!res) return Infinity;
    const t = pieceTris[q][res.faceIndex];
    const w = barycentric(P, I, t, res.point);
    let nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < 3; k++) {
      const v = I[t * 3 + k];
      nx += normals[v * 3] * w[k];
      ny += normals[v * 3 + 1] * w[k];
      nz += normals[v * 3 + 2] * w[k];
    }
    const s = (p.x - res.point.x) * nx + (p.y - res.point.y) * ny + (p.z - res.point.z) * nz;
    return s < 0 ? -res.distance : res.distance;
  };
  const grow = new THREE.Box3();
  const valueAt = (p: V3): number => {
    let f = 4 * h;
    for (let q = 0; q < nP; q++) {
      grow.copy(box[q]).expandByScalar(2 * h);
      if (!grow.containsPoint(p)) continue;
      f = Math.min(f, signedTo(q, p));
    }
    return f;
  };
  const r = Math.ceil(reach / h);
  const seen = new Set<number>();
  for (const v of seam) {
    const ci = Math.round(P[v * 3] / h - 0.5), cj = Math.round(P[v * 3 + 1] / h), ck = Math.round(P[v * 3 + 2] / h);
    const ck0 = key(ci, cj, ck);
    if (seen.has(ck0)) continue;
    seen.add(ck0);
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        for (let k = ck - r; k <= ck + r; k++) {
          const kk = key(i, j, k);
          if (field.has(kk)) continue;
          const x = (i + 0.5) * h, y = j * h, z = k * h;
          if ((x - P[v * 3]) ** 2 + (y - P[v * 3 + 1]) ** 2 + (z - P[v * 3 + 2]) ** 2 > reach * reach) continue;
          field.set(kk, NaN);
        }
      }
    }
  }
  for (const kk of field.keys()) {
    const k = (kk % 8192) - 4096, j = (Math.floor(kk / 8192) % 8192) - 4096, i = Math.floor(kk / 8192 / 8192) - 4096;
    field.set(kk, valueAt(tmp.set((i + 0.5) * h, j * h, k * h)));
  }

  // Surface nets on that grid: a point per crossed cell, a quad per crossed grid edge.
  const F = (i: number, j: number, k: number) => field.get(key(i, j, k));
  const patchPos: number[] = [];
  const cellVert = new Map<number, number>();
  const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const vertexOf = (i: number, j: number, k: number): number => {
    const ck = key(i, j, k);
    const known = cellVert.get(ck);
    if (known !== undefined) return known;
    const f: number[] = [];
    for (const [a, b, c] of corners) {
      const x = F(i + a, j + b, k + c);
      if (x === undefined) {
        cellVert.set(ck, -1);
        return -1;
      }
      f.push(x);
    }
    let px = 0, py = 0, pz = 0, n = 0;
    for (const [a, b] of edges) {
      if ((f[a] < 0) === (f[b] < 0)) continue;
      const t = f[a] / (f[a] - f[b]);
      const ca = corners[a], cb = corners[b];
      px += (i + 0.5 + ca[0] + (cb[0] - ca[0]) * t) * h;
      py += (j + ca[1] + (cb[1] - ca[1]) * t) * h;
      pz += (k + ca[2] + (cb[2] - ca[2]) * t) * h;
      n++;
    }
    if (!n) {
      cellVert.set(ck, -1);
      return -1;
    }
    const id = patchPos.length / 3;
    patchPos.push(px / n, py / n, pz / n);
    cellVert.set(ck, id);
    return id;
  };
  let patchFaces: number[] = [];
  const quad = (q: number[], flip: boolean) => {
    if (q.some((x) => x < 0)) return;
    const [a, b, c, d] = flip ? [q[3], q[2], q[1], q[0]] : q;
    const d2 = (u: number, w: number) =>
      (patchPos[u * 3] - patchPos[w * 3]) ** 2 + (patchPos[u * 3 + 1] - patchPos[w * 3 + 1]) ** 2 + (patchPos[u * 3 + 2] - patchPos[w * 3 + 2]) ** 2;
    if (d2(a, c) <= d2(b, d)) patchFaces.push(a, b, c, a, c, d);
    else patchFaces.push(a, b, d, b, c, d);
  };
  for (const [kk, f0] of field) {
    const k = (kk % 8192) - 4096, j = (Math.floor(kk / 8192) % 8192) - 4096, i = Math.floor(kk / 8192 / 8192) - 4096;
    const inside = f0 < 0;
    const fx = F(i + 1, j, k), fy = F(i, j + 1, k), fz = F(i, j, k + 1);
    if (fx !== undefined && inside !== fx < 0) quad([vertexOf(i, j - 1, k - 1), vertexOf(i, j, k - 1), vertexOf(i, j, k), vertexOf(i, j - 1, k)], !inside);
    if (fy !== undefined && inside !== fy < 0) quad([vertexOf(i - 1, j, k - 1), vertexOf(i - 1, j, k), vertexOf(i, j, k), vertexOf(i, j, k - 1)], !inside);
    if (fz !== undefined && inside !== fz < 0) quad([vertexOf(i - 1, j - 1, k), vertexOf(i, j - 1, k), vertexOf(i, j, k), vertexOf(i - 1, j, k)], !inside);
  }
  // Keep the band short of where the old surface starts again, so the two never overlap.
  const pd = new Float32Array(patchPos.length / 3);
  for (let v = 0; v < pd.length; v++) pd[v] = seamDist(patchPos[v * 3], patchPos[v * 3 + 1], patchPos[v * 3 + 2]);
  {
    const kept: number[] = [];
    for (let t = 0; t < patchFaces.length; t += 3) {
      const a = patchFaces[t], b = patchFaces[t + 1], c = patchFaces[t + 2];
      if (pd[a] < inner && pd[b] < inner && pd[c] < inner) kept.push(a, b, c);
    }
    patchFaces = tidy(kept, false);
  }

  // ---- find where each band point lies on the old surface (for paint and the rest), then melt the seam ----
  const visBvh = bvhOf(visibleTris);
  const PV = patchPos.length / 3;
  const ptri = new Int32Array(PV).fill(-1);
  const pbary = new Float32Array(PV * 3);
  const used = new Uint8Array(PV);
  for (const v of patchFaces) used[v] = 1;
  const onOld = new Float32Array(PV * 3);
  for (let v = 0; v < PV; v++) {
    if (!used[v]) continue;
    const res = visBvh.closestPointToPoint(tmp.fromArray(patchPos, v * 3), hit);
    if (!res) continue;
    const t = visibleTris[res.faceIndex];
    ptri[v] = t;
    const w = barycentric(P, I, t, res.point);
    pbary.set(w, v * 3);
    // The same spot on the old surface, smoothed the way it is drawn (corner points, not flat faces).
    for (let k = 0; k < 3; k++) onOld[v * 3 + k] = P[I[t * 3] * 3 + k] * w[0] + P[I[t * 3 + 1] * 3 + k] * w[1] + P[I[t * 3 + 2] * 3 + k] * w[2];
  }
  const edgeOut = boundaryNext(patchFaces);
  const nbrs: Set<number>[] = Array.from({ length: PV }, () => new Set());
  for (let t = 0; t < patchFaces.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = patchFaces[t + k], b = patchFaces[t + ((k + 1) % 3)];
      nbrs[a].add(b);
      nbrs[b].add(a);
    }
  }
  const next = Float32Array.from(patchPos);
  // Melt: smooth strongly at the seam, fading out across the band. Then smooth
  // the whole band lightly in pairs of steps, one in and one a little further
  // out, so it does not shrink (Taubin smoothing) but its fine grid does not show.
  for (let it = 0; it < 40; it++) {
    // First melt the seam itself, then even out the whole band without shrinking it.
    const melt = it < 24;
    const f = melt ? 0.9 : it % 2 === 0 ? 0.5 : -0.53;
    for (let v = 0; v < PV; v++) {
      if (!used[v] || edgeOut.has(v)) continue;
      const near = Math.max(0, 1 - pd[v] / D);
      const w = f * (melt ? near * near : 1);
      let sx = 0, sy = 0, sz = 0;
      for (const u of nbrs[v]) {
        sx += patchPos[u * 3];
        sy += patchPos[u * 3 + 1];
        sz += patchPos[u * 3 + 2];
      }
      const n = nbrs[v].size;
      next[v * 3] = patchPos[v * 3] + w * (sx / n - patchPos[v * 3]);
      next[v * 3 + 1] = patchPos[v * 3 + 1] + w * (sy / n - patchPos[v * 3 + 1]);
      next[v * 3 + 2] = patchPos[v * 3 + 2] + w * (sz / n - patchPos[v * 3 + 2]);
    }
    for (let v = 0; v < PV; v++) if (used[v] && !edgeOut.has(v)) for (let k = 0; k < 3; k++) patchPos[v * 3 + k] = next[v * 3 + k];
  }

  // Towards its edges the band goes back onto the old surface, so it meets it without a step.
  for (let v = 0; v < PV; v++) {
    if (!used[v] || ptri[v] < 0) continue;
    const t = Math.min(1, Math.max(0, (pd[v] - 0.4 * D) / (inner - 0.4 * D)));
    const s = t * t * (3 - 2 * t);
    for (let k = 0; k < 3; k++) patchPos[v * 3 + k] += s * (onOld[v * 3 + k] - patchPos[v * 3 + k]);
  }

  // ---- stitch the band to the old surface ------------------------------------
  // Both meshes in one numbering: old points first, band points after them.
  const pos = (v: number): number[] => (v < V ? [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]] : [patchPos[(v - V) * 3], patchPos[(v - V) * 3 + 1], patchPos[(v - V) * 3 + 2]]);
  const oldLoops = loops(boundaryNext(oldFaces));
  const bandLoops = loops(boundaryNext(patchFaces)).map((l) => l.map((v) => v + V));
  if (!oldLoops.length || !bandLoops.length) {
    throw new FuseError('Clay could not melt these joins cleanly. Try smoothing around the joins first, or put the parts on again.');
  }
  const dist = (a: number, b: number) => {
    const p = pos(a), q = pos(b);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  };
  const near = (loop: number[], v: number) => {
    let best = Infinity, at = 0;
    for (let i = 0; i < loop.length; i++) {
      const d = dist(loop[i], v);
      if (d < best) { best = d; at = i; }
    }
    return { d: best, at };
  };
  // Pair each old loop with the band loop that runs along it.
  const cost = oldLoops.map((a) =>
    bandLoops.map((b) => {
      const step = Math.max(1, Math.floor(a.length / 24));
      let s = 0, n = 0;
      for (let i = 0; i < a.length; i += step) { s += near(b, a[i]).d; n++; }
      return s / n;
    }),
  );
  const pairs: [number, number][] = [];
  const takenA = new Set<number>(), takenB = new Set<number>();
  const all: [number, number, number][] = [];
  cost.forEach((row, a) => row.forEach((c, b) => all.push([c, a, b])));
  all.sort((x, y) => x[0] - y[0]);
  for (const [c, a, b] of all) {
    if (takenA.has(a) || takenB.has(b) || c > 5 * h) continue;
    takenA.add(a);
    takenB.add(b);
    pairs.push([a, b]);
  }
  const strip: number[] = [];
  // A loop left over is a small slit the band could not cover (under a chin, say): sew it shut.
  const slits = [
    ...oldLoops.filter((_, a) => !takenA.has(a)),
    ...bandLoops.filter((_, b) => !takenB.has(b)),
  ];
  for (const l of slits) {
    const n = l.length;
    let around = 0;
    for (let x = 0; x < n; x++) around += dist(l[x], l[(x + 1) % n]);
    if (n < 3 || around > 120 * h) throw new FuseError('Clay could not melt these joins cleanly. Try smoothing around the joins first, or put the parts on again.');
    if (n === 3) { strip.push(l[2], l[1], l[0]); continue; }
    // Close it like a zip from its two far ends: one side walks forward, the other back.
    let s0 = 0, e0 = 0, far = -1;
    for (let x = 0; x < n; x++) for (let y = x + 2; y < n; y++) {
      const d = dist(l[x], l[y]);
      if (d > far && (y - x) < n - 1) { far = d; s0 = x; e0 = y; }
    }
    const nA = e0 - s0, nB = n - nA;
    const a = (x: number) => l[(s0 + x) % n], b = (x: number) => l[(s0 - x + n) % n];
    strip.push(a(1), a(0), b(1));
    let i = 1, j = 1;
    while (i < nA - 1 || j < nB - 1) {
      const advanceA = j >= nB - 1 || (i < nA - 1 && dist(a(i + 1), b(j)) <= dist(a(i), b(j + 1)));
      if (advanceA) { strip.push(a(i + 1), a(i), b(j)); i++; }
      else { strip.push(b(j), b(j + 1), a(i)); j++; }
    }
    strip.push(a(nA), a(nA - 1), b(nB - 1));
  }
  for (const [ai, bi] of pairs) {
    const A = oldLoops[ai];
    // Walk the band loop against its own direction, so the strip faces the same way as both sides.
    const B = bandLoops[bi].slice().reverse();
    const start = near(B, A[0]).at;
    const n = A.length, m = B.length;
    const a = (x: number) => A[x % n], b = (x: number) => B[(start + x) % m];
    // How far along each loop a point is (0 to 1), so both sides advance together.
    const along = (len: number, at: (x: number) => number) => {
      const s = [0];
      for (let x = 0; x < len; x++) s.push(s[x] + dist(at(x), at(x + 1)));
      return s.map((v) => v / (s[len] || 1));
    };
    const fa = along(n, a), fb = along(m, b);
    let i = 0, j = 0;
    while (i < n || j < m) {
      const advanceA = j >= m || (i < n && fa[i + 1] <= fb[j + 1]);
      if (advanceA) {
        strip.push(a(i + 1), a(i), b(j));
        i++;
      } else {
        strip.push(b(j), b(j + 1), a(i));
        j++;
      }
    }
  }

  // ---- put it together -------------------------------------------------------
  const faces = [...oldFaces, ...patchFaces.map((v) => v + V), ...strip];
  const remap = new Int32Array(V + PV).fill(-1);
  const order: number[] = [];
  for (const v of faces) if (remap[v] < 0) { remap[v] = order.length; order.push(v); }
  const N = order.length;
  const positions = new Float32Array(N * 3), base = new Float32Array(N * 3), colors = new Float32Array(N * 3);
  const surface = new Float32Array(N * 2), matIds = new Uint8Array(N);
  const from = new Int32Array(N).fill(-1), tri = new Int32Array(N).fill(-1), bary = new Float32Array(N * 3);
  for (let n = 0; n < N; n++) {
    const v = order[n];
    if (v < V) {
      from[n] = v;
      for (let k = 0; k < 3; k++) {
        positions[n * 3 + k] = P[v * 3 + k];
        base[n * 3 + k] = raw.base ? raw.base[v * 3 + k] : P[v * 3 + k];
        colors[n * 3 + k] = raw.colors ? raw.colors[v * 3 + k] : CLAY_LINEAR[k];
      }
      surface[n * 2] = raw.surface ? raw.surface[v * 2] : CLAY_ROUGHNESS;
      surface[n * 2 + 1] = raw.surface ? raw.surface[v * 2 + 1] : 0;
      matIds[n] = raw.matIds ? raw.matIds[v] : 0;
    } else {
      const u = v - V, t = ptri[u];
      tri[n] = t;
      for (let k = 0; k < 3; k++) positions[n * 3 + k] = base[n * 3 + k] = patchPos[u * 3 + k];
      bary.set(pbary.subarray(u * 3, u * 3 + 3), n * 3);
      const c = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]], w = pbary.subarray(u * 3, u * 3 + 3);
      for (let k = 0; k < 3; k++) colors[n * 3 + k] = raw.colors ? c.reduce((s, x, q) => s + raw.colors![x * 3 + k] * w[q], 0) : CLAY_LINEAR[k];
      for (let k = 0; k < 2; k++) surface[n * 2 + k] = raw.surface ? c.reduce((s, x, q) => s + raw.surface![x * 2 + k] * w[q], 0) : k ? 0 : CLAY_ROUGHNESS;
      matIds[n] = raw.matIds ? raw.matIds[c[w[0] >= w[1] && w[0] >= w[2] ? 0 : w[1] >= w[2] ? 1 : 2]] : 0;
    }
  }
  const index = Uint32Array.from(faces, (v) => remap[v]);
  // Even out the stitches: soften the points either side of them a little.
  const stitched = new Set<number>();
  for (const [ai, bi] of pairs) for (const v of [...oldLoops[ai], ...bandLoops[bi]]) stitched.add(remap[v]);
  for (const l of slits) for (const v of l) stitched.add(remap[v]);
  // And the points next to them.
  for (let t = 0; t < index.length; t += 3) {
    if (stitched.has(index[t]) || stitched.has(index[t + 1]) || stitched.has(index[t + 2])) {
      for (let k = 0; k < 3; k++) if (!stitched.has(index[t + k])) stitched.add(-1 - index[t + k]);
    }
  }
  for (const v of [...stitched]) if (v < 0) { stitched.delete(v); stitched.add(-1 - v); }
  const around = new Map<number, Set<number>>();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index[t + k], b = index[t + ((k + 1) % 3)];
      if (stitched.has(a)) (around.get(a) ?? around.set(a, new Set()).get(a)!).add(b);
      if (stitched.has(b)) (around.get(b) ?? around.set(b, new Set()).get(b)!).add(a);
    }
  }
  for (let it = 0; it < 4; it++) {
    const moved = new Map<number, number[]>();
    for (const [v, ns] of around) {
      const m = [0, 0, 0];
      for (const u of ns) for (let k = 0; k < 3; k++) m[k] += positions[u * 3 + k] / ns.size;
      moved.set(v, m.map((x, k) => positions[v * 3 + k] + 0.5 * (x - positions[v * 3 + k])));
    }
    for (const [v, m] of moved) positions.set(m, v * 3);
  }
  if (!closed(index)) throw new FuseError('Clay could not melt these joins cleanly. Try smoothing around the joins first, or put the parts on again.');
  return { raw: { positions, index, colors, surface, matIds, base }, map: { from, tri, bary }, seams: pairs.length };
}

/** Carry a per-point array through a fuse: kept points keep their values, new points mix (or take the nearest corner's, for masks). */
export function carryThroughFuse<T extends Float32Array | Uint8Array>(arr: T, stride: number, oldIndex: Uint32Array, map: FuseMap): T {
  const N = map.from.length;
  const out = new (arr.constructor as { new (n: number): T })(N * stride);
  const mask = arr instanceof Uint8Array;
  for (let n = 0; n < N; n++) {
    const v = map.from[n];
    if (v >= 0) {
      for (let k = 0; k < stride; k++) out[n * stride + k] = arr[v * stride + k];
      continue;
    }
    const t = map.tri[n];
    if (t < 0) continue;
    const w = [map.bary[n * 3], map.bary[n * 3 + 1], map.bary[n * 3 + 2]];
    const c = [oldIndex[t * 3], oldIndex[t * 3 + 1], oldIndex[t * 3 + 2]];
    if (mask) {
      const best = w[0] >= w[1] && w[0] >= w[2] ? 0 : w[1] >= w[2] ? 1 : 2;
      for (let k = 0; k < stride; k++) out[n * stride + k] = arr[c[best] * stride + k];
    } else {
      for (let k = 0; k < stride; k++) out[n * stride + k] = arr[c[0] * stride + k] * w[0] + arr[c[1] * stride + k] * w[1] + arr[c[2] * stride + k] * w[2];
    }
  }
  return out;
}

// ---- helpers -------------------------------------------------------------------

function vertexNormals(P: Float32Array, I: Uint32Array): Float32Array {
  const n = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      n[v] += nx;
      n[v + 1] += ny;
      n[v + 2] += nz;
    }
  }
  return n;
}

/** Weights of a point on triangle t's corners. */
function barycentric(P: Float32Array, I: Uint32Array, t: number, p: V3): [number, number, number] {
  const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
  const v0 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
  const v1 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
  const v2 = [p.x - P[a], p.y - P[a + 1], p.z - P[a + 2]];
  const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1);
  const den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-20) return [1, 0, 0];
  const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
  return [Math.max(0, 1 - v - w), Math.max(0, v), Math.max(0, w)];
}

/** For each point on an open edge: the next point along it (edges of triangles with no triangle on the other side). */
/** A number for the edge a→b (points are fewer than 2^26). */
const E = (a: number, b: number) => a * 67108864 + b;

function boundaryNext(faces: number[]): Map<number, number> {
  const count = new Map<number, number>();
  for (let t = 0; t < faces.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const e = E(faces[t + k], faces[t + ((k + 1) % 3)]);
      count.set(e, (count.get(e) ?? 0) + 1);
    }
  }
  const next = new Map<number, number>();
  for (let t = 0; t < faces.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = faces[t + k], b = faces[t + ((k + 1) % 3)];
      if (count.get(E(a, b))! > (count.get(E(b, a)) ?? 0)) next.set(a, b);
    }
  }
  return next;
}

function loops(next: Map<number, number>): number[][] {
  const out: number[][] = [];
  const seen = new Set<number>();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop: number[] = [];
    let v = s;
    while (!seen.has(v)) {
      seen.add(v);
      loop.push(v);
      const n = next.get(v);
      if (n === undefined) break;
      v = n;
    }
    out.push(loop);
  }
  return out;
}

/**
 * Tidy a cut surface so each open edge runs in simple loops: drop triangles
 * at points where the edge pinches (two loops touching), and small loose
 * scraps (with open edges, for the old surface; any, for the new band).
 */
function tidy(faces: number[], keepClosedScraps: boolean): number[] {
  let f = faces;
  for (let round = 0; round < 12; round++) {
    const edges = new Map<number, number>();
    for (let t = 0; t < f.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const e = E(f[t + k], f[t + ((k + 1) % 3)]);
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    // An open edge: more triangles use a→b than b→a.
    const isOpen = (a: number, b: number) => (edges.get(E(a, b)) ?? 0) > (edges.get(E(b, a)) ?? 0);
    const outCount = new Map<number, number>();
    for (let t = 0; t < f.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = f[t + k], b = f[t + ((k + 1) % 3)];
        if (isOpen(a, b)) outCount.set(a, (outCount.get(a) ?? 0) + 1);
      }
    }
    const bad = new Set<number>();
    for (const [v, c] of outCount) if (c > 1) bad.add(v);
    // Triangles hanging by one edge or a corner.
    const kept: number[] = [];
    for (let t = 0; t < f.length; t += 3) {
      const a = f[t], b = f[t + 1], c = f[t + 2];
      const open = +isOpen(a, b) + +isOpen(b, c) + +isOpen(c, a);
      if (bad.has(a) || bad.has(b) || bad.has(c) || open >= 2) continue;
      kept.push(a, b, c);
    }
    const changed = kept.length !== f.length;
    f = kept;
    if (!changed) break;
  }
  // Loose scraps.
  const tris = f.length / 3;
  const parent = new Int32Array(tris).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const byEdge = new Map<number, number>();
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) {
      const a = f[t * 3 + k], b = f[t * 3 + ((k + 1) % 3)];
      const key = a < b ? E(a, b) : E(b, a);
      const o = byEdge.get(key);
      if (o === undefined) byEdge.set(key, t);
      else parent[find(t)] = find(o);
    }
  }
  const size = new Map<number, number>(), open = new Map<number, number>();
  const next = boundaryNext(f);
  for (let t = 0; t < tris; t++) {
    const r = find(t);
    size.set(r, (size.get(r) ?? 0) + 1);
    for (let k = 0; k < 3; k++) if (next.get(f[t * 3 + k]) === f[t * 3 + ((k + 1) % 3)]) open.set(r, 1);
  }
  const out: number[] = [];
  for (let t = 0; t < tris; t++) {
    const r = find(t);
    if (size.get(r)! < 40 && (!keepClosedScraps || open.has(r))) continue;
    out.push(f[t * 3], f[t * 3 + 1], f[t * 3 + 2]);
  }
  return out;
}

function closed(index: Uint32Array): boolean {
  const count = new Map<number, number>();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const key = E(index[t + k], index[t + ((k + 1) % 3)]);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  }
  // Watertight: every edge is used as often one way as the other.
  for (const [key, c] of count) {
    const a = Math.floor(key / 67108864), b = key % 67108864;
    if (count.get(E(b, a)) !== c) return false;
  }
  return true;
}
