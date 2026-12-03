import { describe, expect, it } from 'vitest';
import { Clay, type Description } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { presetId } from '../src/core/mesh/paint';
import { parseProject, serializeProject } from '../src/core/project';
import { runScript } from '../src/core/script';
import { suggestShape } from '../src/core/suggest';

const describeOf = (clay: Clay) => clay.run('describe') as Description;

function crateWithLid() {
  const clay = new Clay();
  clay.run('new', { shape: 'crate' });
  clay.run('region.box', { name: 'lid', min: [-1, 0.44, -1], max: [1, 1, 1] });
  return clay;
}

describe('named regions', () => {
  it('a box region names the lid; paint.preset("lid", ...) paints only the lid', () => {
    const clay = crateWithLid();
    clay.run('paint.preset', { region: 'lid', preset: 'rusty_iron' });
    const { mesh } = clay.model;
    const p = mesh!.positions;
    for (let v = 0; v < mesh!.vertexCount; v++) {
      expect(mesh!.matIds[v]).toBe(p[v * 3 + 1] >= 0.44 ? presetId('rusty_iron') : presetId('wood'));
    }
    const lid = describeOf(clay).parts.find((x) => x.name === 'lid')!;
    expect(lid.materials).toEqual(['rusty_iron']);
    expect(lid.min[1]).toBeGreaterThanOrEqual(0.44);
    expect(describeOf(clay).text).toMatch(/Parts: lid \(rusty_iron\)/);
  });

  it('region.part picks one part like Fill; names ignore case and spaces', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'crate' });
    const r = clay.run('region.part', { name: 'Front Board', at: [0, 0.25, 0.25] }) as { share: number };
    expect(r.share).toBeGreaterThan(0.02);
    expect(r.share).toBeLessThan(0.4);
    clay.run('paint.region', { region: 'front board', color: '#ff0000' });
    expect(() => clay.run('paint.region', { region: 'back', color: '#ff0000' })).toThrow(/no region called "back"/);
  });

  it('sculpt.region flattens or roughens only inside the region, and undo puts it back', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    clay.run('region.box', { name: 'top', min: [-1, 0.4, -1], max: [1, 1, 1] });
    const before = clay.model.mesh!.positions.slice();
    clay.run('sculpt.region', { region: 'top', tool: 'flatten', strength: 1 });
    const p = clay.model.mesh!.positions;
    let movedBelow = 0, topSpread = 0;
    for (let v = 0; v < clay.model.mesh!.vertexCount; v++) {
      const moved = Math.hypot(p[v * 3] - before[v * 3], p[v * 3 + 1] - before[v * 3 + 1], p[v * 3 + 2] - before[v * 3 + 2]);
      if (before[v * 3 + 1] < 0.39 && moved > 0) movedBelow++;
      if (before[v * 3 + 1] > 0.47) topSpread = Math.max(topSpread, Math.abs(p[v * 3 + 1] - 0.45));
    }
    expect(movedBelow).toBe(0);
    expect(topSpread).toBeLessThan(0.03);
    clay.run('undo');
    expect(Array.from(clay.model.mesh!.positions)).toEqual(Array.from(before));
  });

  it('body parts of a skinned figure are regions without naming them', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    clay.run('bones.suggest');
    clay.run('paint.preset', { region: 'head', preset: 'dead_skin' });
    const m = clay.model.mesh!;
    expect(m.matIds[m.nearestVertex([0, 1.7, 0])]).toBe(presetId('dead_skin'));
    expect(m.matIds[m.nearestVertex([0, 1.1, 0.12])]).toBe(presetId('clay'));
    const list = clay.run('region.list') as { body_parts: string[] };
    expect(list.body_parts).toEqual(expect.arrayContaining(['head', 'left hand', 'feet', 'torso']));
  });

  it('regions survive Detail and an exact replay of the saved project', () => {
    const clay = crateWithLid();
    clay.run('detail', { level: 'medium' });
    clay.run('paint.preset', { region: 'lid', preset: 'earth' });
    const again = new Clay(parseProject(serializeProject(clay.project)));
    expect(Array.from(again.model.mesh!.matIds)).toEqual(Array.from(clay.model.mesh!.matIds));
    expect(again.model.regions.get('lid')!.length).toBe(again.model.mesh!.vertexCount);
    clay.run('undo', { count: 2 });
    expect(clay.model.regions.get('lid')!.length).toBe(clay.model.mesh!.vertexCount);
  });
});

