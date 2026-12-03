import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { callArgs, guideForClaude, parseScript, runScript } from '../src/core/script';

describe('script parser', () => {
  it('reads calls with plain and named values, comments and multi-line lists', () => {
    const calls = parseScript(`
      # make a crate
      new("crate", size=[0.8, 0.5, 0.5])
      sculpt('carve',
             path=[[0.1, 0.2, 0.25],
                   [0.12, 0.22, 0.25]],   // a crack
             radius=0.01, strength=.6, symmetry=False)
      describe(); undo(2)
    `);
    expect(calls.map((c) => c.name)).toEqual(['new', 'sculpt', 'describe', 'undo']);
    expect(calls[1].line).toBe(4);
    expect(callArgs(calls[0])).toEqual({ shape: 'crate', size: [0.8, 0.5, 0.5] });
    expect(callArgs(calls[1])).toEqual({
      tool: 'carve', path: [[0.1, 0.2, 0.25], [0.12, 0.22, 0.25]], radius: 0.01, strength: 0.6, symmetry: false,
    });
    expect(callArgs(calls[3])).toEqual({ count: 2 });
  });

  it('accepts curly quotes pasted from a chat and a single object of options', () => {
    const [a, b] = parseScript('rename(“earth crate”)\nsculpt({"tool": "smooth", "path": [[0, 0.1, 0.2]]})');
    expect(callArgs(a)).toEqual({ name: 'earth crate' });
    expect(callArgs(b)).toEqual({ tool: 'smooth', path: [[0, 0.1, 0.2]] });
  });

  it('points at the line with the problem', () => {
    expect(() => parseScript('new("crate")\nsculpt(carve, path=[])')).toThrow(/Line 2: "carve" is not a value/);
    expect(() => parseScript('new("crate"')).toThrow(/Expected "\)"/);
    expect(() => callArgs(parseScript('explode()')[0])).toThrow(/no command called "explode"/);
    expect(() => callArgs(parseScript('undo(1, 2)')[0])).toThrow(/at most 1 plain value/);
    expect(() => parseScript('new("a") new("b")')).toThrow(/own line/);
  });
});

describe('running scripts', () => {
  it('runs step by step, reports results, and stops at the first error', async () => {
    const clay = new Clay();
    const seen: string[] = [];
    const result = await runScript(clay, 'new("cube")\ndescribe()\nsculpt("melt", path=[[0,0,0]])\nnew("sphere")', {
      onStep: (p) => seen.push(p.error ? `x ${p.call.name}` : `ok ${p.call.name}`),
    });
    expect(seen).toEqual(['ok new', 'ok describe', 'x sculpt']);
    expect(result.error).toMatch(/Line 3: sculpt: "tool" must be one of/);
    expect(result.stepsAdded).toBe(1);
    expect(clay.model.shape).toBe('cube');
  });

  it('does not run anything if the script has a mistake in it', async () => {
    const clay = new Clay();
    await expect(runScript(clay, 'new("cube")\nnew("sphere"')).rejects.toThrow(/Line 2/);
    expect(clay.project.steps.length).toBe(0);
  });

  it('can be stopped', async () => {
    const clay = new Clay();
    const stop = new AbortController();
    const result = await runScript(clay, 'new("cube")\nnew("sphere")\nnew("plank")', {
      delayMs: 1,
      onStep: () => stop.abort(),
      signal: stop.signal,
    });
    expect(result).toMatchObject({ ran: 1, stopped: true });
  });

  it('gives Claude a guide with the conventions, commands and current model', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const guide = guideForClaude(clay);
    expect(guide).toContain('Y is up');
    expect(guide).toContain('sculpt("carve"');
    expect(guide).toContain('probe(');
    expect(guide).toContain('started from a sphere');
  });
});

describe('phase 1 done-when: sculpt a rock by hand, then a script adds cracks', () => {
  it('works end to end and exports a valid, game-light rock', async () => {
    const clay = new Clay();
    clay.run('rename', { name: 'rock' });
    clay.run('new', { shape: 'sphere', size: [0.5, 0.35, 0.45] });

    // "By hand": live strokes the way the interface feeds them.
    const stroke = (tool: 'add' | 'carve' | 'flatten' | 'grab', pts: number[][], r: number, s: number) => {
      clay.beginStroke(tool, r, s);
      for (const p of pts) clay.strokePoint(p as [number, number, number]);
      clay.endStroke();
    };
    const ring = (y: number, rx: number, rz: number, from: number, to: number) =>
      Array.from({ length: 24 }, (_, i) => {
        const a = from + ((to - from) * i) / 23;
        return [Math.sin(a) * rx, y, Math.cos(a) * rz];
      });
    stroke('flatten', ring(0.02, 0.2, 0.18, 0, Math.PI * 2), 0.12, 1); // a flat base to sit on
    stroke('add', ring(0.22, 0.2, 0.18, -1, 1.5), 0.08, 0.9); // a lumpy shoulder
    stroke('grab', [[0.12, 0.3, 0.1], [0.15, 0.34, 0.12]], 0.1, 1); // pull a peak
    stroke('flatten', ring(0.25, 0.15, 0.13, 2, 3.5), 0.07, 1); // a chipped face
    clay.run('detail', { level: 'medium' });

    // "Claude's script": probe the front, then carve two cracks across it.
    const hit = (x: number, y: number) => (clay.run('probe', { from: [x, y, 1], dir: [0, 0, -1] }) as { point: number[] }).point;
    const crackA = [hit(-0.12, 0.25), hit(-0.06, 0.2), hit(-0.01, 0.22), hit(0.05, 0.16), hit(0.1, 0.18)];
    const crackB = [hit(-0.02, 0.21), hit(-0.04, 0.12), hit(-0.01, 0.06)];
    const fmt = (pts: number[][]) => JSON.stringify(pts);
    const script = [
      'checkpoint("before cracks")',
      `sculpt("carve", path=${fmt(crackA)}, radius=0.008, strength=0.9)`,
      `sculpt("pinch", path=${fmt(crackA)}, radius=0.012, strength=0.6)`,
      `sculpt("carve", path=${fmt(crackB)}, radius=0.006, strength=0.8)`,
      'describe()',
    ].join('\n');

    const depthBefore = hit(-0.06, 0.2)[2];
    const result = await runScript(clay, script);
    expect(result.error).toBeUndefined();
    expect(result.stepsAdded).toBe(3);
    // The crack is a real groove in the surface.
    expect(hit(-0.06, 0.2)[2]).toBeLessThan(depthBefore - 0.0005);

    // And the whole thing replays from the saved file, cracks included.
    const { text } = clay.run('save') as { text: string };
    const again = new Clay();
    again.run('open', { text });
    expect(again.model.mesh!.positions).toEqual(clay.model.mesh!.positions);

    // Exports simplified to the prop budget and valid for Godot.
    const file = (await clay.run('export')) as GlbFile;
    expect(file.sculptTriangles).toBeGreaterThan(50_000);
    expect(file.triangles).toBeLessThanOrEqual(3000);
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.numErrors).toBe(0);
  });
});
