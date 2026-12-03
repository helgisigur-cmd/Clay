import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { SHAPE_NAMES } from '../src/core/shapes';

function readGlbJson(data: ArrayBuffer) {
  const view = new DataView(data);
  expect(view.getUint32(0, true)).toBe(0x46546c67); // "glTF"
  expect(view.getUint32(4, true)).toBe(2);
  const jsonLength = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
}

describe('export to .glb', () => {
  it('writes a valid glTF 2.0 binary for every starting shape', async () => {
    for (const shape of SHAPE_NAMES) {
      const clay = new Clay();
      clay.run('rename', { name: `test ${shape}` });
      clay.run('new', { shape });
      const file = (await clay.run('export')) as GlbFile;
      const report = await validator.validateBytes(new Uint8Array(file.data));
      const errors = report.issues.messages.filter((m: { severity: number }) => m.severity === 0);
      expect(errors, `${shape}: ${JSON.stringify(errors)}`).toEqual([]);
      expect(report.issues.numErrors).toBe(0);
    }
  });

  it('names the file and mesh after the project, in metres, base on the ground', async () => {
    const clay = new Clay();
    clay.run('rename', { name: 'Earth Crate' });
    clay.run('new', { shape: 'crate', size: [0.8, 0.5, 0.5] });
    const file = (await clay.run('export')) as GlbFile;
    expect(file.fileName).toBe('earth_crate.glb');

    const gltf = readGlbJson(file.data);
    expect(gltf.meshes).toHaveLength(1);
    expect(gltf.nodes[0].name).toBe('earth_crate');
    expect(gltf.materials[0].name).toBe('earth_crate_material');
    const pos = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION];
    expect(pos.min[1]).toBeCloseTo(0);
    expect(pos.max[1]).toBeCloseTo(0.5);
    expect(pos.max[0] - pos.min[0]).toBeCloseTo(0.8);
    // No stray transform on the node: what you see is what Godot gets.
    expect(gltf.nodes[0].translation).toBeUndefined();
    expect(gltf.nodes[0].scale).toBeUndefined();
  });
});
