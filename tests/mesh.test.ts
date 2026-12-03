import { describe, expect, it } from 'vitest';
import { Clay } from '../src/core/clay';
import { buildBaseMesh } from '../src/core/mesh/baseMeshes';
import { SculptMesh } from '../src/core/mesh/SculptMesh';
import { SHAPES, SHAPE_NAMES } from '../src/core/shapes';
import type { ShapeName, Vec3 } from '../src/core/types';

/** Closed and consistently oriented: every edge is used once in each direction. */
function checkWatertight(index: Uint32Array) {
  const directed = new Set<string>();
  for (let t = 0; t < index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = index[t + e], b = index[t + ((e + 1) % 3)];
      const key = `${a}>${b}`;
      expect(directed.has(key), `edge ${key} used twice the same way`).toBe(false);
      directed.add(key);
    }
  }
  for (const key of directed) {
    const [a, b] = key.split('>');
    expect(directed.has(`${b}>${a}`), `edge ${key} has no partner: hole in the mesh`).toBe(true);
  }
}

function signedVolume(p: Float32Array, index: Uint32Array): number {
  let v = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
      - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
      + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

function mesh(shape: ShapeName, size?: Vec3) {
  return new SculptMesh(buildBaseMesh(shape, size ?? SHAPES[shape].defaultSize));
}

describe('starting meshes', () => {
  it.each(SHAPE_NAMES)('%s is closed, outward-facing, dense and mirror-symmetric', (shape) => {
    const m = mesh(shape);
    checkWatertight(m.index);
    const [w, h, d] = SHAPES[shape].defaultSize;
    const vol = signedVolume(m.positions, m.index);
    expect(vol).toBeGreaterThan(0); // outward triangles give positive volume
    expect(vol).toBeLessThanOrEqual(w * h * d * 1.0001);
    expect(m.triangleCount).toBeGreaterThan(8000);
    expect(m.triangleCount).toBeLessThan(40000);
    // Every vertex has an exact mirror image across x = 0.
    const keys = new Set<string>();
    for (let i = 0; i < m.positions.length; i += 3) keys.add(`${m.positions[i]},${m.positions[i + 1]},${m.positions[i + 2]}`);
    for (let i = 0; i < m.positions.length; i += 3) {
      expect(keys.has(`${-m.positions[i] || 0},${m.positions[i + 1]},${m.positions[i + 2]}`) ||
        keys.has(`${-m.positions[i]},${m.positions[i + 1]},${m.positions[i + 2]}`)).toBe(true);
    }
    const box = m.bounds();
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.y).toBeCloseTo(h, 6);
    expect(box.max.x - box.min.x).toBeCloseTo(w, 3);
    expect(box.max.z - box.min.z).toBeCloseTo(d, 3);
  });

  it('crate has recessed boards (less volume than a solid box)', () => {
    const m = mesh('crate');
    const vol = signedVolume(m.positions, m.index);
    expect(vol).toBeLessThan(0.8 * 0.5 * 0.5 * 0.99);
    expect(vol).toBeGreaterThan(0.8 * 0.5 * 0.5 * 0.9);
  });

  it('subdivides into four times the triangles without changing the shape', () => {
    const m = mesh('sphere');
    const raw = m.subdivide();
    const fine = new SculptMesh(raw);
    expect(fine.triangleCount).toBe(m.triangleCount * 4);
    checkWatertight(fine.index);
    expect(signedVolume(fine.positions, fine.index)).toBeCloseTo(signedVolume(m.positions, m.index), 9);
  });
});

/** Height of the surface straight above/in front of a point, via probe. */
function surfaceZ(clay: Clay, x: number, y: number): number {
  const hit = clay.run('probe', { from: [x, y, 2], dir: [0, 0, -1] }) as { point: number[] };
  return hit.point[2];
}

