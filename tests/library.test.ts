import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { MemoryLibrary, PartFileError, parsePartFile, partFileText } from '../src/core/library';
import { parseProject, serializeProject } from '../src/core/project';
import { SHAPES } from '../src/core/shapes';
import { headFrame } from '../src/core/proportions';
import { readNose } from '../src/core/nose';

function figure(library = new MemoryLibrary(), size?: number[]): Clay {
  const clay = new Clay();
  clay.library = library;
  clay.run('new', { shape: 'figure', ...(size ? { size } : {}) });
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

/** The points of a region: positions, colours. */
function regionPoints(clay: Clay, name: string): { p: number[][]; c: number[][] } {
  const m = clay.model.mesh!, r = clay.model.regions.get(name)!;
  const p: number[][] = [], c: number[][] = [];
  for (let v = 0; v < m.vertexCount; v++) {
    if (!r[v]) continue;
    p.push([m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]]);
    c.push([m.colors[v * 3], m.colors[v * 3 + 1], m.colors[v * 3 + 2]]);
  }
  return { p, c };
}

function box(points: number[][]): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const q of points) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], q[i]); max[i] = Math.max(max[i], q[i]); }
  return { min, max };
}

describe('parts library', { timeout: 120_000 }, () => {
  it('saves a painted hand and puts it on another figure, both sides, mirrored, closed, with its paint', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'hand', style: 'open' });
    a.run('paint.region', { region: 'left_hand', color: '#3355cc' });
    const saved = a.run('part.save', { part: 'hand', name: 'Blue hand' }) as { points: number; replaced: boolean };
    expect(saved.points).toBeGreaterThan(1000);
    expect(saved.replaced).toBe(false);
    expect(a.run('part.library')).toMatchObject({ parts: [{ name: 'Blue hand', part: 'hand' }] });
    const original = box(regionPoints(a, 'left_hand').p);

    const b = figure(lib);
    b.run('part.add', { saved: 'Blue hand' });
    expect(openEdges(b)).toBe(0);
    const left = regionPoints(b, 'left_hand'), right = regionPoints(b, 'right_hand');
    // In the same place on a figure of the same size.
    const placed = box(left.p);
    // (Towards the body it differs: it goes into the arm less far than a new hand does.)
    expect(Math.abs(placed.max[0] - original.max[0])).toBeLessThan(0.01);
    for (let i = 1; i < 3; i++) {
      expect(Math.abs(placed.min[i] - original.min[i])).toBeLessThan(0.01);
      expect(Math.abs(placed.max[i] - original.max[i])).toBeLessThan(0.01);
    }
    // Mirrored exactly.
    expect(right.p.length).toBe(left.p.length);
    const mirrored = box(right.p.map(([x, y, z]) => [-x, y, z]));
    for (let i = 0; i < 3; i++) expect(mirrored.min[i]).toBeCloseTo(placed.min[i], 4);
    // Painted blue, both sides.
    const blue = (c: number[][]) => c.filter(([r, , bl]) => bl > 0.4 && r < 0.1).length / c.length;
    expect(blue(left.c)).toBeGreaterThan(0.9);
    expect(blue(right.c)).toBeGreaterThan(0.9);
    expect(b.project.steps.at(-1)!.args.saved).toBeTruthy();
  });

  it('sizes a saved part to the figure it goes on', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'hand' });
    a.run('part.save', { part: 'hand', side: 'right', name: 'Hand' });
    const small = box(regionPoints(a, 'right_hand').p);
    const big = figure(lib, SHAPES.figure.defaultSize.map((s) => s * 1.3));
    big.run('part.add', { saved: 'Hand', side: 'right' });
    expect(openEdges(big)).toBe(0);
    const grown = box(regionPoints(big, 'right_hand').p);
    // Across the hand (along it, a new hand reaches further into the arm than a saved one).
    const span = (b: { min: number[]; max: number[] }) => b.max[1] - b.min[1];
    expect(span(grown) / span(small)).toBeGreaterThan(1.15);
    expect(span(grown) / span(small)).toBeLessThan(1.45);
  });

  it('keeps a saved head\'s expressions, and the project replays the same without the library', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'head', style: 'cartoon' });
    a.run('expression.new', { name: 'Smile', start: 'smile' });
    expect(a.run('part.save', { part: 'head', name: 'Grin' })).toMatchObject({ expressions: ['Smile'] });

    const b = figure(lib);
    b.run('part.add', { part: 'hand' });
    b.run('part.add', { saved: 'Grin' });
    expect(openEdges(b)).toBe(0);
    expect(b.model.expressions.map((e) => e.name)).toEqual(['Smile']);
    const smile = b.model.expressions[0].delta, head = b.model.regions.get('head')!;
    let moved = 0, elsewhere = 0;
    for (let v = 0; v < head.length; v++) {
      const d = Math.hypot(smile[v * 3], smile[v * 3 + 1], smile[v * 3 + 2]);
      if (head[v]) moved = Math.max(moved, d);
      else elsewhere = Math.max(elsewhere, d);
    }
    expect(moved).toBeGreaterThan(0.003);
    expect(elsewhere).toBe(0);

    // The saved part is in the step: a fresh Clay with an empty library opens it the same.
    const copy = new Clay();
    copy.replaceProject(parseProject(serializeProject(b.project)));
    expect(copy.library.list()).toEqual([]);
    expect(Array.from(copy.model.mesh!.positions)).toEqual(Array.from(b.model.mesh!.positions));
    b.run('undo');
    expect(b.model.regions.has('head')).toBe(false);
  });

  it('saves parts from a melted character and melts them onto a new one', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'torso', style: 'masculine' });
    a.run('part.add', { part: 'head', style: 'realistic' });
    a.run('part.add', { part: 'arm', style: 'lean' });
    a.run('part.add', { part: 'leg', style: 'strong' });
    a.run('part.add', { part: 'hand' });
    a.run('part.add', { part: 'foot', style: 'boot' });
    a.run('part.fuse');
    for (const part of ['head', 'torso', 'arm', 'leg', 'hand', 'foot']) a.run('part.save', { part, name: part });
    expect(lib.list().length).toBe(6);

    const b = figure(lib);
    for (const part of ['torso', 'arm', 'leg', 'head', 'hand', 'foot']) b.run('part.add', { saved: part });
    expect(openEdges(b)).toBe(0);
    expect(b.model.regions.has('left_leg') && b.model.regions.has('right_foot')).toBe(true);
    b.run('part.fuse');
    expect(openEdges(b)).toBe(0);
    // Still a figure of the same height, standing where it stood.
    const before = a.model.mesh!.bounds(), after = b.model.mesh!.bounds();
    expect(after.max.y - after.min.y).toBeCloseTo(before.max.y - before.min.y, 1);
  });

  it('exports a figure with saved parts as a valid game file', async () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'foot', style: 'boot' });
    a.run('part.save', { part: 'foot', name: 'Boot' });
    const b = figure(lib);
    b.run('part.add', { saved: 'Boot' });
    b.run('bones.template', { template: 'human' });
    b.run('bones.autoskin');
    b.run('budget', { budget: 'character' });
    const file = (await b.run('export')) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.messages.filter((m: { severity: number }) => m.severity === 0)).toEqual([]);
  });

  it('moves a part to another device as a file', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'foot', style: 'boot' });
    a.run('part.save', { part: 'foot', side: 'right', name: 'Boot' });
    const text = partFileText({ ...lib.get('Boot')!, picture: 'data:image/png;base64,AAAA' });
    const other = new MemoryLibrary();
    other.put(parsePartFile(text));
    const b = figure(other);
    b.run('part.add', { saved: 'Boot', side: 'left' });
    expect(openEdges(b)).toBe(0);
    expect(b.model.regions.has('left_foot')).toBe(true);
    expect(other.get('Boot')!.picture).toBe('data:image/png;base64,AAAA');
    expect(() => parsePartFile('{"name": "x"}')).toThrow(PartFileError);
    expect(() => parsePartFile('not json')).toThrow(PartFileError);
    const broken = JSON.parse(text);
    broken.data = broken.data.slice(0, 200);
    other.put(parsePartFile(JSON.stringify({ ...broken, name: 'Broken' })));
    expect(() => b.run('part.add', { saved: 'Broken' })).toThrow(/damaged/);
  });

  it('explains what it cannot do', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    expect(() => a.run('part.add', { saved: 'Nope' })).toThrow(/library is empty/);
    expect(() => a.run('part.save', { part: 'hand' })).toThrow(/name/);
    expect(() => a.run('part.save', { part: 'head', side: 'left', name: 'x' })).toThrow(/no side/);
    a.run('part.save', { part: 'hand', name: 'Mitt' });
    expect(() => a.run('part.add', { saved: 'Mitt', part: 'foot' })).toThrow(/is a hand, not a foot/);
    expect(() => a.run('part.add', { saved: 'Mitt', style: 'open' })).toThrow(/no style/);
    expect(() => a.run('part.add', { saved: 'Nope' })).toThrow(/Your parts: "Mitt"/);
    expect(a.run('part.save', { part: 'hand', name: 'Mitt' })).toMatchObject({ replaced: true });
    expect(a.run('part.forget', { name: 'Mitt' })).toMatchObject({ parts: [] });
    expect(() => a.run('part.forget', { name: 'Mitt' })).toThrow(/no saved part/);
    const box = new Clay();
    box.library = lib;
    box.run('new', { shape: 'crate' });
    expect(() => box.run('part.save', { part: 'head', name: 'x' })).toThrow(/neck|figure/);
  });
});

