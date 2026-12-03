import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { inflateSync } from 'node:zlib';
import type { GlbFile } from '../src/core/exportGlb';
import { spotWeights } from '../src/core/area';
import { Clay } from '../src/core/clay';
import type { SculptMesh } from '../src/core/mesh/SculptMesh';
import { parseProject, serializeProject } from '../src/core/project';

const dist = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) =>
  Math.hypot(a[i * 3] - b[j * 3], a[i * 3 + 1] - b[j * 3 + 1], a[i * 3 + 2] - b[j * 3 + 2]);

/** The lowest point on each side of a figure: one on each foot. */
function feet(mesh: SculptMesh): [number, number] {
  const p = mesh.positions;
  let left = -1, right = -1;
  for (let v = 0; v < mesh.vertexCount; v++) {
    if (Math.abs(p[v * 3]) < 0.05) continue;
    if (p[v * 3] > 0 && (left < 0 || p[v * 3 + 1] < p[left * 3 + 1])) left = v;
    if (p[v * 3] < 0 && (right < 0 || p[v * 3 + 1] < p[right * 3 + 1])) right = v;
  }
  return [left, right];
}

/** Every edge is shared by exactly two triangles (no cracks, no holes). */
function closed(mesh: SculptMesh): boolean {
  const count = new Map<string, number>();
  const idx = mesh.index;
  for (let t = 0; t < idx.length; t += 3) {
    for (const [a, b] of [[idx[t], idx[t + 1]], [idx[t + 1], idx[t + 2]], [idx[t + 2], idx[t]]]) {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  return [...count.values()].every((n) => n === 2);
}

describe('close-up areas', () => {
  it('measure along the surface: the other foot stays out even when it is near through the air', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    const mesh = clay.model.mesh!;
    const [l, r] = feet(mesh);
    const p = mesh.positions;
    const gap = dist(p, l, p, r);
    const w = spotWeights(mesh, [p[l * 3], p[l * 3 + 1], p[l * 3 + 2]], gap * 1.5, false);
    expect(w[l]).toBe(1);
    expect(w[r]).toBe(0);
    // With mirror on, the same spot on the other side is in too.
    const both = spotWeights(mesh, [p[l * 3], p[l * 3 + 1], p[l * 3 + 2]], gap * 0.5, true);
    expect(both[r]).toBeGreaterThan(0.9);
  });

  it('a stroke with an area moves nothing outside it, and replays the same', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const start = clay.model.mesh!.positions.slice();
    const area = { at: [0, 0.25, 0.25], radius: 0.06 };
    // Sculpting moves points, so distances along the surface change a little between strokes: allow a margin.
    const w = clay.areaWeights({ at: [0, 0.25, 0.25], radius: 0.06 * 1.3 });
    for (const tool of ['add', 'crease', 'ridge', 'puff', 'smooth', 'pinch']) {
      clay.run('sculpt', { tool, path: [[-0.1, 0.25, 0.22], [0.1, 0.25, 0.22]], radius: 0.08, strength: 1, area, symmetry: false });
    }
    const mesh = clay.model.mesh!, p = mesh.positions;
    let movedInside = 0, movedOutside = 0;
    for (let v = 0; v < mesh.vertexCount; v++) {
      const d = dist(p, v, start, v);
      if (w[v] === 0 && d > 0) movedOutside++;
      if (w[v] > 0.5 && d > 1e-4) movedInside++;
    }
    expect(movedOutside).toBe(0);
    expect(movedInside).toBeGreaterThan(20);
    const again = new Clay(parseProject(serializeProject(clay.project)));
    expect(Array.from(again.model.mesh!.positions)).toEqual(Array.from(p));
  });

  it('crease cuts in, ridge stands out, puff swells, strands make three grooves', () => {
    const run = (tool: string, radius = 0.04, path: number[][] = [[-0.06, 0.25, 0.25], [0.06, 0.25, 0.25]]) => {
      const clay = new Clay();
      clay.run('new', { shape: 'sphere' });
      if (tool === 'strands') clay.run('detail', { level: 'medium' });
      const mesh = clay.model.mesh!;
      const start = mesh.positions.slice();
      clay.run('sculpt', { tool, path, radius, strength: 1, symmetry: false });
      return { mesh, start };
    };
    // Depth change along +Z (the normal at the front of the sphere).
    const depth = (r: { mesh: SculptMesh; start: Float32Array }, y: number) => {
      const v = r.mesh.nearestVertex([0, y, Math.sqrt(0.25 ** 2 - (y - 0.25) ** 2)]);
      return r.mesh.positions[v * 3 + 2] - r.start[v * 3 + 2];
    };
    expect(depth(run('crease'), 0.25)).toBeLessThan(-0.004);
    expect(depth(run('ridge'), 0.25)).toBeGreaterThan(0.004);
    expect(depth(run('puff'), 0.25)).toBeGreaterThan(0.002);
    // Strands run along x: grooves at the middle and either side, shallower in between.
    const strands = run('strands', 0.07, [[-0.08, 0.25, 0.25], [0.08, 0.25, 0.25]]);
    const gap = 0.07 * 0.32;
    for (const y of [0.25 - gap, 0.25, 0.25 + gap]) expect(depth(strands, y)).toBeLessThan(-0.001);
    expect(depth(strands, 0.25 + gap * 0.5)).toBeGreaterThan(depth(strands, 0.25 + gap));
  });

  it('more detail here splits only the area, keeps the surface closed and the paint, and undoes', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    clay.run('paint.all', { color: '#336699' });
    const before = clay.model.triangles;
    const result = clay.run('detail.local', { area: { at: [0, 0.25, 0.25], radius: 0.08 } }) as { triangles: number; added: number };
    const mesh = clay.model.mesh!;
    expect(result.added).toBeGreaterThan(100);
    expect(result.triangles).toBeLessThan(before * 1.5);
    expect(closed(mesh)).toBe(true);
    // New points are halfway between old ones, so the colour is unchanged.
    const c = mesh.colors;
    expect(Math.abs(c[(mesh.vertexCount - 1) * 3] - c[0])).toBeLessThan(1e-6);
    // Twice more in the same spot gets finer there still.
    const first = clay.areaInfo({ at: [0, 0.25, 0.25], radius: 0.04 }).edge;
    clay.run('detail.local', { area: { at: [0, 0.25, 0.25], radius: 0.04 } });
    expect(closed(clay.model.mesh!)).toBe(true);
    expect(clay.areaInfo({ at: [0, 0.25, 0.25], radius: 0.04 }).edge).toBeLessThan(first * 0.7);
    const again = new Clay(parseProject(serializeProject(clay.project)));
    expect(again.model.triangles).toBe(clay.model.triangles);
    expect(Array.from(again.model.mesh!.positions)).toEqual(Array.from(clay.model.mesh!.positions));
    clay.undo(2);
    expect(clay.model.triangles).toBe(before);
  });

  it('keeps bones, skin and named parts through more detail, and works on a body part by name', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    clay.run('bones.template', { template: 'human' });
    clay.run('bones.autoskin');
    const rig = clay.model.rig!;
    const head = clay.regionMask('head');
    expect(head.some((m) => m)).toBe(true);
    clay.run('detail.local', { area: { region: 'head' } });
    const mesh = clay.model.mesh!;
    expect(clay.model.rig!.weights!.length).toBe(mesh.vertexCount * rig.names.length);
    expect(closed(mesh)).toBe(true);
    const start = mesh.positions.slice();
    const w = clay.areaWeights({ region: 'head' });
    clay.run('sculpt', { tool: 'crease', path: [[-0.05, 1.6, 0.1], [0.05, 1.6, 0.1]], radius: 0.2, strength: 1, area: 'head' });
    let outside = 0;
    for (let v = 0; v < mesh.vertexCount; v++) if (w[v] === 0 && dist(mesh.positions, v, start, v) > 0) outside++;
    expect(outside).toBe(0);
  });

  it('refuses an area that would be too heavy', () => {
    const clay = new Clay(undefined, { maxTriangles: 20_000 });
    clay.run('new', { shape: 'sphere' });
    expect(() => clay.run('detail.local', { area: { at: [0, 0.25, 0.25], radius: 2 } })).toThrow(/smaller area/);
  });
});

