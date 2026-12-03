import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { Model } from './model';
import { slugify } from './project';

export interface GlbFile {
  fileName: string;
  data: ArrayBuffer;
  triangles: number;
}

/**
 * Write the model as a binary glTF (.glb) that Godot 4 imports as it is:
 * metres, origin at the base, front facing +Z, mesh named after the project.
 */
export async function exportGlb(model: Model, projectName: string): Promise<GlbFile> {
  if (!model.geometry) throw new Error('There is no model to export yet. Start from a shape first.');
  const name = slugify(projectName);

  const geometry = model.geometry.clone();
  // Keep only what Godot needs; drop anything internal to the editor.
  for (const key of Object.keys(geometry.attributes)) {
    if (!['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight'].includes(key)) {
      geometry.deleteAttribute(key);
    }
  }
  const material = new THREE.MeshStandardMaterial({
    name: `${name}_material`,
    color: new THREE.Color(model.color),
    roughness: 0.85,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  const scene = new THREE.Scene();
  scene.name = name;
  scene.add(mesh);

  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, onlyVisible: true });
  geometry.dispose();
  material.dispose();
  if (!(result instanceof ArrayBuffer)) throw new Error('The exporter did not produce a .glb file.');
  return { fileName: `${name}.glb`, data: result, triangles: model.triangles };
}
