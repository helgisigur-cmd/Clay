import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { presetName } from './mesh/paint';
import type { SculptMesh } from './mesh/SculptMesh';
import type { Model } from './model';
import type { Expression } from './expressions';
import { topFour, type Rig } from './rig';
import { slugify } from './project';
import { bakePaint } from './bake';
import { encodePng } from './png';

export interface GlbFile {
  fileName: string;
  data: ArrayBuffer;
  /** Triangles in the exported file. */
  triangles: number;
  /** Triangles in the sculpt before simplifying. */
  sculptTriangles: number;
  /** Bones in the file (0 without a skeleton). */
  bones: number;
  /** Things worth knowing about the file. */
  notes: string[];
  /** Lighter versions for far away (levels of detail), if asked for. */
  lods?: GlbFile[];
}

export interface ExportOptions {
  /** Bake the paint into a texture this many pixels square (256-4096), instead of colours on the corners. */
  bake?: number;
  /** Also make two lighter versions, at a half and a quarter of the triangles. */
  lods?: boolean;
  /** Added to the file name (for the lighter versions). */
  suffix?: string;
}

/** Edges sharper than this stay sharp in the game; softer ones are smoothed. */
const CREASE_ANGLE = THREE.MathUtils.degToRad(50);
const SOURCE = 'sourceVertex';

/**
 * Turn the expressions into glTF morph targets (Godot: blend shapes) on the
 * game mesh: how far each game point moves, and how its normal turns.
 */
function addMorphTargets(geometry: THREE.BufferGeometry, expressions: readonly Expression[]): number {
  const src = geometry.getAttribute(SOURCE) as THREE.BufferAttribute;
  geometry.deleteAttribute(SOURCE);
  if (!expressions.length) return 0;
  const n = src.count;
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const normalsOf = (p: Float32Array) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setIndex(geometry.index);
    g.computeVertexNormals();
    const out = (g.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    g.dispose();
    return out;
  };
  const neutral = Float32Array.from(pos.array as Float32Array);
  const neutralNormals = normalsOf(neutral);
  const positions: THREE.BufferAttribute[] = [];
  const normals: THREE.BufferAttribute[] = [];
  for (const e of expressions) {
    const d = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = src.getX(i);
      d[i * 3] = e.delta[v * 3];
      d[i * 3 + 1] = e.delta[v * 3 + 1];
      d[i * 3 + 2] = e.delta[v * 3 + 2];
    }
    const moved = neutral.slice();
    for (let k = 0; k < moved.length; k++) moved[k] += d[k];
    const nm = normalsOf(moved);
    for (let k = 0; k < nm.length; k++) nm[k] -= neutralNormals[k];
    const a = new THREE.BufferAttribute(d, 3);
    a.name = e.name;
    positions.push(a);
    const b = new THREE.BufferAttribute(nm, 3);
    b.name = e.name;
    normals.push(b);
  }
  geometry.morphAttributes.position = positions;
  geometry.morphAttributes.normal = normals;
  geometry.morphTargetsRelative = true;
  return expressions.length;
}

/**
 * Write the model as a binary glTF (.glb) that Godot 4 imports as it is:
 * simplified to the game budget, metres, origin at the base, front facing +Z,
 * mesh named after the project. Paint travels as vertex colour (COLOR_0), and
 * each material preset becomes its own material with its roughness and
 * metalness, so wet wood stays shinier than earth in the game.
 */
