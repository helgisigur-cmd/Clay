import type * as THREE from 'three';
import { buildBaseMesh } from './mesh/baseMeshes';
import { Stroke, isTool, type PathPoint, type StrokeOptions } from './mesh/brushes';
import { SculptMesh, type Delta } from './mesh/SculptMesh';
import { SHAPES, isShapeName } from './shapes';
import type { ShapeName, Step, Vec3 } from './types';

export type Detail = 'low' | 'medium' | 'high';
export const DETAILS: Detail[] = ['low', 'medium', 'high'];

/** The model as the mesh engine holds it right now. */
export interface Model {
  shape: ShapeName | null;
  size: Vec3 | null;
  color: string;
  detail: Detail;
  mesh: SculptMesh | null;
  geometry: THREE.BufferGeometry | null;
  triangles: number;
}

/** How to take a step back: a list of moved vertices, or the whole previous model. */
export type UndoRecord =
  | { kind: 'delta'; delta: Delta; bytes: number }
  | { kind: 'model'; model: ModelState; bytes: number };

interface ModelState {
  shape: ShapeName | null;
  size: Vec3 | null;
  color: string;
  detail: Detail;
  mesh: SculptMesh | null;
}

const EMPTY: ModelState = { shape: null, size: null, color: '#b8a48c', detail: 'low', mesh: null };

export class StepError extends Error {}

/**
 * Applies steps to the model. Each step gives back an undo record. Replaying
 * the same steps from empty always builds exactly the same mesh.
 */
export class Engine {
  private state: ModelState = { ...EMPTY };

  get model(): Model {
    const s = this.state;
    return { ...s, geometry: s.mesh?.geometry ?? null, triangles: s.mesh?.triangleCount ?? 0 };
  }

  get mesh(): SculptMesh | null {
    return this.state.mesh;
  }

  /** Apply a step. Throws StepError (and changes nothing) if the step is not valid here. */
  apply(step: Step): UndoRecord {
    switch (step.cmd) {
      case 'new': {
        const shape = step.args.shape;
        if (!isShapeName(shape)) throw new StepError(`Unknown shape "${String(shape)}".`);
        const size = (step.args.size as Vec3 | undefined) ?? SHAPES[shape].defaultSize;
        const before = this.state;
        const mesh = new SculptMesh(buildBaseMesh(shape, size));
        this.state = { shape, size, color: SHAPES[shape].color, detail: 'low', mesh };
        return { kind: 'model', model: before, bytes: before.mesh?.byteSize ?? 0 };
      }
      case 'detail': {
        const mesh = this.requireMesh('detail');
        const level = step.args.level as Detail;
        const target = DETAILS.indexOf(level);
        const current = DETAILS.indexOf(this.state.detail);
        if (target < 0) throw new StepError(`Detail must be ${DETAILS.join(', ')}.`);
        if (target <= current) {
          throw new StepError(`The model is already at ${this.state.detail} detail. Use undo to go back to a lower level.`);
        }
        const before = this.state;
        let raw = mesh.subdivide();
        for (let i = current + 1; i < target; i++) raw = new SculptMesh(raw).subdivide();
        this.state = { ...before, detail: level, mesh: new SculptMesh(raw) };
        return { kind: 'model', model: before, bytes: before.mesh?.byteSize ?? 0 };
      }
      case 'sculpt': {
        const stroke = this.beginStroke(strokeOptions(step.args));
        const path = step.args.path as PathPoint[];
        for (const point of path) stroke.addPoint(point);
        const delta = stroke.end();
        return { kind: 'delta', delta, bytes: delta.indices.byteLength + delta.old.byteLength };
      }
      default:
        throw new StepError(`This project uses a step Clay does not know yet: "${step.cmd}".`);
    }
  }

  /** Start a live stroke (from a finger). The caller ends it and records the step. */
  beginStroke(options: StrokeOptions): Stroke {
    return new Stroke(this.requireMesh('sculpt'), options);
  }

  revert(record: UndoRecord): void {
    if (record.kind === 'delta') {
      const mesh = this.requireMesh('undo');
      mesh.revert(record.delta);
    } else {
      if (this.state.mesh && this.state.mesh !== record.model.mesh) this.state.mesh.dispose();
      this.state = record.model;
      this.state.mesh?.markAllDirty();
    }
  }

  /** Throw everything away and replay the steps from empty; returns each step's undo record. */
  rebuild(steps: readonly Step[]): UndoRecord[] {
    this.state.mesh?.dispose();
    this.state = { ...EMPTY };
    return steps.map((step) => this.apply(step));
  }

  private requireMesh(what: string): SculptMesh {
    if (!this.state.mesh) throw new StepError(`${what}: there is no model yet. Start from a shape first.`);
    return this.state.mesh;
  }
}

/** Check and normalise sculpt arguments (shared by the command and replay). */
export function strokeOptions(args: Record<string, unknown>): StrokeOptions {
  if (!isTool(args.tool)) throw new StepError('sculpt: "tool" must be add, carve, smooth, grab, flatten or pinch.');
  return {
    tool: args.tool,
    radius: args.radius as number,
    strength: args.strength as number,
    symmetry: args.symmetry === true,
    snap: args.snap === true,
  };
}
