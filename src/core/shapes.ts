import type { ShapeName, Vec3 } from './types';

/**
 * Starting shapes. Their meshes are built in mesh/baseMeshes.ts: in metres
 * (1 unit = 1 metre), centred on X and Z, base on y = 0, front facing +Z,
 * which is how Godot's glTF importer expects a model to stand.
 */
export interface ShapeDef {
  label: string;
  /** Default width (X), height (Y), depth (Z) in metres. */
  defaultSize: Vec3;
  /** Base colour until the Paint workspace arrives. */
  color: string;
}

export const SHAPES: Record<ShapeName, ShapeDef> = {
  crate: { label: 'Crate', defaultSize: [0.8, 0.5, 0.5], color: '#9a6b3f' },
  cube: { label: 'Cube', defaultSize: [0.5, 0.5, 0.5], color: '#b8a48c' },
  sphere: { label: 'Sphere', defaultSize: [0.5, 0.5, 0.5], color: '#b8a48c' },
  cylinder: { label: 'Cylinder', defaultSize: [0.4, 0.8, 0.4], color: '#b8a48c' },
  plank: { label: 'Plank', defaultSize: [1.2, 0.04, 0.2], color: '#a87a4c' },
};

export const SHAPE_NAMES = Object.keys(SHAPES) as ShapeName[];

export function isShapeName(value: unknown): value is ShapeName {
  return typeof value === 'string' && value in SHAPES;
}
