import * as THREE from 'three';
import type { SculptMesh } from './mesh/SculptMesh';
import { faceGuide, headFrame } from './proportions';
import type { Rig } from './rig';
import type { Vec3 } from './types';

/**
 * Expressions (blend shapes): the same face sculpted another way, kept as
 * how far each point moves from the neutral face. In the game the two are
 * mixed with a slider (0 = neutral, 1 = the full expression), so a face can
 * smile, open its mouth to talk, or frown. They travel to Godot as glTF
 * morph targets, which Godot calls blend shapes.
 */
export interface Expression {
  name: string;
  /** Movement of every point from the neutral face, V × 3, in metres. */
  delta: Float32Array;
}

export type ExpressionStart =
  | 'blank' | 'smile' | 'sad' | 'jaw_open' | 'brows_up' | 'angry' | 'oo' | 'ee'
  | 'blink' | 'wink_left' | 'wink_right' | 'squint' | 'wide' | 'look_left' | 'look_right' | 'look_up' | 'look_down';

/** Ready-made starting points, made from where the face's features are. */
export const EXPRESSION_STARTS: Record<ExpressionStart, { label: string; name: string; hint: string; eyes?: true }> = {
  smile: { label: 'Smile', name: 'Smile', hint: 'Mouth corners up and back, cheeks lifted.' },
  sad: { label: 'Sad', name: 'Sad', hint: 'Mouth corners down, inner brows up.' },
  angry: { label: 'Angry', name: 'Angry', hint: 'Inner brows down and together.' },
  brows_up: { label: 'Brows up', name: 'Brows up', hint: 'Surprise: both brows lifted.' },
  jaw_open: { label: 'Mouth open', name: 'Mouth open', hint: 'The jaw drops. Also the "Ah" for talking.' },
  oo: { label: 'Oo', name: 'Oo', hint: 'Lips pushed forward and together, for talking.' },
  ee: { label: 'Ee', name: 'Ee', hint: 'Mouth wide and flat, for talking.' },
  blank: { label: 'Blank', name: 'Expression', hint: 'Starts as the neutral face: sculpt it yourself.' },
  // These need eyes that move (Body parts → Eyes).
  blink: { label: 'Blink', name: 'Blink', hint: 'Both eyes shut: the lids slide over the eyeballs.', eyes: true },
  wink_left: { label: 'Wink left', name: 'Wink left', hint: 'The character\'s left eye shuts.', eyes: true },
  wink_right: { label: 'Wink right', name: 'Wink right', hint: 'The character\'s right eye shuts.', eyes: true },
  squint: { label: 'Squint', name: 'Squint', hint: 'Lower lids up, upper lids a little down: a smile in the eyes, or bright light.', eyes: true },
  wide: { label: 'Wide', name: 'Wide', hint: 'Lids pulled open: surprise or fear.', eyes: true },
  look_left: { label: 'Look left', name: 'Look left', hint: 'Both eyeballs turn to the character\'s left.', eyes: true },
  look_right: { label: 'Look right', name: 'Look right', hint: 'Both eyeballs turn to the character\'s right.', eyes: true },
  look_up: { label: 'Look up', name: 'Look up', hint: 'Eyeballs up; the upper lids follow a little.', eyes: true },
  look_down: { label: 'Look down', name: 'Look down', hint: 'Eyeballs down; the upper lids follow.', eyes: true },
};
export const EXPRESSION_START_IDS = Object.keys(EXPRESSION_STARTS) as ExpressionStart[];

export function isExpressionStart(v: unknown): v is ExpressionStart {
  return typeof v === 'string' && v in EXPRESSION_STARTS;
}

/** Names show up in Godot as blend shape names: short, letters, numbers, spaces, - and _. */
export function isExpressionName(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/.test(v.trim());
}