describe('suggestions', () => {
  it('make() builds a recognisable crate from one line, with a lid, wet wood, dirt and a hinge', async () => {
    const clay = new Clay();
    const r = clay.run('make', { text: 'an old waterlogged crate of earth' }) as { script: string };
    expect(r.script).toMatch(/new\(shape="crate"/);
    expect(r.script).toMatch(/paint\.swap\(from="wood", to="wet_wood"\)/);
    const d = describeOf(clay);
    expect(d.shape).toBe('crate');
    expect(d.parts.map((p) => p.name)).toEqual(expect.arrayContaining(['lid', 'bottom']));
    expect(d.materials[0].material).toBe('wet_wood');
    expect(d.bones?.template).toBe('prop');
    expect(clay.project.name).toBe('old waterlogged crate of earth');
    // The script it returns runs the same in the Script panel.
    const replay = new Clay();
    const run = await runScript(replay, r.script);
    expect(run.error).toBeUndefined();
    expect(Array.from(replay.model.mesh!.colors)).toEqual(Array.from(clay.model.mesh!.colors));
  });

  it('make() builds a dressed, rigged sailor and a vampire you can finish by hand', () => {
    for (const [text, skin] of [['a sailor', 'pale_skin'], ['the vampire', 'dead_skin']] as const) {
      const clay = new Clay();
      clay.run('make', { text });
      const m = clay.model.mesh!;
      expect(clay.model.rig?.weights).toBeTruthy();
      expect(m.matIds[m.nearestVertex([0, 1.7, 0.05])]).toBe(presetId(skin));
      expect(m.matIds[m.nearestVertex([0, 1.15, 0.12])]).toBe(presetId('cloth'));
      // Finish by hand: a stroke still works and undo leaves the made model.
      clay.run('sculpt', { tool: 'add', path: [[0, 1.6, 0.12], [0, 1.58, 0.12]], radius: 0.03 });
      clay.run('undo');
      expect(describeOf(clay).shape).toBe('figure');
    }
  });

  it('knows rocks, barrels, animals, sizes; picks the first thing named; explains what it does not know', () => {
    expect(suggestShape('a small rock').calls[0].args).toMatchObject({ shape: 'sphere' });
    expect((suggestShape('a small rock').calls[0].args.size as number[])[0]).toBeLessThan(0.5);
    expect(suggestShape('a rusty barrel').calls.some((c) => c.name === 'paint.region' && c.args.preset === 'rusty_iron')).toBe(true);
    expect(suggestShape('a sailor sitting on a crate').label).toMatch(/sailor/);
    expect(suggestShape('a wolf').calls[0].args).toMatchObject({ shape: 'animal' });
    expect(suggestShape('many men').label).toMatch(/figure/);
    expect(() => suggestShape('a spaceship')).toThrow(/does not know/);
    const clay = new Clay();
    clay.run('make', { text: 'a rough rock' });
    expect(describeOf(clay).materials[0].material).toBe('stone');
    clay.run('make', { text: 'a dog' });
    expect(describeOf(clay).bones?.template).toBe('animal');
  });

  it('paint.mood: waterlogged and rotten swaps wood for wet wood and adds wear; dry_run only returns the script', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'crate' });
    const dry = clay.run('paint.mood', { text: 'waterlogged and rotten', dry_run: true }) as { script: string };
    expect(clay.project.steps).toHaveLength(1);
    expect(dry.script).toMatch(/paint\.swap/);
    expect(dry.script).toMatch(/dirt_in_cracks/);
    expect(dry.script).toMatch(/roughen/);
    clay.run('paint.mood', { text: 'waterlogged and rotten' });
    expect(describeOf(clay).materials[0].material).toBe('wet_wood');
    expect(() => clay.run('paint.mood', { text: 'happy' })).toThrow(/no mood words/);
  });

  it('export(budget=...) overrides the project budget; screenshot explains it needs a screen', async () => {
    const clay = new Clay();
    clay.run('make', { text: 'a sailor' });
    const file = (await clay.run('export', { budget: 'character' })) as GlbFile;
    expect(file.triangles).toBeGreaterThan(3000);
    expect(file.triangles).toBeLessThanOrEqual(10000);
    expect(clay.project.settings.budget).toBe('prop');
    expect(() => clay.run('screenshot', { view: 'front' })).toThrow(/no screen/);
    clay.view = { screenshot: async (view, size) => `data:image/png;base64,${view}${size}` };
    expect(await clay.run('screenshot', { view: 'front', size: 256 })).toMatchObject({ view: 'front', width: 256, image: 'data:image/png;base64,front256' });
  });
});