describe('noses in the library', { timeout: 120_000 }, () => {
  /** The nose's height above the face around it, at its highest, in head heights. */
  const peak = (c: Clay) => Math.max(...Array.from(readNose(c.model.mesh!, c.model.rig).relief).filter((r) => !Number.isNaN(r)));
  /** Points behind the middle of the head, in order. */
  const back = (c: Clay, z: number) => {
    const m = c.model.mesh!, out: number[] = [];
    for (let v = 0; v < m.vertexCount; v++) if (m.positions[v * 3 + 2] < z) out.push(m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]);
    return out;
  };

  it('swaps a realistic nose onto a cartoon head: closed, in place, the rest of the head as it was', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'head', style: 'realistic' });
    expect(a.run('part.save', { part: 'nose', name: 'Roman' })).toMatchObject({ part: 'nose', expressions: [] });
    expect(lib.get('Roman')!.kind).toBe('nose');

    const b = figure(lib);
    b.run('part.add', { part: 'head', style: 'cartoon' });
    const middle = headFrame(b.model.mesh!, b.model.rig).z - 0.01;
    const behind = back(b, middle);
    const small = peak(b);
    const out = b.run('part.add', { saved: 'Roman' }) as { parts: string[] };
    expect(out.parts).toContain('nose');
    expect(openEdges(b)).toBe(0);
    expect(back(b, middle)).toEqual(behind);
    // As tall as the saved one (in head heights), taller than the cartoon nose it replaced.
    expect(peak(b)).toBeGreaterThan(small * 1.1);
    expect(peak(b)).toBeCloseTo(peak(a), 1);
    // The new nose sits where the old one was: the bottom of the nose, above the mouth.
    const f = headFrame(b.model.mesh!, b.model.rig), H = f.crown - f.chin;
    const { p } = regionPoints(b, 'nose');
    const ys = p.map((q) => (q[1] - f.chin) / H);
    expect(Math.min(...ys)).toBeGreaterThan(0.25);
    expect(Math.max(...ys)).toBeLessThan(0.68);
    expect(Math.max(...p.map((q) => Math.abs(q[0] - f.x) / f.width))).toBeLessThan(0.2);

    // In the project, undoable, and it replays the same without the library.
    const copy = new Clay();
    copy.replaceProject(parseProject(serializeProject(b.project)));
    expect(Array.from(copy.model.mesh!.positions)).toEqual(Array.from(b.model.mesh!.positions));
    b.run('undo');
    expect(b.model.regions.has('nose')).toBe(false);
    expect(peak(b)).toBeCloseTo(small, 5);
  });

  it('keeps the expressions, paint and the rest of the figure', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'head', style: 'cartoon' });
    a.run('part.save', { part: 'nose', name: 'Button' });
    const b = figure(lib);
    b.run('part.add', { part: 'head', style: 'realistic' });
    b.run('paint.region', { region: 'head', color: '#cc8866' });
    b.run('expression.new', { name: 'Smile', start: 'smile' });
    b.run('part.add', { saved: 'Button' });
    expect(openEdges(b)).toBe(0);
    const m = b.model.mesh!;
    expect(b.model.expressions.map((e) => e.name)).toEqual(['Smile']);
    expect(b.model.expressions[0].delta.length).toBe(m.vertexCount * 3);
    const head = b.model.regions.get('head')!;
    expect(head.length).toBe(m.vertexCount);
    // The nose is painted like the face around it.
    const { c } = regionPoints(b, 'nose');
    const { c: face } = regionPoints(b, 'head');
    expect(c[0]).toEqual(face[0]);
    // A second nose goes on over the first.
    a.run('part.add', { part: 'head', style: 'realistic' });
    a.run('part.save', { part: 'nose', name: 'Roman' });
    b.run('part.add', { saved: 'Roman' });
    expect(openEdges(b)).toBe(0);
    expect(peak(b)).toBeCloseTo(peak(a), 1);
  });

  it('exports a figure with a swapped nose as a valid game file', async () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    a.run('part.add', { part: 'head', style: 'realistic' });
    a.run('part.save', { part: 'nose', name: 'Roman' });
    const b = figure(lib);
    b.run('part.add', { part: 'head', style: 'cartoon' });
    b.run('part.add', { saved: 'Roman' });
    b.run('bones.template', { template: 'human' });
    b.run('bones.autoskin');
    b.run('budget', { budget: 'character' });
    const file = (await b.run('export')) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.messages.filter((m: { severity: number }) => m.severity === 0)).toEqual([]);
  });

  it('explains what it cannot do with noses', () => {
    const lib = new MemoryLibrary();
    const a = figure(lib);
    expect(() => a.run('part.save', { part: 'nose', name: 'Flat' })).toThrow(/no nose here/);
    expect(() => a.run('part.add', { part: 'nose' })).toThrow(/from your library/);
    a.run('part.add', { part: 'head', style: 'realistic' });
    expect(() => a.run('part.save', { part: 'nose', side: 'left', name: 'x' })).toThrow(/no side/);
    a.run('part.save', { part: 'nose', name: 'Roman' });
    expect(() => a.run('part.add', { saved: 'Roman', side: 'left' })).toThrow(/no side/);
    expect(() => a.run('part.add', { saved: 'Roman', part: 'head' })).toThrow(/is a nose, not a head/);
    expect(a.run('part.library')).toMatchObject({ parts: [{ name: 'Roman', part: 'nose' }] });
    const text = partFileText(lib.get('Roman')!);
    expect(parsePartFile(text).kind).toBe('nose');
    const broken = JSON.parse(text);
    broken.data = broken.data.slice(0, 100);
    lib.put(parsePartFile(JSON.stringify({ ...broken, name: 'Broken' })));
    expect(() => a.run('part.add', { saved: 'Broken' })).toThrow(/damaged/);
  });
});
