import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { parseProject, serializeProject } from '../src/core/project';
import { faceGuide, headFrame } from '../src/core/proportions';

function readGlbJson(data: ArrayBuffer) {
  const view = new DataView(data);
  const jsonLength = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
}

function figure(): Clay {
  const clay = new Clay();
  clay.run('new', { shape: 'figure' });
  return clay;
}

/** The point nearest to `at` and how it moves in the expression. */
function moveNear(clay: Clay, name: string, at: number[]): number[] {
  const mesh = clay.model.mesh!;
  const p = mesh.positions;
  let best = 0, bestD = Infinity;
  for (let v = 0; v < mesh.vertexCount; v++) {
    const d = (p[v * 3] - at[0]) ** 2 + (p[v * 3 + 1] - at[1]) ** 2 + (p[v * 3 + 2] - at[2]) ** 2;
    if (d < bestD) { bestD = d; best = v; }
  }
  const e = clay.model.expressions.find((x) => x.name === name)!;
  return [e.delta[best * 3], e.delta[best * 3 + 1], e.delta[best * 3 + 2]];
}

function mouthCorner(clay: Clay, side: 1 | -1): number[] {
  const mesh = clay.model.mesh!;
  const f = headFrame(mesh, clay.model.rig);
  const g = faceGuide(mesh, f, 'realistic');
  const y = f.chin + g.levels.mouth * (f.crown - f.chin);
  return [f.x + side * g.eyeWidth, y, f.front - 0.01];
}

describe('expressions', () => {
  it('starts a smile with the mouth corners up, mirrored', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'Smile', start: 'smile' });
    const left = moveNear(clay, 'Smile', mouthCorner(clay, 1));
    const right = moveNear(clay, 'Smile', mouthCorner(clay, -1));
    expect(left[1]).toBeGreaterThan(0.003);
    expect(right[1]).toBeGreaterThan(0.003);
    expect(Math.sign(left[0])).toBe(-Math.sign(right[0]));
    // Feet and hands stay where they are.
    const e = clay.model.expressions[0];
    const p = clay.model.mesh!.positions;
    for (let v = 0; v < clay.model.mesh!.vertexCount; v++) {
      if (p[v * 3 + 1] < 1.2) expect(Math.abs(e.delta[v * 3]) + Math.abs(e.delta[v * 3 + 1]) + Math.abs(e.delta[v * 3 + 2])).toBe(0);
    }
  });

  it('opens the jaw down and back', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'Mouth open', start: 'jaw_open' });
    const f = headFrame(clay.model.mesh!);
    const chin = moveNear(clay, 'Mouth open', [f.x, f.chin + 0.01, f.front - 0.02]);
    expect(chin[1]).toBeLessThan(-0.005);
    const brow = moveNear(clay, 'Mouth open', [f.x, f.chin + 0.6 * (f.crown - f.chin), f.front]);
    expect(Math.hypot(...brow)).toBeLessThan(1e-4);
  });

  it('sculpts an expression and keeps the neutral face exactly', () => {
    const clay = figure();
    const neutral = clay.model.mesh!.positions.slice();
    clay.run('expression.new', { name: 'Puff', start: 'blank' });
    clay.run('expression.edit', { name: 'puff' });
    expect(clay.model.editing).toBe('Puff');
    clay.run('sculpt', { tool: 'add', path: [[0.05, 1.6, 0.1], [0.06, 1.6, 0.1]], radius: 0.04, strength: 1 });
    const sculpted = clay.model.mesh!.positions.slice();
    clay.run('expression.done');
    expect(clay.model.editing).toBeNull();
    expect(Array.from(clay.model.mesh!.positions)).toEqual(Array.from(neutral));
    const d = clay.model.expressions[0].delta;
    let moved = 0;
    for (let k = 0; k < d.length; k++) {
      expect(neutral[k] + d[k]).toBeCloseTo(sculpted[k], 6);
      if (d[k] !== 0) moved++;
    }
    expect(moved).toBeGreaterThan(10);
    // Editing again starts from what was sculpted.
    clay.run('expression.edit', { name: 'Puff' });
    const again = clay.model.mesh!.positions;
    for (let k = 0; k < again.length; k++) if (d[k] !== 0) expect(again[k]).toBeCloseTo(sculpted[k], 6);
    clay.run('expression.done');
  });

  it('blocks bones, detail and export while sculpting an expression', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'Smile', start: 'smile' });
    clay.run('expression.edit', { name: 'Smile' });
    expect(() => clay.run('detail', { level: 'medium' })).toThrow(/Done/);
    expect(() => clay.run('bones.template', { template: 'human' })).toThrow(/Done/);
    expect(() => clay.run('export')).toThrow(/Done/);
    expect(clay.model.editing).toBe('Smile');
    clay.run('expression.done');
    expect(() => clay.run('expression.done')).toThrow();
  });

  it('checks names', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'Smile', start: 'smile' });
    expect(() => clay.run('expression.new', { name: 'smile' })).toThrow(/already/);
    expect(() => clay.run('expression.new', { name: '!!' })).toThrow();
    expect(() => clay.run('expression.edit', { name: 'Frown' })).toThrow(/no expression/);
    clay.run('expression.rename', { name: 'Smile', to: 'Happy' });
    expect(clay.model.expressions.map((e) => e.name)).toEqual(['Happy']);
    clay.run('expression.delete', { name: 'happy' });
    expect(clay.model.expressions).toEqual([]);
  });

  it('carries expressions to more detail, through undo and through a saved file', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'Smile', start: 'smile' });
    const before = moveNear(clay, 'Smile', mouthCorner(clay, 1));
    clay.run('detail', { level: 'medium' });
    expect(clay.model.expressions[0].delta.length).toBe(clay.model.mesh!.vertexCount * 3);
    const after = moveNear(clay, 'Smile', mouthCorner(clay, 1));
    expect(after[1]).toBeGreaterThan(before[1] * 0.5);
    clay.run('undo');
    expect(clay.model.expressions[0].delta.length).toBe(clay.model.mesh!.vertexCount * 3);
    clay.run('redo');
    const copy = new Clay();
    copy.replaceProject(parseProject(serializeProject(clay.project)));
    expect(Array.from(copy.model.expressions[0].delta)).toEqual(Array.from(clay.model.expressions[0].delta));
    expect(copy.model.expressions.map((e) => e.name)).toEqual(['Smile']);
  });

  it('previews a mix without changing the model', () => {
    const clay = figure();
    clay.run('expression.new', { name: 'Smile', start: 'smile' });
    expect(clay.posedPositions()).toBeNull();
    clay.run('expression.preview', { mix: { smile: 1 } });
    const shown = clay.posedPositions()!;
    const p = clay.model.mesh!.positions;
    const d = clay.model.expressions[0].delta;
    for (let k = 0; k < p.length; k += 97) expect(shown[k]).toBeCloseTo(p[k] + d[k], 6);
    clay.run('expression.preview', { mix: {} });
    expect(clay.posedPositions()).toBeNull();
  });
});