/** Decode our own PNGs (filter 1 rows) back to RGBA. */
function decodePng(png: Uint8Array): { w: number; rgba: Uint8Array } {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const w = dv.getUint32(16), h = dv.getUint32(20);
  let o = 8;
  const idat: Uint8Array[] = [];
  while (o < png.length) {
    const len = dv.getUint32(o);
    if (String.fromCharCode(...png.subarray(o + 4, o + 8)) === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1));
    for (let i = 0; i < w * 4; i++) rgba[y * w * 4 + i] = (row[i] + (i >= 4 ? rgba[y * w * 4 + i - 4] : 0)) & 0xff;
  }
  return { w, rgba };
}

describe('keeping fine detail in the game file', () => {
  it('bake adds a normal map that gives back the sculpt\'s creases on the lighter model', async () => {
    const clay = new Clay();
    clay.run('new', { shape: 'sphere' });
    const area = { at: [0, 0.25, 0.25], radius: 0.1 };
    clay.run('detail.local', { area });
    clay.run('detail.local', { area });
    for (const y of [0.2, 0.23, 0.26, 0.29]) {
      clay.run('sculpt', { tool: 'crease', path: [[-0.08, y, 0.24], [0.08, y, 0.24]], radius: 0.012, strength: 1, area });
    }
    const file = (await clay.run('export', { bake: 512 })) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.messages.filter((m: { severity: number }) => m.severity === 0)).toEqual([]);
    expect(file.notes.join(' ')).toMatch(/normal map/);

    const data = file.data, dv = new DataView(data);
    const jsonLength = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
    const binAt = 20 + jsonLength + 8;
    const accessor = (i: number) => {
      const a = json.accessors[i], v = json.bufferViews[a.bufferView];
      const at = binAt + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
      const n = a.count * ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type];
      if (a.componentType === 5126) return new Float32Array(data.slice(at, at + n * 4));
      if (a.componentType === 5125) return new Uint32Array(data.slice(at, at + n * 4));
      return new Uint16Array(data.slice(at, at + n * 2));
    };
    const prim = json.meshes[0].primitives[0];
    const P = accessor(prim.attributes.POSITION), Nn = accessor(prim.attributes.NORMAL);
    const Tg = accessor(prim.attributes.TANGENT), UV = accessor(prim.attributes.TEXCOORD_0), I = accessor(prim.indices);
    expect(json.materials[0].normalTexture.index).toBe(1);
    const img = json.images[json.textures[1].source], view = json.bufferViews[img.bufferView];
    const { w, rgba } = decodePng(new Uint8Array(data, binAt + view.byteOffset, view.byteLength));

    // At each game triangle's middle: rebuild the direction as a game would (T*x + B*y + N*z) and compare with the sculpt.
    const sculpt = clay.model.mesh!;
    const col = [0, 0, 0], high = [0, 0, 0];
    let baked = 0, plain = 0, count = 0;
    for (let t = 0; t < I.length; t += 3) {
      const c = [I[t], I[t + 1], I[t + 2]];
      const mid = (arr: ArrayLike<number>, k: number, size: number) => (arr[c[0] * size + k] + arr[c[1] * size + k] + arr[c[2] * size + k]) / 3;
      const p = new THREE.Vector3(mid(P, 0, 3), mid(P, 1, 3), mid(P, 2, 3));
      if (p.z < 0.15 || Math.abs(p.x) > 0.06 || p.y < 0.19 || p.y > 0.3) continue;
      const n = new THREE.Vector3(mid(Nn, 0, 3), mid(Nn, 1, 3), mid(Nn, 2, 3)).normalize();
      const tg = new THREE.Vector3(mid(Tg, 0, 4), mid(Tg, 1, 4), mid(Tg, 2, 4)).normalize();
      // Bitangent per corner (cross(N, T) * w), blended like the tangent.
      const b = new THREE.Vector3();
      for (const k of c) {
        const nk = new THREE.Vector3(Nn[k * 3], Nn[k * 3 + 1], Nn[k * 3 + 2]);
        const tk = new THREE.Vector3(Tg[k * 4], Tg[k * 4 + 1], Tg[k * 4 + 2]);
        b.add(nk.cross(tk).multiplyScalar(Tg[k * 4 + 3]));
      }
      b.normalize();
      const px = Math.floor(mid(UV, 0, 2) * w), py = Math.floor(mid(UV, 1, 2) * w);
      const o = (py * w + px) * 4;
      const x = rgba[o] / 127.5 - 1, y = rgba[o + 1] / 127.5 - 1, z = rgba[o + 2] / 127.5 - 1;
      const game = tg.clone().multiplyScalar(x).addScaledVector(b, y).addScaledVector(n, z).normalize();
      sculpt.sampleColor(p, col, high);
      const truth = new THREE.Vector3(...high);
      baked += game.angleTo(truth);
      plain += n.angleTo(truth);
      count++;
    }
    expect(count).toBeGreaterThan(5);
    // Without the map the lighter model's own direction is far off in the creases; with it, close.
    expect(plain / count).toBeGreaterThan(0.1);
    expect(baked / count).toBeLessThan((plain / count) * 0.2);
  });
});
