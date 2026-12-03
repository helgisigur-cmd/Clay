import type { PresetName } from './mesh/paint';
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
  /** The material a new shape starts painted with. */
  material: PresetName;
}

export const SHAPES: Record<ShapeName, ShapeDef> = {
  crate: { label: 'Crate', defaultSize: [0.8, 0.5, 0.5], material: 'wood' },
  cube: { label: 'Cube', defaultSize: [0.5, 0.5, 0.5], material: 'clay' },
  sphere: { label: 'Sphere', defaultSize: [0.5, 0.5, 0.5], material: 'clay' },
  cylinder: { label: 'Cylinder', defaultSize: [0.4, 0.8, 0.4], material: 'clay' },
  plank: { label: 'Plank', defaultSize: [1.2, 0.04, 0.2], material: 'wood' },
  figure: { label: 'Figure', defaultSize: [1.7, 1.75, 0.3], material: 'clay' },
  animal: { label: 'Animal', defaultSize: [0.3, 0.6, 0.9], material: 'clay' },
};

export const SHAPE_NAMES = Object.keys(SHAPES) as ShapeName[];

export function isShapeName(value: unknown): value is ShapeName {
  return typeof value === 'string' && value in SHAPES;
}
