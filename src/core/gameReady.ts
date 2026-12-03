import * as THREE from 'three';
import type { Model } from './model';
import { BUDGET_TRIANGLES, type Budget } from './types';

/**
 * The game-ready meter: green when the model will drop into a Godot scene and
 * just work; yellow when something is worth a look; red when something is
 * plainly wrong (it floats above the floor or sinks through it). Each issue
 * that has an easy fix carries the command that fixes it, for one tap.
 */
export type ReadyLevel = 'green' | 'yellow' | 'red' | 'empty';

export interface ReadyIssue {
  level: 'yellow' | 'red';
  text: string;
  fix?: { label: string; command: string; args: Record<string, unknown> };
}

export interface ReadyReport {
  level: ReadyLevel;
  issues: ReadyIssue[];
}

const NEXT_BUDGET: Partial<Record<Budget, Budget>> = { prop: 'character', character: 'hero' };
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function gameReady(model: Model, budget: Budget): ReadyReport {
  const mesh = model.mesh;
  if (!mesh) return { level: 'empty', issues: [] };
  const issues: ReadyIssue[] = [];
  const box = mesh.bounds();
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());

  // Standing on the floor: Godot places the model by its origin, at the base.
  if (Math.abs(box.min.y) > 0.01) {
    const floats = box.min.y > 0;
    issues.push({
      level: 'red',
      text: floats
        ? `It floats ${Math.round(box.min.y * 100)} cm above the ground: in the game it will hover.`
        : `It sinks ${Math.round(-box.min.y * 100)} cm into the ground: in the game it will poke through the floor.`,
      fix: { label: 'Stand it on the ground', command: 'ground', args: {} },
    });
  }
  const off = Math.hypot(centre.x, centre.z);
  if (off > Math.max(0.02, 0.1 * Math.max(size.x, size.z))) {
    issues.push({
      level: 'yellow',
      text: 'It is off to one side of its centre point, so it will turn around the wrong spot in the game.',
      fix: { label: 'Centre it', command: 'ground', args: { centre: true } },
    });
  }
  const tallest = Math.max(size.x, size.y, size.z);
  if (tallest < 0.01) issues.push({ level: 'yellow', text: 'It is smaller than 1 cm: hard to see in a game (sizes are in metres).' });
  if (tallest > 30) issues.push({ level: 'yellow', text: 'It is bigger than 30 m: check the size (sizes are in metres).' });

  const rig = model.rig;
  if (rig && !rig.weights) {
    issues.push({ level: 'yellow', text: 'It has bones but no skin yet, so the bones are left out of the game file.', fix: { label: 'Auto-skin', command: 'bones.autoskin', args: {} } });
  } else if (rig?.stale) {
    issues.push({ level: 'yellow', text: 'Joints moved after auto-skin: bends may look wrong.', fix: { label: 'Auto-skin again', command: 'bones.autoskin', args: {} } });
  }
  if (rig && rig.template !== 'prop' && budget === 'prop') {
    issues.push({
      level: 'yellow',
      text: 'A figure that bends needs more triangles than a prop: elbows and knees look blocky at 3,000.',
      fix: { label: 'Use the character budget', command: 'budget', args: { budget: 'character' } },
    });
  }
  const limit = BUDGET_TRIANGLES[budget];
  const next = NEXT_BUDGET[budget];
  if (mesh.triangleCount > limit * 50 && next && !issues.some((i) => i.fix?.command === 'budget')) {
    issues.push({
      level: 'yellow',
      text: `Only 1 in ${Math.round(mesh.triangleCount / limit)} of the sculpted triangles fits the ${budget} budget: fine detail will be lost (baking the paint keeps the colours).`,
      fix: { label: `Use the ${next} budget`, command: 'budget', args: { budget: next } },
    });
  }
  const level = issues.some((i) => i.level === 'red') ? 'red' : issues.length ? 'yellow' : 'green';
  return { level, issues };
}

/** How far to move the model to stand it on y = 0 (and centre it over x = z = 0, if asked). */
export function groundOffset(model: Model, centre: boolean): [number, number, number] {
  const box = model.mesh!.bounds();
  const c = box.getCenter(new THREE.Vector3());
  return [centre ? r3(-c.x) : 0, r3(-box.min.y), centre ? r3(-c.z) : 0];
}
