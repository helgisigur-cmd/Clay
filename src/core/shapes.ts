import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ShapeName, Vec3 } from './types';

/**
 * Starting shapes. Every shape is built in metres (1 unit = 1 metre),
 * centred on X and Z, with its base resting on y = 0 and its front facing +Z,
 * which is how Godot's glTF importer expects a model to stand.
 */
export interface ShapeDef {
  label: string;
  /** Default width (X), height (Y), depth (Z) in metres. */
  defaultSize: Vec3;
  /** Base colour until the Paint workspace arrives. */
  color: string;
  build(size: Vec3): THREE.BufferGeometry;
}

export const SHAPES: Record<ShapeName, ShapeDef> = {
  crate: {
    label: 'Crate',
    defaultSize: [0.8, 0.5, 0.5],
    color: '#9a6b3f',
    build: buildCrate,
  },
  cube: {
    label: 'Cube',
    defaultSize: [0.5, 0.5, 0.5],
    color: '#b8a48c',
    build: (s) => finish(new THREE.BoxGeometry(1, 1, 1, 8, 8, 8), s),
  },
  sphere: {
    label: 'Sphere',
    defaultSize: [0.5, 0.5, 0.5],
    color: '#b8a48c',
    build: (s) => finish(new THREE.SphereGeometry(0.5, 48, 32), s),
  },
  cylinder: {
    label: 'Cylinder',
    defaultSize: [0.4, 0.8, 0.4],
    color: '#b8a48c',
    build: (s) => finish(new THREE.CylinderGeometry(0.5, 0.5, 1, 40, 8), s),
  },
  plank: {
    label: 'Plank',
    defaultSize: [1.2, 0.04, 0.2],
    color: '#a87a4c',
    build: (s) => finish(new THREE.BoxGeometry(1, 1, 1, 24, 1, 4), s),
  },
};

export const SHAPE_NAMES = Object.keys(SHAPES) as ShapeName[];

export function isShapeName(value: unknown): value is ShapeName {
  return typeof value === 'string' && value in SHAPES;
}

/** Scale a unit shape centred on the origin to `size` and stand it on y = 0. */
function finish(geometry: THREE.BufferGeometry, size: Vec3): THREE.BufferGeometry {
  geometry.scale(size[0], size[1], size[2]);
  geometry.translate(0, size[1] / 2, 0);
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * A wooden crate: a frame of 12 edge beams, a slightly recessed board on each
 * face, and a middle slat across each side. Beam thickness stays the same
 * whatever the crate's size, so a long crate does not get fat beams.
 */
function buildCrate(size: Vec3): THREE.BufferGeometry {
  const [w, h, d] = size;
  const t = Math.min(0.05, Math.min(w, h, d) / 8); // beam thickness
  const parts: THREE.BufferGeometry[] = [];
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(x, y + h / 2, z);
    parts.push(g);
  };
  const hx = w / 2 - t / 2;
  const hy = h / 2 - t / 2;
  const hz = d / 2 - t / 2;

  // Frame: beams along X run full length; Y and Z beams fit between them.
  for (const sy of [-1, 1]) for (const sz of [-1, 1]) box(w, t, t, 0, sy * hy, sz * hz);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(t, h - 2 * t, t, sx * hx, 0, sz * hz);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) box(t, t, d - 2 * t, sx * hx, sy * hy, 0);

  // Boards: one per face, recessed by a quarter of the beam thickness.
  const bt = t / 2;
  const inset = w / 2 - t / 4 - bt / 2;
  const insetY = h / 2 - t / 4 - bt / 2;
  const insetZ = d / 2 - t / 4 - bt / 2;
  for (const s of [-1, 1]) {
    box(bt, h - 2 * t, d - 2 * t, s * inset, 0, 0);
    box(w - 2 * t, bt, d - 2 * t, 0, s * insetY, 0);
    box(w - 2 * t, h - 2 * t, bt, 0, 0, s * insetZ);
  }

  // Middle slats across the four sides, flush with the frame.
  for (const s of [-1, 1]) {
    box(w - 2 * t, t, t, 0, 0, s * hz);
    box(t, t, d - 2 * t, s * hx, 0, 0);
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Could not build the crate shape.');
  merged.computeBoundingBox();
  return merged;
}

export function triangleCount(geometry: THREE.BufferGeometry): number {
  return geometry.index ? geometry.index.count / 3 : geometry.getAttribute('position').count / 3;
}
