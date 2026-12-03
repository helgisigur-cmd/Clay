import type * as THREE from 'three';
import { SHAPES, isShapeName, triangleCount } from './shapes';
import type { ShapeName, Step, Vec3 } from './types';

/** The model as the mesh engine rebuilt it from the project's steps. */
export interface Model {
  shape: ShapeName | null;
  size: Vec3 | null;
  color: string;
  geometry: THREE.BufferGeometry | null;
  triangles: number;
}

export const EMPTY_MODEL: Model = { shape: null, size: null, color: '#b8a48c', geometry: null, triangles: 0 };

/**
 * Replay the steps to get the current model. Phase 0 only knows `new`;
 * sculpt, paint and bone steps join this replay in later phases.
 */
export function buildModel(steps: readonly Step[]): Model {
  let model: Model = EMPTY_MODEL;
  for (const step of steps) {
    switch (step.cmd) {
      case 'new': {
        const shape = step.args.shape;
        if (!isShapeName(shape)) throw new Error(`Unknown shape "${String(shape)}" in project.`);
        const def = SHAPES[shape];
        const size = (step.args.size as Vec3 | undefined) ?? def.defaultSize;
        model.geometry?.dispose();
        const geometry = def.build(size);
        model = { shape, size, color: def.color, geometry, triangles: triangleCount(geometry) };
        break;
      }
      default:
        throw new Error(`This project uses a step Clay does not know yet: "${step.cmd}".`);
    }
  }
  return model;
}
