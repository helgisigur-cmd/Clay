import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { cavity, hexToLinear, presetId } from '../src/core/mesh/paint';
import { parseProject, serializeProject } from '../src/core/project';
import { runScript } from '../src/core/script';

function readGlbJson(data: ArrayBuffer) {
  const view = new DataView(data);
  const jsonLength = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
}

const luma = (c: Float32Array, v: number) => 0.2126 * c[v * 3] + 0.7152 * c[v * 3 + 1] + 0.0722 * c[v * 3 + 2];

function crate() {
  const clay = new Clay();
  clay.run('rename', { name: 'earth crate' });
  clay.run('new', { shape: 'crate' });
  return clay;
}

const STROKE = [[-0.3, 0.3, 0.25], [-0.1, 0.32, 0.25], [0.1, 0.28, 0.25], [0.3, 0.3, 0.25]];

describe('paint', () => {
  it('new shapes start painted: the crate in wood, the rest in clay', () => {
    const clay = crate();
    expect(clay.model.mesh!.matIds.every((m) => m === presetId('wood'))).toBe(true);
    expect((clay.run('describe') as { materials: unknown }).materials).toEqual([{ material: 'wood', share: 1 }]);
    clay.run('new', { shape: 'sphere' });
    expect(clay.model.mesh!.matIds.every((m) => m === presetId('clay'))).toBe(true);
  });

  it('a brush stroke paints colour along the path and nowhere else', () => {
    const clay = crate();
    const mesh = clay.model.mesh!;
    const before = mesh.colors.slice();
    clay.run('paint.brush', { path: STROKE, color: '#ff0000', radius: 0.04, hardness: 1 });
    const red = hexToLinear('#ff0000');
    const near = mesh.nearestVertex([0, 0.3, 0.25]);
    expect(mesh.colors[near * 3]).toBeCloseTo(red[0]);
    expect(mesh.colors[near * 3 + 1]).toBeCloseTo(0);
    // A plain colour keeps the material and its shine.
    expect(mesh.matIds[near]).toBe(presetId('wood'));
    const far = mesh.nearestVertex([0, 0.05, -0.25]);
    expect(mesh.colors.slice(far * 3, far * 3 + 3)).toEqual(before.slice(far * 3, far * 3 + 3));
  });

  it('a preset sets colour, shine and material; going over a spot twice in one stroke does not build up', () => {
    const clay = crate();
    const mesh = clay.model.mesh!;
    clay.run('paint.brush', { path: [...STROKE, ...STROKE.slice().reverse()], preset: 'wet_wood', radius: 0.05, strength: 0.6 });
    const v = mesh.nearestVertex([0, 0.3, 0.25]);
    expect(mesh.matIds[v]).toBe(presetId('wet_wood'));
    // 60% of the way from wood (0.7) to wet wood (0.32).
    expect(mesh.surface[v * 2]).toBeCloseTo(0.7 + (0.32 - 0.7) * 0.6, 2);
  });

  it('replays exactly from the saved file, and undo puts every colour back', () => {
    const clay = crate();
    const original = clay.model.mesh!.colors.slice();
    clay.run('paint.brush', { path: STROKE, preset: 'rusty_iron', radius: 0.05 });
    clay.run('paint.soften', { path: STROKE, radius: 0.05 });
    clay.run('paint.fill', { at: [0, 0.5, 0], color: '#336699' });
    clay.run('paint.wear', { effect: 'dirt_in_cracks', amount: 0.7 });
    const painted = clay.model.mesh!.colors.slice();
    const surface = clay.model.mesh!.surface.slice();

    const copy = new Clay(parseProject(serializeProject(clay.project)));
    expect(copy.model.mesh!.colors).toEqual(painted);
    expect(copy.model.mesh!.surface).toEqual(surface);

    clay.run('undo', { count: 4 });
    expect(clay.model.mesh!.colors).toEqual(original);
    clay.run('redo', { count: 4 });
    expect(clay.model.mesh!.colors).toEqual(painted);
  });

  it('a live paint stroke records a step that replays exactly', () => {
    const clay = crate();
    clay.beginPaintStroke('brush', 0.05, 0.8, 0.3, 'earth');
    for (const p of STROKE) clay.strokePoint([p[0], p[1], p[2], 0.7]);
    clay.endStroke();
    expect(clay.project.steps.at(-1)!.cmd).toBe('paint.brush');
    const copy = new Clay(parseProject(serializeProject(clay.project)));
    expect(copy.model.mesh!.colors).toEqual(clay.model.mesh!.colors);

    clay.beginPaintStroke('brush', 0.05, 0.8, 0.3, '#00ff00');
    clay.strokePoint([0, 0.3, 0.25]);
    const before = clay.project.steps.length;
    clay.cancelStroke();
    expect(clay.project.steps.length).toBe(before);
    expect(clay.model.mesh!.colors).toEqual(copy.model.mesh!.colors);
  });

  it('fill colours one part and stops at its sharp edges', () => {
    const clay = crate();
    const mesh = clay.model.mesh!;
    const before = mesh.colors.slice();
    clay.run('paint.fill', { at: [0, 0.5, 0], color: '#ff00ff' });
    let changed = 0;
    for (let v = 0; v < mesh.vertexCount; v++) {
      if (mesh.colors[v * 3 + 1] !== before[v * 3 + 1]) {
        changed++;
        // Only the top (and the very edge round it) changes.
        expect(mesh.positions[v * 3 + 1]).toBeGreaterThan(0.45);
      }
    }
    expect(changed).toBeGreaterThan(30);
  });

  it('smart wear reads the shape: dirt in hollows, grime low down', () => {
    const clay = crate();
    const mesh = clay.model.mesh!;
    const k = cavity(mesh);
    const before = mesh.colors.slice();
    clay.run('paint.wear', { effect: 'dirt_in_cracks', amount: 1 });
    let hollow = 0, hollowN = 0, flat = 0, flatN = 0;
    for (let v = 0; v < mesh.vertexCount; v++) {
      const drop = luma(before, v) - luma(mesh.colors, v);
      if (k[v] > 0.15) { hollow += drop; hollowN++; } else if (Math.abs(k[v]) < 0.005) { flat += drop; flatN++; }
    }
    expect(hollowN).toBeGreaterThan(0);
    expect(hollow / hollowN).toBeGreaterThan(5 * (flat / Math.max(1, flatN)) + 0.01);

    clay.run('undo');
    clay.run('paint.wear', { effect: 'grime_from_below', amount: 1 });
    let low = 0, lowN = 0, high = 0, highN = 0;
    for (let v = 0; v < mesh.vertexCount; v++) {
      const drop = luma(before, v) - luma(mesh.colors, v);
      const y = mesh.positions[v * 3 + 1];
      if (y < 0.05) { low += drop; lowN++; } else if (y > 0.4) { high += drop; highN++; }
    }
    expect(low / lowN).toBeGreaterThan(3 * (high / highN) + 0.01);
  });

  it('keeps paint when the detail goes up', () => {
    const clay = crate();
    clay.run('paint.all', { color: 'stone' });
    clay.run('detail', { level: 'medium' });
    const mesh = clay.model.mesh!;
    expect(mesh.matIds.every((m) => m === presetId('stone'))).toBe(true);
    expect(mesh.surface[mesh.vertexCount * 2 - 2]).toBeCloseTo(0.92);
  });

  it('paint.preset paints "all"; an unknown region says how to make one', () => {
    const clay = crate();
    expect(() => clay.run('paint.preset', { region: 'lid', preset: 'wet_wood' })).toThrow(/no region called "lid".*region\.part/);
    clay.run('paint.preset', { region: 'all', preset: 'wet_wood' });
    expect(clay.model.mesh!.matIds.every((m) => m === presetId('wet_wood'))).toBe(true);
    expect(() => clay.run('paint.brush', { path: STROKE, color: 'tartan' })).toThrow(/colour like/);
  });

  it('recipes are editable per project, and old strokes keep the recipe they were painted with', () => {
    const clay = crate();
    clay.run('paint.all', { preset: 'earth' });
    const first = clay.model.mesh!.colors.slice();
    clay.run('paint.recipe', { preset: 'earth', color: '#ff0000', color2: '#ff0000', roughness: 0.2 });
    expect(clay.recipe('earth')).toMatchObject({ color: '#ff0000', roughness: 0.2, pattern: 'blotch' });
    clay.run('paint.all', { preset: 'earth' });
    expect(clay.model.mesh!.surface[0]).toBeCloseTo(0.2);

    const text = serializeProject(clay.project);
    const copy = new Clay(parseProject(text));
    expect(copy.recipe('earth').color).toBe('#ff0000');
    copy.run('paint.recipe', { preset: 'earth', reset: true });
    copy.run('undo');
    expect(copy.model.mesh!.colors).toEqual(first);
  });

  it('the eyedropper reads colour and material', () => {
    const clay = crate();
    clay.run('paint.all', { color: '#336699' });
    expect(clay.run('paint.pick', { at: [0, 0.5, 0] })).toMatchObject({ color: '#336699', material: 'wood' });
  });

  it('exports vertex colours and one material per preset, each with its shine', async () => {
    const clay = crate();
    clay.run('paint.all', { preset: 'wet_wood' });
    clay.run('paint.fill', { at: [0, 0.5, 0], preset: 'rusty_iron' });
    const file = (await clay.run('export')) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 3))).toBe(0);
    const gltf = readGlbJson(file.data);
    const prims = gltf.meshes[0].primitives;
    expect(prims.length).toBe(2);
    for (const p of prims) expect(p.attributes.COLOR_0).toBeDefined();
    const byName = Object.fromEntries(gltf.materials.map((m: { name: string; pbrMetallicRoughness: Record<string, number> }) => [m.name, m.pbrMetallicRoughness]));
    expect(byName.earth_crate_wet_wood.roughnessFactor).toBeCloseTo(0.32, 1);
    expect(byName.earth_crate_rusty_iron.metallicFactor).toBeCloseTo(0.35, 1);
    expect(file.triangles).toBeLessThanOrEqual(3000);
  });
});