/** Movement for points added by subdividing: the average of the two each sits between. */
export function subdivideDelta(delta: Float32Array, oldV: number, parents: Uint32Array): Float32Array {
  const newV = oldV + parents.length / 2;
  const out = new Float32Array(newV * 3);
  out.set(delta.subarray(0, oldV * 3));
  for (let m = oldV; m < newV; m++) {
    const a = parents[(m - oldV) * 2], c = parents[(m - oldV) * 2 + 1];
    for (let k = 0; k < 3; k++) out[m * 3 + k] = (delta[a * 3 + k] + delta[c * 3 + k]) / 2;
  }
  return out;
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * A starting expression: the features found by the proportion rules, moved
 * the way faces usually move. It is a rough start; sculpt it from there.
 */
export function starterDelta(
  mesh: SculptMesh, rig: Rig | null, start: ExpressionStart, head: Uint8Array | null = null, fixed: Uint8Array | null = null,
): Float32Array {
  const V = mesh.vertexCount;
  const delta = new Float32Array(V * 3);
  if (start === 'blank') return delta;
  const frame = headFrame(mesh, rig, head);
  const face = faceGuide(mesh, frame, 'realistic');
  const H = frame.crown - frame.chin;
  const W = frame.width;
  const ew = face.eyeWidth;
  const cx = frame.x;
  const at = (f: number) => frame.chin + f * H;
  const mouthY = at(face.levels.mouth), noseY = at(face.levels.nose), eyeY = at(face.levels.eyes), browY = at(face.levels.brow);
  const p = mesh.positions;
  // Only the head moves (and a little of the neck, for the jaw).
  const inHead = (v: number) => p[v * 3 + 1] > frame.chin - 0.3 * H && Math.abs(p[v * 3] - cx) < W;

  /** Points near a spot on the front of the face move by `move`, fading out over `r`; mirrored to the other side. */
  const handle = (x: number, y: number, r: number, move: Vec3) => {
    const sides = Math.abs(x - cx) < 1e-6 ? [1] : [1, -1];
    for (const s of sides) {
      const px = cx + (x - cx) * s;
      const z = surfaceZ(mesh, px, y, frame.front + H, frame.z);
      if (z === null) continue;
      const mx = move[0] * s;
      const r2 = r * r;
      for (let v = 0; v < V; v++) {
        if (!inHead(v)) continue;
        const dx = p[v * 3] - px, dy = p[v * 3 + 1] - y, dz = p[v * 3 + 2] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2 * 6) continue;
        const w = Math.exp(-d2 / r2);
        delta[v * 3] += mx * w;
        delta[v * 3 + 1] += move[1] * w;
        delta[v * 3 + 2] += move[2] * w;
      }
    }
  };

  switch (start) {
    case 'smile':
      handle(cx + ew, mouthY, 0.6 * ew, [0.15 * ew, 0.05 * H, -0.02 * H]);
      handle(cx + 1.15 * ew, (noseY + eyeY) / 2, 0.8 * ew, [0, 0.02 * H, 0.015 * H]);
      break;
    case 'sad':
      handle(cx + ew, mouthY, 0.6 * ew, [-0.05 * ew, -0.04 * H, 0]);
      handle(cx + 0.55 * ew, browY, 0.5 * ew, [0, 0.03 * H, 0]);
      break;
    case 'angry':
      handle(cx + 0.45 * ew, browY, 0.5 * ew, [-0.1 * ew, -0.035 * H, 0.01 * H]);
      handle(cx + 1.4 * ew, browY, 0.5 * ew, [0, 0.008 * H, 0]);
      break;
    case 'brows_up':
      for (const k of [0.5, 1, 1.5]) handle(cx + k * ew, browY, 0.55 * ew, [0, 0.035 * H, 0]);
      break;
    case 'oo':
      handle(cx + ew, mouthY, 0.55 * ew, [-0.35 * ew, 0, 0.02 * H]);
      handle(cx, mouthY, 0.6 * ew, [0, 0, 0.02 * H]);
      break;
    case 'ee':
      handle(cx + ew, mouthY, 0.6 * ew, [0.22 * ew, 0.01 * H, -0.012 * H]);
      break;
    case 'jaw_open': {
      // The jaw turns on a hinge in front of the ears, at about the bottom of the nose.
      const depth = frame.front - frame.back;
      const hy = noseY, hz = frame.z - depth * 0.05;
      const angle = (14 * Math.PI) / 180;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      for (let v = 0; v < V; v++) {
        if (!inHead(v)) continue;
        const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
        const w = smoothstep(mouthY + 0.01 * H, mouthY - 0.06 * H, y)
          * smoothstep(frame.chin - 0.25 * H, frame.chin - 0.02 * H, y)
          * smoothstep(W * 0.6, W * 0.42, Math.abs(x - cx))
          * smoothstep(hz - 0.15 * depth, hz + 0.05 * depth, z);
        if (w <= 0) continue;
        const dy = y - hy, dz = z - hz;
        delta[v * 3 + 1] += (hy + dy * cos - dz * sin - y) * w;
        delta[v * 3 + 2] += (hz + dy * sin + dz * cos - z) * w;
        // A dent along the mouth line, so the opening reads as a dark gap.
        const m = Math.exp(-(((y - mouthY) / (0.025 * H)) ** 2)) * Math.max(0, 1 - ((x - cx) / (1.1 * ew)) ** 2);
        if (z > frame.z) delta[v * 3 + 2] -= 0.03 * H * m;
      }
      break;
    }
  }
  // Eyeballs only turn (with the Look expressions), they never stretch.
  if (fixed) for (let v = 0; v < V; v++) if (fixed[v]) delta.fill(0, v * 3, v * 3 + 3);
  return delta;
}

const ray = new THREE.Ray();
/** The z of the face's surface seen from the front at (x, y), if it is on the front half of the head. */
function surfaceZ(mesh: SculptMesh, x: number, y: number, fromZ: number, behind: number): number | null {
  ray.origin.set(x, y, fromZ);
  ray.direction.set(0, 0, -1);
  const hit = mesh.raycast(ray);
  return hit && hit.point.z >= behind ? hit.point.z : null;
}
