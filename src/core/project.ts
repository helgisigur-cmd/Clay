import type { Budget, ClayProject } from './types';
import { BUDGET_TRIANGLES } from './types';

export const FILE_EXTENSION = '.clay';

export class ClayFileError extends Error {}

export function newProject(name = 'untitled'): ClayProject {
  const now = new Date().toISOString();
  return {
    format: 'clay',
    version: 1,
    name,
    created: now,
    modified: now,
    settings: { budget: 'prop', symmetry: false },
    steps: [],
    checkpoints: [],
  };
}

/** A .clay file is readable JSON: settings plus the list of steps. */
export function serializeProject(project: ClayProject): string {
  return JSON.stringify(project, null, 2) + '\n';
}

export function parseProject(text: string): ClayProject {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ClayFileError('This file is not a Clay project (it is not valid JSON).');
  }
  if (!isRecord(data) || data.format !== 'clay') {
    throw new ClayFileError('This file is not a Clay project.');
  }
  if (data.version !== 1) {
    throw new ClayFileError(`This project was made by a newer version of Clay (file version ${String(data.version)}).`);
  }
  if (typeof data.name !== 'string' || !Array.isArray(data.steps)) {
    throw new ClayFileError('This Clay project is damaged: it has no name or no steps.');
  }
  for (const [i, step] of data.steps.entries()) {
    if (!isRecord(step) || typeof step.cmd !== 'string' || !isRecord(step.args)) {
      throw new ClayFileError(`This Clay project is damaged: step ${i + 1} is not readable.`);
    }
  }
  const fresh = newProject(data.name);
  const settings = isRecord(data.settings) ? data.settings : {};
  const budget = typeof settings.budget === 'string' && settings.budget in BUDGET_TRIANGLES
    ? (settings.budget as Budget)
    : 'prop';
  return {
    ...fresh,
    created: typeof data.created === 'string' ? data.created : fresh.created,
    modified: typeof data.modified === 'string' ? data.modified : fresh.modified,
    settings: {
      budget,
      symmetry: settings.symmetry === true,
      ...(isRecord(settings.recipes) ? { recipes: settings.recipes as Record<string, Record<string, unknown>> } : {}),
    },
    steps: data.steps as ClayProject['steps'],
    checkpoints: Array.isArray(data.checkpoints) ? (data.checkpoints as ClayProject['checkpoints']) : [],
  };
}

/** "Earth Crate!" -> "earth_crate"; used for file and mesh names. */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug || 'untitled';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
