import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { inflateSync } from 'node:zlib';
import { Clay, type Description } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { parseProject, serializeProject } from '../src/core/project';

const describeOf = (clay: Clay) => clay.run('describe') as Description;

function readGlb(data: ArrayBuffer) {
  const view = new DataView(data);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
  const binStart = 20 + jsonLength;
  return { json, bin: new Uint8Array(data, binStart + 8, view.getUint32(binStart, true)) };
}

/** Decode our own PNGs (filter 1 rows) back to RGBA, to check the colours. */
function decodePng(png: Uint8Array): { w: number; h: number; rgba: Uint8Array } {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const w = dv.getUint32(16), h = dv.getUint32(20);
  let o = 8;
  const idat: Uint8Array[] = [];
  while (o < png.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    if (type === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1));
    for (let i = 0; i < w * 4; i++) rgba[y * w * 4 + i] = (row[i] + (i >= 4 ? rgba[y * w * 4 + i - 4] : 0)) & 0xff;
  }
  return { w, h, rgba };
}

describe('reset brush', () => {
  it('pulls a sculpted area back towards the starting shape, and survives Detail and replay', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const start = clay.model.mesh!.positions.slice();
    clay.run('sculpt', { tool: 'add', path: [[0, 0.5, 0.45], [0, 0.52, 0.45]], radius: 0.15, strength: 1 });
    const v = clay.model.mesh!.nearestVertex([0, 0.5, 0.5]);
    const away = (p: Float32Array) => Math.hypot(p[v * 3] - start[v * 3], p[v * 3 + 1] - start[v * 3 + 1], p[v * 3 + 2] - start[v * 3 + 2]);
    const bumped = away(clay.model.mesh!.positions);
    expect(bumped).toBeGreaterThan(0.005);
    for (let i = 0; i < 6; i++) clay.run('sculpt', { tool: 'reset', path: [[0, 0.5, 0.5], [0, 0.51, 0.5]], radius: 0.2, strength: 1 });
    expect(away(clay.model.mesh!.positions)).toBeLessThan(bumped * 0.4);
    clay.run('detail', { level: 'medium' });
    const again = new Clay(parseProject(serializeProject(clay.project)));
    expect(Array.from(again.model.mesh!.base)).toEqual(Array.from(clay.model.mesh!.base));
  });
});

describe('game-ready meter', () => {
  it('a new shape is green; a floating one is red and one tap stands it on the ground', () => {
    const clay = new Clay();
    expect(describeOf(clay).game_ready).toBe('empty');
    clay.run('new', { shape: 'crate' });
    expect(describeOf(clay).game_ready).toBe('green');
    clay.run('move', { by: [0.3, 0.2, 0] });
    const d = describeOf(clay);
    expect(d.game_ready).toBe('red');
    expect(d.issues[0].text).toMatch(/floats 20 cm/);
    expect(d.issues.some((i) => /off to one side/.test(i.text))).toBe(true);
    const fix = d.issues[0].fix!;
    clay.run(fix.command, fix.args);
    expect(describeOf(clay).game_ready).toBe('yellow');
    clay.run('ground', { centre: true });
    expect(describeOf(clay).game_ready).toBe('green');
    expect(describeOf(clay).bounds_m!.min[1]).toBeCloseTo(0, 3);
    expect(clay.run('ground')).toMatchObject({ note: /already/ });
  });

  it('a figure: unskinned bones and the prop budget are yellow, each with its fix; bones move with the model', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    clay.run('bones.template', { template: 'human' });
    let d = describeOf(clay);
    expect(d.game_ready).toBe('yellow');
    for (const i of d.issues) if (i.fix) clay.run(i.fix.command, i.fix.args);
    d = describeOf(clay);
    expect(d.game_ready).toBe('green');
    expect(d.budget).toBe('character');
    const head = (clay.run('bones.list') as { bones: { name: string; joint: number[] }[] }).bones.find((b) => b.name === 'Head')!.joint;
    clay.run('move', { by: [0, 0.5, 0] });
    const moved = (clay.run('bones.list') as { bones: { name: string; joint: number[] }[] }).bones.find((b) => b.name === 'Head')!.joint;
    expect(moved[1]).toBeCloseTo(head[1] + 0.5, 3);
    clay.run('undo');
    expect(describeOf(clay).game_ready).toBe('green');
  });
});

describe('export extras', () => {
  it('bake=512 puts the paint in a texture: valid glTF, UVs, no vertex colours, the right colours', async () => {
    const clay = new Clay();
    clay.run('new', { shape: 'crate' });
    clay.run('detail', { level: 'medium' });
    clay.run('region.box', { name: 'lid', min: [-1, 0.44, -1], max: [1, 1, 1] });
    clay.run('paint.region', { region: 'lid', color: '#ff0000' });
    clay.run('paint.region', { region: 'all', color: '#ff0000' });
    clay.run('undo');
    const file = (await clay.run('export', { bake: 512 })) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    const errors = report.issues.messages.filter((m: { severity: number }) => m.severity === 0);
    expect(errors).toEqual([]);
    const { json, bin } = readGlb(file.data);
    const prim = json.meshes[0].primitives[0];
    expect(prim.attributes.TEXCOORD_0).toBeDefined();
    expect(prim.attributes.COLOR_0).toBeUndefined();
    expect(json.materials.every((m: { pbrMetallicRoughness: { baseColorTexture?: unknown } }) => m.pbrMetallicRoughness.baseColorTexture)).toBe(true);
    const view = json.bufferViews[json.images[0].bufferView];
    const { w, h, rgba } = decodePng(bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
    expect([w, h]).toEqual([512, 512]);
    // Red lid and brown wood both end up in the picture, and nothing is left black.
    let red = 0, wood = 0, black = 0;
    for (let i = 0; i < w * h; i++) {
      const [r, g, b] = rgba.subarray(i * 4, i * 4 + 3);
      if (r > 200 && g < 60 && b < 60) red++;
      else if (r > g && g > b && r < 220) wood++;
      if (r + g + b < 10) black++;
    }
    expect(red).toBeGreaterThan(w * h * 0.05);
    expect(wood).toBeGreaterThan(w * h * 0.2);
    expect(black).toBeLessThan(w * h * 0.01);
    expect(file.notes.join(' ')).toMatch(/baked/);
  });

  it('lods=true adds two lighter files at about a half and a quarter of the triangles', async () => {
    const clay = new Clay();
    clay.run('make', { text: 'a sailor' });
    const file = (await clay.run('export', { budget: 'character', lods: true })) as GlbFile;
    expect(file.lods!.map((f) => f.fileName)).toEqual(['sailor_lod1.glb', 'sailor_lod2.glb']);
    expect(file.lods![0].triangles).toBeLessThanOrEqual(5000);
    expect(file.lods![1].triangles).toBeLessThanOrEqual(2500);
    expect(file.lods![1].triangles).toBeGreaterThan(1000);
    expect(file.lods![1].bones).toBe(file.bones);
    expect(() => clay.run('export', { bake: 300 })).toThrow(/256, 512/);
  });
});