describe('expressions in the game file', () => {
  for (const bake of [undefined, 256]) {
    it(`exports them as named morph targets${bake ? ' (with a baked texture)' : ''}`, async () => {
      const clay = figure();
      clay.run('bones.template', { template: 'human' });
      clay.run('bones.autoskin');
      clay.run('expression.new', { name: 'Smile', start: 'smile' });
      clay.run('expression.new', { name: 'Mouth open', start: 'jaw_open' });
      clay.run('budget', { budget: 'character' });
      const file = (await clay.run('export', bake ? { bake } : {})) as GlbFile;
      const report = await validator.validateBytes(new Uint8Array(file.data));
      const errors = report.issues.messages.filter((m: { severity: number }) => m.severity === 0);
      expect(errors).toEqual([]);
      const gltf = readGlbJson(file.data);
      const mesh = gltf.meshes[0];
      expect(mesh.extras.targetNames).toEqual(['Smile', 'Mouth open']);
      for (const prim of mesh.primitives) {
        expect(prim.targets).toHaveLength(2);
        expect(prim.targets[0].POSITION).toBeDefined();
        expect(prim.targets[0].NORMAL).toBeDefined();
        expect(prim.attributes.sourceVertex ?? prim.attributes._SOURCEVERTEX).toBeUndefined();
      }
      // The jaw really moves in the file: some point goes down by more than half a centimetre.
      const acc = gltf.accessors[mesh.primitives[0].targets[1].POSITION];
      expect(acc.min[1]).toBeLessThan(-0.005);
      expect(file.notes.join(' ')).toMatch(/blend shapes/);
    });
  }
});
