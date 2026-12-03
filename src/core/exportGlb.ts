import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import type { Model } from './model';
import { slugify } from './project';

export interface GlbFile {
  fileName: string;
  data: ArrayBuffer;
  /** Triangles in the exported file. */
  triangles: number;
  /** Triangles in the sculpt before simplifying. */
  sculptTriangles: number;
}

/** Edges sharper than this stay sharp in the game; softer ones are smoothed. */
const CREASE_ANGLE = THREE.MathUtils.degToRad(50);

/**
 * Write the model as a binary glTF (.glb) that Godot 4 imports as it is:
 * simplified to the game budget, metres, origin at the base, front facing +Z,
 * mesh named after the project.
 */
export async function exportGlb(model: Model, projectName: string, budgetTriangles: number): Promise<GlbFile> {
  if (!model.mesh) throw new Error('There is no model to export yet. Start from a shape first.');
  const name = slugify(projectName);
  const mesh = model.mesh;

  const geometry = await simplify(mesh.positions, mesh.index, budgetTriangles);
  const triangles = geometry.index!.count / 3;

  const material = new THREE.MeshStandardMaterial({
    name: `${name}_material`,
    color: new THREE.Color(model.color),
    roughness: 0.85,
    metalness: 0,
  });
  const object = new THREE.Mesh(geometry, material);
  object.name = name;
  const scene = new THREE.Scene();
  scene.name = name;
  scene.add(object);

  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, onlyVisible: true });
  geometry.dispose();
  material.dispose();
  if (!(result instanceof ArrayBuffer)) throw new Error('The exporter did not produce a .glb file.');
  return { fileName: `${name}.glb`, data: result, triangles, sculptTriangles: mesh.triangleCount };
}

/** Reduce to at most `budget` triangles, keeping the shape, then give it game-style normals. */
async function simplify(positions: Float32Array, index: Uint32Array, budget: number): Promise<THREE.BufferGeometry> {
  let outIndex = index;
  if (index.length / 3 > budget) {
    await MeshoptSimplifier.ready;
    // No error limit: the budget always wins. 'Prune' drops tiny floating bits.
    [outIndex] = MeshoptSimplifier.simplify(index, positions, 3, budget * 3, 1, ['Prune']);
  }
  // Keep only the vertices the simplified triangles use.
  const remap = new Map<number, number>();
  const pos: number[] = [];
  const idx = new Uint32Array(outIndex.length);
  for (let i = 0; i < outIndex.length; i++) {
    const v = outIndex[i];
    let n = remap.get(v);
    if (n === undefined) {
      n = remap.size;
      remap.set(v, n);
      pos.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
    }
    idx[i] = n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  // Split normals along sharp edges (crate corners), smooth elsewhere (a rock).
  const creased = toCreasedNormals(g, CREASE_ANGLE);
  g.dispose();
  const merged = mergeVertices(creased);
  creased.dispose();
  return merged;
}
