import { noise3 } from './mesh/paint';
import type { SculptMesh } from './mesh/SculptMesh';
import type { Rig } from './rig';
import type { Vec3 } from './types';

/**
 * Named regions: parts of the model with a name ("lid", "left hand",
 * "face"), so commands can say paint.preset("lid", "rusty_iron") or
 * sculpt.region("lid", "flatten"). A region is one byte per point (1 = in).
 */

export type Mask = Uint8Array;

export function isRegionName(v: unknown): v is string {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9 _-]{0,39}$/i.test(v.trim());
}

/** Region names are matched without caring about case or spaces: "Left Hand" = "left_hand". */
export function regionKey(name: string): string {
  return name.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function boxMask(mesh: SculptMesh, min: Vec3, max: Vec3): Mask {
  const p = mesh.positions, mask = new Uint8Array(mesh.vertexCount);
  for (let v = 0; v < mask.length; v++) {
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    mask[v] = x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1] && z >= min[2] && z <= max[2] ? 1 : 0;
  }
  return mask;
}

export function sphereMask(mesh: SculptMesh, centre: Vec3, radius: number, symmetry: boolean): Mask {
  const mask = new Uint8Array(mesh.vertexCount);
  mesh.forVerticesInSphere(centre[0], centre[1], centre[2], radius, (v) => { mask[v] = 1; });
  if (symmetry && centre[0] !== 0) mesh.forVerticesInSphere(-centre[0], centre[1], centre[2], radius, (v) => { mask[v] = 1; });
  return mask;
}

/** The points that follow one of these bones most. */
export function boneMask(mesh: SculptMesh, rig: Rig, bones: number[]): Mask {
  const mask = new Uint8Array(mesh.vertexCount);
  const W = rig.weights!, B = rig.names.length;
  const want = new Set(bones);
  for (let v = 0; v < mask.length; v++) {
    let best = -1, bw = 0;
    for (let b = 0; b < B; b++) {
      const w = W[v * B + b];
      if (w > bw) {
        bw = w;
        best = b;
      }
    }
    mask[v] = want.has(best) ? 1 : 0;
  }
  return mask;
}

/** Friendly region names for bones: "left hand" → LeftHand plus its fingers' bones, "head" → Head. */
export function bonesForRegion(rig: Rig, name: string): number[] {
  const key = regionKey(name).replace(/_/g, '');
  const exact = rig.names.findIndex((n) => n.toLowerCase() === key);
  if (exact >= 0) return [exact];
  const aliases: Record<string, string[]> = {
    lefthand: ['LeftHand'], righthand: ['RightHand'], hands: ['LeftHand', 'RightHand'],
    leftfoot: ['LeftFoot', 'LeftToes'], rightfoot: ['RightFoot', 'RightToes'], feet: ['LeftFoot', 'LeftToes', 'RightFoot', 'RightToes'],
    leftarm: ['LeftUpperArm', 'LeftLowerArm'], rightarm: ['RightUpperArm', 'RightLowerArm'],
    arms: ['LeftUpperArm', 'LeftLowerArm', 'RightUpperArm', 'RightLowerArm'],
    leftleg: ['LeftUpperLeg', 'LeftLowerLeg'], rightleg: ['RightUpperLeg', 'RightLowerLeg'],
    legs: ['LeftUpperLeg', 'LeftLowerLeg', 'RightUpperLeg', 'RightLowerLeg'],
    torso: ['Hips', 'Spine', 'Chest', 'UpperChest', 'LeftShoulder', 'RightShoulder'],
    body: ['Hips', 'Spine', 'Chest', 'UpperChest', 'LeftShoulder', 'RightShoulder'],
    head: ['Head'], neck: ['Neck'], tail: ['Tail'], lid: ['Lid'],
  };
  return (aliases[key] ?? []).map((n) => rig.names.indexOf(n)).filter((b) => b >= 0);
}

/** A region on a mesh after Detail: a new point is in it if both points it sits between are. */
export function subdivideMask(mask: Mask, oldV: number, parents: Uint32Array): Mask {
  const out = new Uint8Array(oldV + parents.length / 2);
  out.set(mask);
  for (let m = oldV; m < out.length; m++) out[m] = mask[parents[(m - oldV) * 2]] & mask[parents[(m - oldV) * 2 + 1]];
  return out;
}