describe('phase 2 done-when: the earth crate looks old and damp', () => {
  it('wet wood, dirt in the cracks and grime from below, by script, then exported with its colours', async () => {
    const clay = crate();
    const result = await runScript(clay, `
      # An old crate from a damp hold
      paint.preset("all", "wet_wood")
      paint.wear("dirt_in_cracks", 0.7)
      paint.wear("grime_from_below", 0.6)
      paint.wear("worn_edges", 0.3)
    `);
    expect(result.error).toBeUndefined();
    const mesh = clay.model.mesh!;
    const wet = hexToLinear('#4d3220');
    // Darker than fresh wet wood on average, darkest low down.
    let low = 0, lowN = 0, all = 0;
    for (let v = 0; v < mesh.vertexCount; v++) {
      const l = luma(mesh.colors, v);
      all += l;
      if (mesh.positions[v * 3 + 1] < 0.05) { low += l; lowN++; }
    }
    const wetLuma = 0.2126 * wet[0] + 0.7152 * wet[1] + 0.0722 * wet[2];
    expect(all / mesh.vertexCount).toBeLessThan(wetLuma);
    expect(low / lowN).toBeLessThan((all / mesh.vertexCount) * 0.8);

    const file = (await clay.run('export')) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.numErrors).toBe(0);
    const gltf = readGlbJson(file.data);
    expect(gltf.meshes[0].primitives[0].attributes.COLOR_0).toBeDefined();
    expect(gltf.materials[0].pbrMetallicRoughness.roughnessFactor).toBeLessThan(0.5);
  });
});
