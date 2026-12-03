export type Vec3 = [number, number, number];

export type ShapeName = 'sphere' | 'cube' | 'cylinder' | 'plank' | 'crate' | 'figure' | 'animal';

/** Game budgets for export, in triangles. */
export type Budget = 'prop' | 'character' | 'hero';

export const BUDGET_TRIANGLES: Record<Budget, number> = {
  prop: 3000,
  character: 10000,
  hero: 25000,
};

/** One recorded change to the model. The project is the list of these. */
export interface Step {
  cmd: string;
  args: Record<string, unknown>;
}

export interface Checkpoint {
  label: string;
  /** Number of steps in the project when the checkpoint was made. */
  step: number;
  time: string;
}

export interface ClayProject {
  format: 'clay';
  version: 1;
  name: string;
  created: string;
  modified: string;
  settings: {
    budget: Budget;
    symmetry: boolean;
    /** Edits to the material presets' recipes (only the fields that were changed). */
    recipes?: Record<string, Record<string, unknown>>;
  };
  steps: Step[];
  checkpoints: Checkpoint[];
}