/** A soft version of a mask (1 inside, fading to 0 over a few rings of points at its border). */
export function feather(mesh: SculptMesh, mask: Mask, rings = 2): Float32Array {
  const ns = mesh.neighbourStart, nl = mesh.neighbourList;
  let cur = Float32Array.from(mask), next = new Float32Array(mask.length);
  for (let it = 0; it < rings; it++) {
    for (let v = 0; v < cur.length; v++) {
      let s = 0;
      for (let k = ns[v]; k < ns[v + 1]; k++) s += cur[nl[k]];
      next[v] = mask[v] ? Math.min(cur[v], 0.5 + (0.5 * s) / Math.max(1, ns[v + 1] - ns[v])) : 0;
    }
    [cur, next] = [next, cur];
  }
  return cur;
}

export type RegionTool = 'smooth' | 'flatten' | 'inflate' | 'shrink' | 'roughen';
export const REGION_TOOLS: RegionTool[] = ['smooth', 'flatten', 'inflate', 'shrink', 'roughen'];

export function isRegionTool(v: unknown): v is RegionTool {
  return typeof v === 'string' && (REGION_TOOLS as string[]).includes(v);
}

/**
 * Sculpt a whole region at once: smooth it, press it flat, puff it up,
 * shrink it, or roughen it (like weathered stone or rotten wood). The caller
 * records the change for undo (mesh.beginRecord / endRecord).
 */
export function sculptRegion(mesh: SculptMesh, mask: Mask, tool: RegionTool, strength: number): number {
  const f = feather(mesh, mask, 2);
  const p = mesh.positions, n = mesh.normals;
  const box = mesh.bounds();
  const size = box.max.distanceTo(box.min) || 1;
  const verts: number[] = [];
  for (let v = 0; v < mask.length; v++) if (f[v] > 0) verts.push(v);
  if (!verts.length) return 0;
  const target = new Float32Array(verts.length * 3);
  if (tool === 'flatten') {
    // The plane through the region's middle, facing its average direction.
    let cx = 0, cy = 0, cz = 0, nx = 0, ny = 0, nz = 0;
    for (const v of verts) {
      cx += p[v * 3]; cy += p[v * 3 + 1]; cz += p[v * 3 + 2];
      nx += n[v * 3]; ny += n[v * 3 + 1]; nz += n[v * 3 + 2];
    }
    const k = verts.length, nl = Math.hypot(nx, ny, nz) || 1;
    cx /= k; cy /= k; cz /= k; nx /= nl; ny /= nl; nz /= nl;
    verts.forEach((v, i) => {
      const d = (p[v * 3] - cx) * nx + (p[v * 3 + 1] - cy) * ny + (p[v * 3 + 2] - cz) * nz;
      target.set([p[v * 3] - d * nx, p[v * 3 + 1] - d * ny, p[v * 3 + 2] - d * nz], i * 3);
    });
  } else if (tool === 'smooth') {
    const avg = new Float32Array(3);
    verts.forEach((v, i) => {
      mesh.neighbourAverage(v, avg);
      target.set(avg, i * 3);
    });
  } else {
    const amount = size * 0.012;
    verts.forEach((v, i) => {
      let d = tool === 'inflate' ? amount : tool === 'shrink' ? -amount : 0;
      if (tool === 'roughen') {
        const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
        const s = 1 / (mesh.edgeLength * 5);
        d = (noise3(x * s, y * s, z * s) - 0.5) * amount * 1.6 + (noise3(x * s * 3 + 5, y * s * 3, z * s * 3) - 0.5) * amount * 0.6;
      }
      target.set([p[v * 3] + n[v * 3] * d, p[v * 3 + 1] + n[v * 3 + 1] * d, p[v * 3 + 2] + n[v * 3 + 2] * d], i * 3);
    });
  }
  const t = Math.min(1, Math.max(0, strength));
  verts.forEach((v, i) => {
    const w = f[v] * t;
    mesh.moveVertex(
      v,
      p[v * 3] + (target[i * 3] - p[v * 3]) * w,
      p[v * 3 + 1] + (target[i * 3 + 1] - p[v * 3 + 1]) * w,
      p[v * 3 + 2] + (target[i * 3 + 2] - p[v * 3 + 2]) * w,
    );
  });
  mesh.updateNormalsAround(verts);
  return verts.length;
}

/** How big a region is: point count, share of the model, and its box. */
export function regionInfo(mesh: SculptMesh, mask: Mask): { share: number; min: Vec3; max: Vec3 } | null {
  const p = mesh.positions;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let n = 0;
  for (let v = 0; v < mask.length; v++) {
    if (!mask[v]) continue;
    n++;
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[v * 3 + k]);
      max[k] = Math.max(max[k], p[v * 3 + k]);
    }
  }
  return n ? { share: n / mask.length, min, max } : null;
}