export async function exportGlb(model: Model, projectName: string, budgetTriangles: number, options: ExportOptions = {}): Promise<GlbFile> {
  if (!model.mesh) throw new Error('There is no model to export yet. Start from a shape first.');
  const name = slugify(projectName);
  const mesh = model.mesh;

  const rig = model.rig;
  const skin = rig?.weights ? rig : null;
  const simple = await simplify(mesh, budgetTriangles, skin);
  const { groups } = simple;
  let geometry = simple.geometry;
  const triangles = geometry.index!.count / 3;
  let png: Uint8Array | null = null;
  let normalPng: Uint8Array | null = null;
  if (options.bake) {
    const baked = bakePaint(geometry, mesh, options.bake);
    geometry.dispose();
    geometry = mergeVertices(baked.geometry);
    baked.geometry.dispose();
    geometry.clearGroups();
    for (const g of simple.geometry.groups) geometry.addGroup(g.start, g.count, g.materialIndex);
    png = await encodePng(baked.pixels, baked.size, baked.size);
    normalPng = await encodePng(baked.normals, baked.size, baked.size);
  }

  if (model.editing) throw new Error(`You are sculpting the expression "${model.editing}". Tap Done first.`);
  const morphs = addMorphTargets(geometry, model.expressions);

  const materials = groups.map((g) => new THREE.MeshStandardMaterial({
    name: `${name}_${presetName(g.material)}`,
    // White base: the vertex colours (or the baked texture) are the colour.
    color: 0xffffff,
    vertexColors: !png,
    roughness: g.roughness,
    metalness: g.metalness,
  }));
  const material = materials.length === 1 ? materials[0] : materials;
  const scene = new THREE.Scene();
  scene.name = name;
  const notes: string[] = [];
  let bones = 0;
  if (skin) {
    // A skinned mesh and its skeleton. Every bone rests unrotated at its joint.
    const boneObjects = skin.names.map((n) => {
      const bone = new THREE.Bone();
      bone.name = n;
      return bone;
    });
    const J = skin.joints;
    boneObjects.forEach((bone, b) => {
      const p = skin.parents[b];
      const base = p >= 0 ? [J[p * 3], J[p * 3 + 1], J[p * 3 + 2]] : [0, 0, 0];
      bone.position.set(J[b * 3] - base[0], J[b * 3 + 1] - base[1], J[b * 3 + 2] - base[2]);
      if (p >= 0) boneObjects[p].add(bone);
    });
    const skinned = new THREE.SkinnedMesh(geometry, material);
    skinned.name = name;
    skinned.updateMorphTargets();
    const armature = new THREE.Group();
    armature.name = 'Armature';
    for (let b = 0; b < boneObjects.length; b++) if (skin.parents[b] < 0) armature.add(boneObjects[b]);
    armature.add(skinned);
    scene.add(armature);
    scene.updateMatrixWorld(true);
    skinned.bind(new THREE.Skeleton(boneObjects));
    bones = boneObjects.length;
    if (skin.stale) notes.push('Joints were moved after auto-skin; run auto-skin again if bends look wrong.');
  } else {
    const object = new THREE.Mesh(geometry, material);
    object.name = name;
    object.updateMorphTargets();
    scene.add(object);
    if (rig) notes.push('The bones are not in the file yet: run auto-skin first.');
  }

  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, onlyVisible: true });
  geometry.dispose();
  for (const m of materials) m.dispose();
  if (!(result instanceof ArrayBuffer)) throw new Error('The exporter did not produce a .glb file.');
  const data = png && normalPng ? addTextures(result, png, normalPng) : result;
  if (png) {
    notes.push(
      `The paint is baked into a ${options.bake}×${options.bake} texture inside the file, ` +
      'with a normal map that keeps the sculpt\'s fine detail (creases, wrinkles, strands).',
    );
  }
  if (morphs) {
    notes.push(
      `${morphs} expression${morphs === 1 ? '' : 's'} (${model.expressions.map((e) => e.name).join(', ')}) ` +
      'travel as blend shapes: in Godot, set them on the mesh (Blend Shapes in the Inspector) or animate them.',
    );
  }
  const file: GlbFile = { fileName: `${name}${options.suffix ?? ''}.glb`, data, triangles, sculptTriangles: mesh.triangleCount, bones, notes };
  if (options.lods) {
    file.lods = [];
    for (const [k, share] of [[1, 2], [2, 4]]) {
      const lighter = await exportGlb(model, projectName, Math.max(100, Math.floor(budgetTriangles / share)), {
        bake: options.bake ? Math.max(256, options.bake / share) : undefined,
        suffix: `_lod${k}`,
      });
      file.lods.push(lighter);
    }
  }
  return file;
}

/**
 * Put the baked PNGs into a .glb: the colour as every material's base colour
 * texture and the normal map as its normal texture. (three's exporter needs
 * a canvas for that, which is not there in tests or workers.)
 */
function addTextures(glb: ArrayBuffer, png: Uint8Array, normalPng: Uint8Array): ArrayBuffer {
  const view = new DataView(glb);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength)));
  const binStart = 20 + jsonLength;
  const binLength = binStart < glb.byteLength ? view.getUint32(binStart, true) : 0;
  const bin = new Uint8Array(glb, binStart + 8, binLength);
  const pad4 = (n: number) => (n + 3) & ~3;
  const normalAt = pad4(binLength + png.length);
  const newBinLength = pad4(normalAt + normalPng.length);
  json.bufferViews = json.bufferViews ?? [];
  json.bufferViews.push({ buffer: 0, byteOffset: binLength, byteLength: png.length });
  json.bufferViews.push({ buffer: 0, byteOffset: normalAt, byteLength: normalPng.length });
  const views = json.bufferViews.length;
  json.images = [{ bufferView: views - 2, mimeType: 'image/png' }, { bufferView: views - 1, mimeType: 'image/png' }];
  // Linear filtering with mipmaps; clamp so patches at the image edge do not wrap around.
  json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
  json.textures = [{ sampler: 0, source: 0 }, { sampler: 0, source: 1 }];
  for (const m of json.materials ?? []) {
    m.pbrMetallicRoughness = { ...(m.pbrMetallicRoughness ?? {}), baseColorTexture: { index: 0, texCoord: 0 } };
    m.normalTexture = { index: 1, texCoord: 0 };
  }
  json.buffers = [{ byteLength: newBinLength }];
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = pad4(jsonBytes.length);
  const total = 12 + 8 + jsonPadded + 8 + newBinLength;
  const out = new Uint8Array(total);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, 0x46546c67, true);
  ov.setUint32(4, 2, true);
  ov.setUint32(8, total, true);
  ov.setUint32(12, jsonPadded, true);
  ov.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonPadded);
  const b = 20 + jsonPadded;
  ov.setUint32(b, newBinLength, true);
  ov.setUint32(b + 4, 0x004e4942, true);
  out.set(bin, b + 8);
  out.set(png, b + 8 + binLength);
  out.set(normalPng, b + 8 + normalAt);
  return out.buffer;
}