describe('brushes', () => {
  const front = (clay: Clay) => {
    const hit = clay.run('probe', { from: [0.05, 0.25, 2], dir: [0, 0, -1] }) as { point: number[] };
    return hit.point;
  };

  it('add clay raises the surface and carve digs into it', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const p = front(clay);
    const before = surfaceZ(clay, 0.05, 0.25);
    clay.run('sculpt', { tool: 'add', path: [p, [p[0] + 0.02, p[1], p[2]]], radius: 0.04, strength: 1 });
    const raised = surfaceZ(clay, 0.05, 0.25);
    expect(raised).toBeGreaterThan(before + 0.001);
    clay.run('sculpt', { tool: 'carve', path: [p, [p[0] + 0.02, p[1], p[2]]], radius: 0.04, strength: 1 });
    clay.run('sculpt', { tool: 'carve', path: [p, [p[0] + 0.02, p[1], p[2]]], radius: 0.04, strength: 1 });
    expect(surfaceZ(clay, 0.05, 0.25)).toBeLessThan(raised - 0.002);
  });

  it('smooth evens out a bump; flatten presses toward a plane', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'cube' });
    const p = [0, 0.25, 0.25];
    for (let i = 0; i < 4; i++) clay.run('sculpt', { tool: 'add', path: [p], radius: 0.03, strength: 1 });
    const bump = surfaceZ(clay, 0, 0.25) - 0.25;
    expect(bump).toBeGreaterThan(0.002);
    for (let i = 0; i < 6; i++) clay.run('sculpt', { tool: 'smooth', path: [p, [0.001, 0.25, 0.25]], radius: 0.06, strength: 1 });
    const smoothed = surfaceZ(clay, 0, 0.25) - 0.25;
    expect(smoothed).toBeLessThan(bump * 0.8);
    for (let i = 0; i < 8; i++) clay.run('sculpt', { tool: 'flatten', path: [p, [0.001, 0.25, 0.25]], radius: 0.12, strength: 1 });
    expect(surfaceZ(clay, 0, 0.25) - 0.25).toBeLessThan(smoothed);
  });

  it('grab pulls an area with the drag', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const p = front(clay);
    clay.run('sculpt', { tool: 'grab', path: [p, [p[0], p[1], p[2] + 0.05]], radius: 0.05 });
    expect(surfaceZ(clay, p[0], p[1])).toBeCloseTo(p[2] + 0.05, 2);
  });

  it('pinch pulls the surface toward the stroke', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'cube' });
    const m = clay.model.mesh!;
    // The front-face vertex nearest a point a little right of the stroke line.
    let v = -1;
    let best = Infinity;
    for (let i = 0; i < m.vertexCount; i++) {
      const x = m.positions[i * 3], y = m.positions[i * 3 + 1], z = m.positions[i * 3 + 2];
      const d = Math.hypot(x - 0.015, y - 0.25, z - 0.25);
      if (d < best) { best = d; v = i; }
    }
    expect(v).toBeGreaterThanOrEqual(0);
    const x0 = m.positions[v * 3];
    clay.run('sculpt', { tool: 'pinch', path: [[0, 0.2, 0.25], [0, 0.3, 0.25]], radius: 0.05, strength: 1, symmetry: false });
    expect(m.positions[v * 3]).toBeLessThan(x0);
  });

  it('symmetry mirrors a stroke across x = 0', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    clay.run('symmetry', { on: true });
    const hit = clay.run('probe', { from: [0.1, 0.3, 2], dir: [0, 0, -1] }) as { point: number[] };
    clay.run('sculpt', { tool: 'add', path: [hit.point], radius: 0.04, strength: 1 });
    const right = surfaceZ(clay, 0.1, 0.3);
    const left = surfaceZ(clay, -0.1, 0.3);
    expect(Math.abs(right - left)).toBeLessThan(1e-5);
  });
});

describe('history', () => {
  const stroke = (clay: Clay, tool: 'add' | 'carve' | 'grab', pts: number[][], radius = 0.04, strength = 0.8) => {
    clay.beginStroke(tool, radius, strength);
    for (const p of pts) clay.strokePoint(p as [number, number, number]);
    clay.endStroke();
  };
  const path = (n: number, y = 0.3) => Array.from({ length: n }, (_, i) => [-0.08 + i * 0.01, y, 0.24 + Math.sin(i) * 0.002]);

  it('a live stroke and its replay from the saved file give exactly the same mesh', () => {
    const a = new Clay();
    a.run('new', { shape: 'sphere' });
    a.run('symmetry', { on: true });
    stroke(a, 'add', path(15));
    stroke(a, 'carve', path(12, 0.35), 0.02);
    stroke(a, 'grab', [[0.05, 0.2, 0.24], [0.06, 0.21, 0.27], [0.07, 0.22, 0.3]]);
    a.run('detail', { level: 'medium' });
    stroke(a, 'carve', path(10, 0.25), 0.015);
    const { text } = a.run('save') as { text: string };

    const b = new Clay();
    b.run('open', { text });
    expect(b.project.steps.length).toBe(6);
    expect(b.model.mesh!.positions).toEqual(a.model.mesh!.positions);
  });

  it('undo puts every vertex back exactly; redo brings the stroke back exactly', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'cube' });
    const before = clay.model.mesh!.positions.slice();
    stroke(clay, 'add', path(20, 0.25));
    const after = clay.model.mesh!.positions.slice();
    expect(after).not.toEqual(before);
    clay.run('undo');
    expect(clay.model.mesh!.positions).toEqual(before);
    clay.run('redo');
    expect(clay.model.mesh!.positions).toEqual(after);
  });

  it('undoes detail and new back to the previous mesh', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const tris = clay.model.triangles;
    clay.run('detail', { level: 'medium' });
    expect(clay.model.triangles).toBe(tris * 4);
    expect(() => clay.run('detail', { level: 'low' })).toThrow(/use undo/i);
    clay.run('undo');
    expect(clay.model.triangles).toBe(tris);
    expect(clay.model.detail).toBe('low');
  });

  it('caps detail at what the device can handle', () => {
    const clay = new Clay(undefined, { maxTriangles: 80_000 });
    clay.run('new', { shape: 'sphere' });
    expect(() => clay.run('detail', { level: 'high' })).toThrow(/up to 80,000/);
    clay.run('detail', { level: 'medium' });
  });

  it('still undoes correctly after old history is dropped to save memory', () => {
    const clay = new Clay(undefined, { undoBudgetBytes: 1 }); // keeps almost nothing
    clay.run('new', { shape: 'cube' });
    const before = clay.model.mesh!.positions.slice();
    stroke(clay, 'add', path(10, 0.25));
    stroke(clay, 'carve', path(10, 0.3));
    clay.run('undo', { count: 2 });
    expect(clay.model.mesh!.positions).toEqual(before);
  });

  it('a cancelled stroke leaves nothing behind', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'cube' });
    const before = clay.model.mesh!.positions.slice();
    clay.beginStroke('add', 0.04, 1);
    for (const p of path(10, 0.25)) clay.strokePoint(p as [number, number, number]);
    clay.cancelStroke();
    expect(clay.model.mesh!.positions).toEqual(before);
    expect(clay.project.steps.length).toBe(1);
  });
});
