import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { parseProject, serializeProject } from '../src/core/project';
import { faceGuide, headFrame } from '../src/core/proportions';
import { boneIndex } from '../src/core/rig';
import { pieces } from '../src/core/parts';

function figure(): Clay {
  const clay = new Clay();
  clay.run('new', { shape: 'figure' });
  return clay;
}

/** Edges used by one triangle only: holes. */
function openEdges(clay: Clay): number {
  const idx = clay.model.mesh!.index, V = clay.model.mesh!.vertexCount;
  const count = new Map<number, number>();
  for (let t = 0; t < idx.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = idx[t + k], b = idx[t + ((k + 1) % 3)];
      const key = Math.min(a, b) * V + Math.max(a, b);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const c of count.values()) if (c === 1) open++;
  return open;
}

function regionSize(clay: Clay, name: string): number {
  return clay.model.regions.get(name)!.reduce((a, b) => a + b, 0);
}

describe('body parts', { timeout: 60_000 }, () => {
  it('puts a realistic head on the neck, closed, with the eyes where the proportion rules say', () => {
    const clay = figure();
    const before = headFrame(clay.model.mesh!);
    clay.run('part.add', { part: 'head' });
    expect(clay.model.regions.has('head')).toBe(true);
    expect(openEdges(clay)).toBe(0);
    const f = headFrame(clay.model.mesh!);
    expect(f.source).toBe('neck');
    // Same height as the old head, so the body keeps its proportions.
    expect(f.crown).toBeCloseTo(before.crown, 1);
    // The template's eyes sit halfway down the old head; the guide, measuring the new head, agrees.
    const g = faceGuide(clay.model.mesh!, f, 'realistic');
    const H = f.crown - f.chin;
    const eyeGuide = f.chin + g.levels.eyes * H;
    const eyeTemplate = before.chin + 0.5 * (before.crown - before.chin);
    expect(Math.abs(eyeGuide - eyeTemplate)).toBeLessThan(0.06 * H);
  });

  it('replaces a head instead of stacking heads', () => {
    const clay = figure();
    clay.run('part.add', { part: 'head', style: 'realistic' });
    const once = clay.model.mesh!.vertexCount;
    clay.run('part.add', { part: 'head', style: 'realistic' });
    expect(Math.abs(clay.model.mesh!.vertexCount - once)).toBeLessThan(50);
    clay.run('part.add', { part: 'head', style: 'cartoon' });
    expect(openEdges(clay)).toBe(0);
    expect(regionSize(clay, 'head')).toBeGreaterThan(5000);
  });

  it('puts on two hands that mirror each other exactly', () => {
    const clay = figure();
    clay.run('part.add', { part: 'hand' });
    expect(openEdges(clay)).toBe(0);
    const left = regionSize(clay, 'left_hand'), right = regionSize(clay, 'right_hand');
    expect(left).toBe(right);
    expect(left).toBeGreaterThan(3000);
    const p = clay.model.mesh!.positions;
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    const rights = new Set<string>();
    const R = clay.model.regions.get('right_hand')!, L = clay.model.regions.get('left_hand')!;
    for (let v = 0; v < R.length; v++) if (R[v]) rights.add(key(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]));
    let missing = 0;
    for (let v = 0; v < L.length; v++) if (L[v] && !rights.has(key(-p[v * 3], p[v * 3 + 1], p[v * 3 + 2]))) missing++;
    expect(missing).toBe(0);
    // Longer than the old mitten: a hand is about a tenth of the body's height.
    const box = clay.model.mesh!.bounds();
    expect(box.max.x).toBeGreaterThan(0.88);
  });

  it('puts one hand on, from the bones, and skins it to the hand', () => {
    const clay = figure();
    clay.run('bones.template', { template: 'human' });
    clay.run('bones.autoskin');
    clay.run('part.add', { part: 'hand', side: 'left', style: 'open' });
    expect(clay.model.regions.has('right_hand')).toBe(false);
    const rig = clay.model.rig!;
    const B = rig.names.length, V = clay.model.mesh!.vertexCount;
    expect(rig.weights!.length).toBe(V * B);
    const hand = boneIndex(rig, 'LeftHand');
    const L = clay.model.regions.get('left_hand')!;
    let onHand = 0, n = 0;
    for (let v = 0; v < V; v++) {
      if (!L[v]) continue;
      n++;
      let top = 0;
      for (let b = 1; b < B; b++) if (rig.weights![v * B + b] > rig.weights![v * B + top]) top = b;
      if (top === hand) onHand++;
    }
    expect(onHand / n).toBeGreaterThan(0.6);
  });

  it('keeps expressions for hands but starts a new head without them', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'Smile', start: 'smile' });
    clay.run('part.add', { part: 'hand' });
    expect(clay.model.expressions[0].delta.length).toBe(clay.model.mesh!.vertexCount * 3);
    clay.run('part.add', { part: 'head' });
    expect(clay.model.expressions).toEqual([]);
    // On the new head, the smile start has real features to move.
    clay.run('expression.new', { name: 'Smile', start: 'smile' });
    const d = clay.model.expressions[0].delta;
    let moved = 0;
    for (let k = 1; k < d.length; k += 3) if (d[k] > 0.002) moved++;
    expect(moved).toBeGreaterThan(20);
  });

  it('undoes, saves and replays exactly', () => {
    const clay = figure();
    const tris = clay.model.triangles;
    clay.run('part.add', { part: 'head', style: 'cartoon' });
    clay.run('part.add', { part: 'hand', style: 'relaxed' });
    const copy = new Clay();
    copy.replaceProject(parseProject(serializeProject(clay.project)));
    expect(Array.from(copy.model.mesh!.positions)).toEqual(Array.from(clay.model.mesh!.positions));
    clay.run('undo', { count: 2 });
    expect(clay.model.triangles).toBe(tris);
  });

  it('explains what it cannot do', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    expect(() => clay.run('part.add', { part: 'head' })).toThrow(/figure with a neck/);
    expect(() => clay.run('part.add', { part: 'hand' })).toThrow(/Hands go on a figure/);
    const fig = figure();
    expect(() => fig.run('part.add', { part: 'tail' })).toThrow(/head, hand, foot or torso/);
    expect(() => fig.run('part.add', { part: 'torso', side: 'left' })).toThrow(/no side/);
    expect(() => fig.run('part.add', { part: 'foot', style: 'sandal' })).toThrow(/bare or boot/);
    expect(() => clay.run('part.add', { part: 'foot' })).toThrow(/Feet go on a figure/);
    expect(() => clay.run('part.add', { part: 'torso' })).toThrow(/A torso goes on a figure/);
    expect(() => fig.run('part.add', { part: 'head', style: 'anime' })).toThrow(/realistic or cartoon/);
  });

  it('puts on two feet that mirror each other, standing on the ground', () => {
    for (const style of ['bare', 'boot']) {
      const clay = figure();
      clay.run('part.add', { part: 'foot', style });
      expect(openEdges(clay)).toBe(0);
      const left = regionSize(clay, 'left_foot'), right = regionSize(clay, 'right_foot');
      expect(left).toBe(right);
      expect(left).toBeGreaterThan(3000);
      const p = clay.model.mesh!.positions, L = clay.model.regions.get('left_foot')!;
      let minY = Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let v = 0; v < L.length; v++) {
        if (!L[v]) continue;
        minY = Math.min(minY, p[v * 3 + 1]);
        minZ = Math.min(minZ, p[v * 3 + 2]);
        maxZ = Math.max(maxZ, p[v * 3 + 2]);
      }
      // On the ground, a foot about 15% of the body's height long, toes to the front.
      expect(Math.abs(minY - clay.model.mesh!.bounds().min.y)).toBeLessThan(0.01);
      expect(maxZ - minZ).toBeGreaterThan(0.22);
      expect(maxZ - minZ).toBeLessThan(0.32);
      expect(maxZ).toBeGreaterThan(0.12);
      expect(minZ).toBeLessThan(-0.06);
    }
  }, 30_000);

  it('puts on a torso, replaces it cleanly, and other parts still go on afterwards', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'smile', start: 'smile' });
    clay.run('part.add', { part: 'torso' });
    expect(openEdges(clay)).toBe(0);
    const once = regionSize(clay, 'torso');
    expect(once).toBeGreaterThan(8000);
    // The face is untouched, so its expressions stay.
    expect(clay.model.expressions.map((e) => e.name)).toEqual(['smile']);
    const tris = clay.model.mesh!.index.length / 3;
    clay.run('part.add', { part: 'torso', style: 'feminine' });
    expect(openEdges(clay)).toBe(0);
    expect(Math.abs(clay.model.mesh!.index.length / 3 - tris)).toBeLessThan(0.1 * tris);
    clay.run('part.add', { part: 'head' });
    clay.run('part.add', { part: 'hand' });
    clay.run('part.add', { part: 'foot' });
    expect(openEdges(clay)).toBe(0);
    for (const r of ['torso', 'head', 'left_hand', 'right_hand', 'left_foot', 'right_foot']) expect(regionSize(clay, r)).toBeGreaterThan(2000);
    expect(headFrame(clay.model.mesh!).source).toBe('neck');
    // The torso is mirror-symmetric.
    const p = clay.model.mesh!.positions, T = clay.model.regions.get('torso')!;
    let sx = 0;
    for (let v = 0; v < T.length; v++) if (T[v]) sx += p[v * 3];
    expect(Math.abs(sx / regionSize(clay, 'torso'))).toBeLessThan(1e-4);
  }, 30_000);

  it('exports a figure with new parts as a valid game file', async () => {
    const clay = figure();
    clay.run('part.add', { part: 'head' });
    clay.run('part.add', { part: 'hand' });
    clay.run('part.add', { part: 'torso', style: 'feminine' });
    clay.run('part.add', { part: 'foot', style: 'boot' });
    clay.run('bones.template', { template: 'human' });
    clay.run('bones.autoskin');
    clay.run('budget', { budget: 'character' });
    const file = (await clay.run('export')) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.messages.filter((m: { severity: number }) => m.severity === 0)).toEqual([]);
    expect(file.triangles).toBeLessThanOrEqual(10_000);
  }, 30_000);

  it('melts the joins into one closed surface, keeping paint, regions and expressions', () => {
    const clay = figure();
    expect(() => clay.run('part.fuse')).toThrow(/Nothing to fuse/);
    clay.run('part.add', { part: 'head' });
    clay.run('part.add', { part: 'hand' });
    clay.run('expression.new', { name: 'smile', start: 'smile' });
    clay.run('paint.all', { color: '#3366cc' });
    const before = clay.model.mesh!.vertexCount;
    const heads = regionSize(clay, 'head');
    clay.run('part.fuse');
    const m = clay.model.mesh!;
    expect(openEdges(clay)).toBe(0);
    const root = pieces(m.index, m.vertexCount);
    expect(new Set(root).size).toBe(1);
    // Only the joins change: most points stay.
    expect(m.vertexCount).toBeGreaterThan(0.7 * before);
    expect(Math.abs(regionSize(clay, 'head') - heads)).toBeLessThan(0.15 * heads);
    expect(clay.model.expressions.map((e) => e.name)).toEqual(['smile']);
    // Paint comes along into the rebuilt band too.
    const c = m.colors;
    let off = 0;
    for (let v = 0; v < m.vertexCount; v++) if (Math.abs(c[v * 3 + 2] - c[0 * 3 + 2]) > 0.02) off++;
    expect(off).toBe(0);
    // Still mirror-symmetric in size.
    const box = m.bounds();
    expect(Math.abs(box.max.x + box.min.x)).toBeLessThan(0.002);
    // A part can still be put on again afterwards, and undo brings the separate parts back.
    clay.run('part.add', { part: 'head', style: 'cartoon' });
    expect(openEdges(clay)).toBe(0);
    clay.run('undo');
    clay.run('undo');
    expect(new Set(pieces(clay.model.mesh!.index, clay.model.mesh!.vertexCount)).size).toBeGreaterThan(1);
  });

  it('melts a whole character made of parts, and replays the same', () => {
    const clay = figure();
    clay.run('part.add', { part: 'torso', style: 'feminine' });
    clay.run('part.add', { part: 'head', style: 'cartoon' });
    clay.run('part.add', { part: 'hand' });
    clay.run('part.add', { part: 'foot', style: 'boot' });
    clay.run('part.fuse');
    expect(openEdges(clay)).toBe(0);
    const m = clay.model.mesh!;
    expect(new Set(pieces(m.index, m.vertexCount)).size).toBe(1);
    const again = new Clay();
    again.replaceProject(parseProject(serializeProject(clay.project)));
    expect(again.model.mesh!.vertexCount).toBe(m.vertexCount);
    expect(Array.from(again.model.mesh!.positions.subarray(0, 300))).toEqual(Array.from(m.positions.subarray(0, 300)));
  });
});
