import { describe, expect, it } from 'vitest';
import { Clay } from '../src/core/clay';
import { bodyGuide, faceGuide, headFrame, headsVerdict } from '../src/core/proportions';

describe('proportion guides', () => {
  it('finds the head of a figure by its neck', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    const mesh = clay.model.mesh!;
    const f = headFrame(mesh);
    expect(f.source).toBe('neck');
    expect(f.crown).toBeCloseTo(1.75, 2);
    // The base figure's head is about 0.24 m tall and 0.2 m wide.
    expect(f.crown - f.chin).toBeGreaterThan(0.2);
    expect(f.crown - f.chin).toBeLessThan(0.3);
    expect(f.width).toBeGreaterThan(0.17);
    expect(f.width).toBeLessThan(0.23);
    expect(Math.abs(f.x)).toBeLessThan(0.01);
  });

  it('uses the Head bone when the figure has bones and skin', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    const plain = headFrame(clay.model.mesh!);
    clay.run('bones.template', { template: 'human' });
    clay.run('bones.autoskin');
    const f = headFrame(clay.model.mesh!, clay.model.rig);
    expect(f.source).toBe('bones');
    expect(Math.abs(f.chin - plain.chin)).toBeLessThan(0.06);
    expect(f.crown).toBeCloseTo(plain.crown, 2);
  });

  it('treats a sphere as all head', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const mesh = clay.model.mesh!;
    const f = headFrame(mesh);
    expect(f.source).toBe('whole');
    const box = mesh.bounds();
    expect(f.chin).toBeCloseTo(box.min.y, 4);
    expect(f.crown).toBeCloseTo(box.max.y, 4);
    expect(bodyGuide(mesh, f)).toBeNull();
  });

  it('places the face by the classic rules, on the surface', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const mesh = clay.model.mesh!;
    const f = headFrame(mesh);
    const g = faceGuide(mesh, f, 'realistic');
    const H = f.crown - f.chin;
    const ids = g.lines.map((l) => l.id);
    for (const id of ['middle', 'hairline', 'brow', 'eyes', 'nose', 'mouth', 'lips']) expect(ids).toContain(id);
    // Eyes halfway down the head.
    const eyes = g.lines.find((l) => l.id === 'eyes')!;
    for (const q of eyes.segments.flat()) expect(q[1]).toBeCloseTo(f.chin + H / 2, 4);
    // Every line point lies on the surface, on the front half.
    const box = mesh.bounds();
    const r = (box.max.x - box.min.x) / 2;
    const c = box.getCenter(new (box.min.constructor as any)());
    for (const l of g.lines) for (const q of l.segments.flat()) {
      const d = Math.hypot(q[0] - c.x, q[1] - c.y, q[2] - c.z);
      expect(Math.abs(d - r)).toBeLessThan(r * 0.04);
      expect(q[2]).toBeGreaterThan(c.z);
    }
    // Five eyes across the head; two eyeballs a gap of one eye apart, a nose, two ears.
    expect(g.eyeWidth).toBeCloseTo(f.width / 5, 6);
    const eyeShapes = g.shapes.filter((s) => s.kind === 'eye');
    expect(eyeShapes).toHaveLength(2);
    const [a, b] = eyeShapes.map((s) => (s.kind === 'eye' ? s.centre[0] : 0));
    expect(Math.abs(a - b)).toBeCloseTo(2 * g.eyeWidth, 4);
    expect(g.shapes.filter((s) => s.kind === 'nose')).toHaveLength(1);
    const ears = g.shapes.filter((s) => s.kind === 'ear');
    expect(ears).toHaveLength(2);
    for (const e of ears) if (e.kind === 'ear') {
      // From the brow to the bottom of the nose.
      expect(e.height).toBeCloseTo((4 / 7 - 2 / 7) * H, 4);
      expect(Math.abs(e.centre[0] - c.x)).toBeGreaterThan(r * 0.9);
    }
    // Cartoon: lower, bigger eyes.
    const toon = faceGuide(mesh, f, 'cartoon');
    expect(toon.levels.eyes).toBeLessThan(g.levels.eyes);
    expect(toon.eyeWidth).toBeGreaterThan(g.eyeWidth);
  });

  it('measures a figure in heads', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    const mesh = clay.model.mesh!;
    const f = headFrame(mesh);
    const body = bodyGuide(mesh, f)!;
    expect(body.heads).toBeGreaterThan(6);
    expect(body.heads).toBeLessThan(8.5);
    expect(body.lines.length).toBeGreaterThanOrEqual(6);
    expect(body.lines[0].label).toContain('Chin');
    for (const l of body.lines) expect(l.segments.length).toBeGreaterThan(0);
    expect(headsVerdict(body.heads)).toMatch(/heads tall/);
  });

  it('does not change the model', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    const before = clay.model.mesh!.positions.slice();
    const f = headFrame(clay.model.mesh!);
    faceGuide(clay.model.mesh!, f);
    bodyGuide(clay.model.mesh!, f);
    expect(clay.model.mesh!.positions).toEqual(before);
  });
});
