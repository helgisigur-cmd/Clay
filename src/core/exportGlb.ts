import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { presetName } from './mesh/paint';
import type { SculptMesh } from './mesh/SculptMesh';
import type { Model } from './model';
import { topFour, type Rig } from './rig';
import { slugify } from './project';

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
}

/** Edges sharper than this stay sharp in the game; softer ones are smoothed. */
const CREASE_ANGLE = THREE.MathUtils.degToRad(50);

/**
 * Write the model as a binary glTF (.glb) that Godot 4 imports as it is:
 * simplified to the game budget, metres, origin at the base, front facing +Z,
 * mesh named after the project. Paint travels as vertex colour (COLOR_0), and
 * each material preset becomes its own material with its roughness and
 * metalness, so wet wood stays shinier than earth in the game.
 */
export async function exportGlb(model: Model, projectName: string, budgetTriangles: number): Promise<GlbFile> {
  if (!model.mesh) throw new Error('There is no model to export yet. Start from a shape first.');
  const name = slugify(projectName);
  const mesh = model.mesh;

  const rig = model.rig;
  const skin = rig?.weights ? rig : null;
  const { geometry, groups } = await simplify(mesh, budgetTriangles, skin);
  const triangles = geometry.index!.count / 3;

  const materials = groups.map((g) => new THREE.MeshStandardMaterial({
    name: `${name}_${presetName(g.material)}`,
    // White base: the vertex colours are the colour.
    color: 0xffffff,
    vertexColors: true,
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
    scene.add(object);
    if (rig) notes.push('The bones are not in the file yet: run auto-skin first.');
  }

  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, onlyVisible: true });
  geometry.dispose();
  for (const m of materials) m.dispose();
  if (!(result instanceof ArrayBuffer)) throw new Error('The exporter did not produce a .glb file.');
  return { fileName: `${name}.glb`, data: result, triangles, sculptTriangles: mesh.triangleCount, bones, notes };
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