interface MaterialGroup {
  material: number;
  roughness: number;
  metalness: number;
}

/** How much colour changes count against the simplifier, next to shape changes. */
const COLOR_WEIGHT = 0.5;

/**
 * Reduce to at most `budget` triangles, keeping the shape and the paint, then
 * give it game-style normals. Triangles are grouped by material.
 */
async function simplify(mesh: SculptMesh, budget: number, rig: Rig | null): Promise<{ geometry: THREE.BufferGeometry; groups: MaterialGroup[] }> {
  const { positions, index, colors, surface, matIds } = mesh;
  const skin = rig ? topFour(rig, mesh.vertexCount) : null;
  let outIndex = index;
  if (index.length / 3 > budget) {
    await MeshoptSimplifier.ready;
    // No error limit: the budget always wins. 'Prune' drops tiny floating bits.
    [outIndex] = MeshoptSimplifier.simplifyWithAttributes(
      index, positions, 3, colors, 3, [COLOR_WEIGHT, COLOR_WEIGHT, COLOR_WEIGHT], null, budget * 3, 1, ['Prune'],
    );
  }

  // Each triangle takes the material most of its corners have.
  const triCount = outIndex.length / 3;
  const triMat = new Uint8Array(triCount);
  for (let t = 0; t < triCount; t++) {
    const a = matIds[outIndex[t * 3]], b = matIds[outIndex[t * 3 + 1]], c = matIds[outIndex[t * 3 + 2]];
    triMat[t] = a === b || a === c ? a : b === c ? b : a;
  }
  const order = Array.from({ length: triCount }, (_, t) => t).sort((x, y) => triMat[x] - triMat[y] || x - y);

  // Keep only the vertices the simplified triangles use, in material order.
  const remap = new Map<number, number>();
  const pos: number[] = [];
  const col: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const idx = new Uint32Array(outIndex.length);
  const groups: (MaterialGroup & { start: number; count: number })[] = [];
  let o = 0;
  for (const t of order) {
    const mat = triMat[t];
    let g = groups[groups.length - 1];
    if (!g || g.material !== mat) {
      g = { material: mat, roughness: 0, metalness: 0, start: o, count: 0 };
      groups.push(g);
    }
    for (let k = 0; k < 3; k++) {
      const v = outIndex[t * 3 + k];
      let n = remap.get(v);
      if (n === undefined) {
        n = remap.size;
        remap.set(v, n);
        pos.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
        col.push(colors[v * 3], colors[v * 3 + 1], colors[v * 3 + 2]);
        if (skin) {
          for (let k = 0; k < 4; k++) {
            joints.push(skin.joints[v * 4 + k]);
            weights.push(skin.weights[v * 4 + k]);
          }
        }
      }
      idx[o++] = n;
      g.roughness += surface[v * 2];
      g.metalness += surface[v * 2 + 1];
      g.count++;
    }
  }
  for (const g of groups) {
    g.roughness = Math.round((g.roughness / g.count) * 100) / 100;
    g.metalness = Math.round((g.metalness / g.count) * 100) / 100;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // Which sculpt point each game point came from (for the expressions); removed before writing the file.
  geometry.setAttribute(SOURCE, new THREE.Float32BufferAttribute(Float32Array.from(remap.keys()), 1));
  if (skin) {
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  }
  geometry.setIndex(new THREE.BufferAttribute(idx, 1));
  // Split normals along sharp edges (crate corners), smooth elsewhere (a rock).
  const creased = toCreasedNormals(geometry, CREASE_ANGLE);
  geometry.dispose();
  const merged = mergeVertices(creased);
  creased.dispose();
  // Both steps keep the triangle order, so the material groups still line up.
  merged.clearGroups();
  if (groups.length > 1) groups.forEach((g, i) => merged.addGroup(g.start, g.count, i));
  return { geometry: merged, groups: groups.map(({ material, roughness, metalness }) => ({ material, roughness, metalness })) };
}
