import type { RawMesh } from './baseMeshes';

/**
 * Turn a signed distance field (negative inside) into a closed triangle mesh
 * with "surface nets": one vertex per grid cell the surface passes through,
 * and one quad for every grid edge it crosses.
 *
 * The grid is centred on x = 0. With `symmetric` (the default) the field
 * must be mirror-symmetric (f(-x, y, z) = f(x, y, z)); the left half of the
 * mesh is then made an exact mirror image of the right half, as Clay's other
 * starting shapes are. Without it any field works (a hand).
 */
export function surfaceNets(
  field: (x: number, y: number, z: number) => number,
  min: [number, number, number],
  max: [number, number, number],
  h: number,
  symmetric = true,
): RawMesh {
  const hx = Math.max(Math.abs(min[0]), Math.abs(max[0]));
  const nxHalf = Math.ceil(hx / h) + 1;
  const nx = nxHalf * 2;
  const ny = Math.ceil((max[1] - min[1]) / h) + 2;
  const nzHalf = Math.ceil(Math.max(Math.abs(min[2]), Math.abs(max[2])) / h) + 1;
  const nz = nzHalf * 2;
  const y0 = min[1] - h;
  const X = (i: number) => (i - nxHalf) * h;
  const Y = (j: number) => y0 + j * h;
  const Z = (k: number) => (k - nzHalf) * h;

  // Field at every grid point.
  const sx = nx + 1, sy = ny + 1, sz = nz + 1;
  const F = new Float64Array(sx * sy * sz);
  const at = (i: number, j: number, k: number) => (i * sy + j) * sz + k;
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      for (let k = 0; k <= nz; k++) F[at(i, j, k)] = field(X(i), Y(j), Z(k));
    }
  }

  // One vertex per cell the surface crosses: the average of the crossings on its edges.
  const cellIndex = new Int32Array(nx * ny * nz).fill(-1);
  const cell = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
  const positions: number[] = [];
  const corners = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const vertexIn = (i: number, j: number, k: number): [number, number, number] | null => {
    let inside = 0;
    const v = corners.map(([a, b, c]) => F[at(i + a, j + b, k + c)]);
    for (const f of v) if (f < 0) inside++;
    if (inside === 0 || inside === 8) return null;
    let px = 0, py = 0, pz = 0, n = 0;
    for (const [a, b] of edges) {
      const fa = v[a], fb = v[b];
      if ((fa < 0) === (fb < 0)) continue;
      const t = fa / (fa - fb);
      const ca = corners[a], cb = corners[b];
      px += X(i + ca[0]) + (X(i + cb[0]) - X(i + ca[0])) * t;
      py += Y(j + ca[1]) + (Y(j + cb[1]) - Y(j + ca[1])) * t;
      pz += Z(k + ca[2]) + (Z(k + cb[2]) - Z(k + ca[2])) * t;
      n++;
    }
    return [px / n, py / n, pz / n];
  };
  for (let i = symmetric ? nxHalf : 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      for (let k = 0; k < nz; k++) {
        const p = vertexIn(i, j, k);
        if (!p) continue;
        cellIndex[cell(i, j, k)] = positions.length / 3;
        positions.push(p[0], p[1], p[2]);
        if (!symmetric) continue;
        // Its mirror image on the left, exactly.
        cellIndex[cell(nx - 1 - i, j, k)] = positions.length / 3;
        positions.push(-p[0], p[1], p[2]);
      }
    }
  }

  // A quad around each grid edge the surface crosses, wound to face outwards.
  const index: number[] = [];
  const p = positions;
  const d2 = (a: number, b: number) =>
    (p[a * 3] - p[b * 3]) ** 2 + (p[a * 3 + 1] - p[b * 3 + 1]) ** 2 + (p[a * 3 + 2] - p[b * 3 + 2]) ** 2;
  const quad = (q: number[], flip: boolean) => {
    const [a, b, c, d] = flip ? [q[3], q[2], q[1], q[0]] : q;
    if (a < 0 || b < 0 || c < 0 || d < 0) throw new Error('surface nets: open surface');
    // Split along the shorter diagonal; the mirrored quad picks the mirrored diagonal.
    if (d2(a, c) <= d2(b, d)) index.push(a, b, c, a, c, d);
    else index.push(a, b, d, b, c, d);
  };
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      for (let k = 0; k <= nz; k++) {
        const inside = F[at(i, j, k)] < 0;
        if (i < nx && j > 0 && k > 0 && j < ny && k < nz && inside !== F[at(i + 1, j, k)] < 0) {
          quad([cellIndex[cell(i, j - 1, k - 1)], cellIndex[cell(i, j, k - 1)], cellIndex[cell(i, j, k)], cellIndex[cell(i, j - 1, k)]], !inside);
        }
        if (j < ny && i > 0 && k > 0 && i < nx && k < nz && inside !== F[at(i, j + 1, k)] < 0) {
          quad([cellIndex[cell(i - 1, j, k - 1)], cellIndex[cell(i - 1, j, k)], cellIndex[cell(i, j, k)], cellIndex[cell(i, j, k - 1)]], !inside);
        }
        if (k < nz && i > 0 && j > 0 && i < nx && j < ny && inside !== F[at(i, j, k + 1)] < 0) {
          quad([cellIndex[cell(i - 1, j - 1, k)], cellIndex[cell(i, j - 1, k)], cellIndex[cell(i, j, k)], cellIndex[cell(i - 1, j, k)]], !inside);
        }
      }
    }
  }
  return { positions: Float32Array.from(positions), index: Uint32Array.from(index) };
}
