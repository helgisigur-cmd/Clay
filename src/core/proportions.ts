import * as THREE from 'three';
import type { SculptMesh } from './mesh/SculptMesh';
import { boneIndex, type Rig } from './rig';
import { boneMask } from './regions';
import type { Vec3 } from './types';

/**
 * Proportion guides: where the head is on the model, and where eyes, nose,
 * mouth and ears go on it, using the classic rules sculptors and drawing
 * teachers use (the head split in thirds, five eyes wide, ears from brow to
 * nose), plus a body measured in head heights.
 *
 * Everything here is read-only: it looks at the mesh and returns lines that
 * lie on its surface, and simple "ghost" shapes the view draws see-through.
 * Models face +Z with y up, as all Clay shapes do.
 */

export type FaceStyle = 'realistic' | 'cartoon';

export interface HeadFrame {
  /** Bottom and top of the head (y). */
  chin: number;
  crown: number;
  /** Centre of the head. */
  x: number;
  z: number;
  /** Full width of the head, side to side. */
  width: number;
  /** Front-most and back-most z of the head. */
  front: number;
  back: number;
  /** How the head was found: from the Head bone, from the narrowing of the neck, or the whole model is the head. */
  source: 'bones' | 'neck' | 'whole';
}

export interface GuideLine {
  id: string;
  /** Short label for the line, shown next to it. */
  label: string;
  /** Pieces of the line on the surface (a line breaks where it leaves the model). */
  segments: Vec3[][];
  /** Main lines are drawn stronger than helper ticks. */
  kind: 'main' | 'tick' | 'shape';
}

export type GuideShape =
  | { kind: 'eye'; centre: Vec3; radius: number }
  | { kind: 'nose'; root: Vec3; tip: Vec3; base: Vec3; width: number }
  | { kind: 'ear'; centre: Vec3; height: number; width: number; tilt: number; side: 1 | -1 };

export interface FaceGuide {
  frame: HeadFrame;
  style: FaceStyle;
  lines: GuideLine[];
  shapes: GuideShape[];
  /** Fractions of the head height (chin = 0, crown = 1) for each line, for the teaching text. */
  levels: { hairline: number; brow: number; eyes: number; nose: number; mouth: number };
  /** One eye's width in metres. */
  eyeWidth: number;
}

export interface BodyGuide {
  frame: HeadFrame;
  /** Model height divided by head height. */
  heads: number;
  lines: GuideLine[];
}

/** Classic head rules. Realistic follows Loomis: hairline to chin in three equal parts, eyes halfway, head five eyes wide. */
const STYLES: Record<FaceStyle, { hairline: number; brow: number; eyes: number; nose: number; mouth: number; eyesAcross: number; noseOut: number }> = {
  realistic: { hairline: 6 / 7, brow: 4 / 7, eyes: 0.5, nose: 2 / 7, mouth: 4 / 21, eyesAcross: 5, noseOut: 0.42 },
  // Cartoon heads: big forehead, low big eyes, small nose and mouth.
  cartoon: { hairline: 0.8, brow: 0.52, eyes: 0.42, nose: 0.3, mouth: 0.21, eyesAcross: 3.6, noseOut: 0.3 },
};

/** Body landmarks counted in head heights from the top (the classic eight-head figure). */
export const BODY_MARKS: { heads: number; label: string }[] = [
  { heads: 1, label: 'Chin' },
  { heads: 2, label: 'Chest' },
  { heads: 3, label: 'Navel' },
  { heads: 4, label: 'Crotch' },
  { heads: 5, label: 'Mid-thigh' },
  { heads: 6, label: 'Below the knee' },
  { heads: 7, label: 'Shins' },
  { heads: 8, label: 'Feet' },
];

/** Find the head: from the Head bone if the model has skin weights, else by looking for the neck. */
export function headFrame(mesh: SculptMesh, rig: Rig | null = null, head: Uint8Array | null = null): HeadFrame {
  const found = shapeFrame(mesh, rig);
  if (found.source !== 'whole' || !head) return found;
  return regionFrame(mesh, head) ?? found;
}

/**
 * The head from its region (a head put on from Body parts), when the shape
 * alone does not show the neck (a big neck, or ears down beside it): the
 * region narrows from the jaw into the neck, which keeps one width down to
 * where it was cut. The chin is where it has nearly narrowed to that.
 */
function regionFrame(mesh: SculptMesh, head: Uint8Array): HeadFrame | null {
  const p = mesh.positions, V = Math.min(mesh.vertexCount, head.length);
  let top = -Infinity, bottom = Infinity, cx = 0, n = 0;
  for (let v = 0; v < V; v++) {
    if (!head[v]) continue;
    top = Math.max(top, p[v * 3 + 1]);
    bottom = Math.min(bottom, p[v * 3 + 1]);
    cx += p[v * 3];
    n++;
  }
  if (n < 50 || top <= bottom) return null;
  cx /= n;
  const bins = 60, step = (top - bottom) / bins;
  const width = new Float32Array(bins).fill(-1);
  for (let v = 0; v < V; v++) {
    if (!head[v]) continue;
    const b = Math.min(bins - 1, Math.floor((top - p[v * 3 + 1]) / step));
    width[b] = Math.max(width[b], Math.abs(p[v * 3] - cx));
  }
  for (let b = 1; b < bins; b++) if (width[b] < 0) width[b] = width[b - 1];
  let widest = 0;
  for (let b = 0; b < bins * 0.7; b++) if (width[b] > width[widest]) widest = b;
  let neck = Infinity;
  for (let b = widest; b < bins; b++) neck = Math.min(neck, width[b]);
  let chinBin = bins - 1;
  for (let b = widest; b < bins; b++) {
    if (width[b] <= neck * 1.15) { chinBin = b; break; }
  }
  const chin = top - chinBin * step;
  const hb = new THREE.Box3();
  const q = new THREE.Vector3();
  for (let v = 0; v < V; v++) if (head[v] && p[v * 3 + 1] >= chin) hb.expandByPoint(q.fromArray(p, v * 3));
  if (hb.isEmpty()) return null;
  return frameFromBox(hb, 'neck', chin);
}

function shapeFrame(mesh: SculptMesh, rig: Rig | null): HeadFrame {
  const box = mesh.bounds();
  const p = mesh.positions;
  const V = mesh.vertexCount;
  const cx = (box.min.x + box.max.x) / 2;

  const head = rig && rig.weights && rig.template === 'human' ? boneIndex(rig, 'Head') : -1;
  if (head >= 0) {
    const mask = boneMask(mesh, rig!, [head]);
    const hb = new THREE.Box3();
    const v = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < V; i++) {
      if (!mask[i]) continue;
      hb.expandByPoint(v.fromArray(p, i * 3));
      n++;
    }
    if (n > 20) return frameFromBox(hb, 'bones', rig!.joints[head * 3 + 1]);
  }

  // Slice the top part of the model and measure how wide each slice is.
  const H = box.max.y - box.min.y;
  const bins = 30;
  const span = H * 0.45;
  const step = span / bins;
  const width = new Float32Array(bins).fill(-1);
  for (let i = 0; i < V; i++) {
    const b = Math.floor((box.max.y - p[i * 3 + 1]) / step);
    if (b < 0 || b >= bins) continue;
    const w = Math.abs(p[i * 3] - cx);
    if (w > width[b]) width[b] = w;
  }
  for (let b = 0; b < bins; b++) if (width[b] < 0) width[b] = b > 0 ? width[b - 1] : 0;

  // Walk down from the top: the head widens, narrows at the neck, then the shoulders jump out.
  // A small knob on top (a hair bun, a hat's tip) is skipped: the head must be a few slices tall.
  let headMax = 0, dip = -1, neck = -1;
  for (let b = 0; b < bins; b++) {
    const w = width[b];
    if (dip < 0) {
      if (w >= headMax) headMax = w;
      else if (w < headMax * 0.95) dip = b;
      continue;
    }
    if (w < width[dip]) dip = b;
    else if (w > headMax * 1.4) {
      if (dip >= 3) {
        neck = dip;
        break;
      }
      headMax = w;
      dip = -1;
    }
  }
  if (neck < 0) return frameFromBox(box, 'whole');
  const chin = box.max.y - (neck + 0.5) * step;
  const hb = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < V; i++) {
    if (p[i * 3 + 1] < chin || Math.abs(p[i * 3] - cx) > headMax * 1.05) continue;
    hb.expandByPoint(v.fromArray(p, i * 3));
  }
  return frameFromBox(hb, 'neck', chin);
}

function frameFromBox(b: THREE.Box3, source: HeadFrame['source'], chin = b.min.y): HeadFrame {
  return {
    chin: Math.max(chin, b.min.y),
    crown: b.max.y,
    x: (b.min.x + b.max.x) / 2,
    z: (b.min.z + b.max.z) / 2,
    width: b.max.x - b.min.x,
    front: b.max.z,
    back: b.min.z,
    source,
  };
}

const ray = new THREE.Ray();

/** The surface point seen from the front at (x, y), lifted a hair off the surface; null where the front misses the model. */
function frontPoint(mesh: SculptMesh, x: number, y: number, fromZ: number, behind = -Infinity): Vec3 | null {
  ray.origin.set(x, y, fromZ);
  ray.direction.set(0, 0, -1);
  const hit = mesh.raycast(ray);
  if (!hit || hit.point.z < behind) return null;
  return [hit.point.x, hit.point.y, hit.point.z + 0.0015];
}

/** The surface point seen from one side at (y, z). */
function sidePoint(mesh: SculptMesh, side: 1 | -1, cx: number, y: number, z: number, reach: number): Vec3 | null {
  ray.origin.set(cx + side * reach, y, z);
  ray.direction.set(-side, 0, 0);
  const hit = mesh.raycast(ray);
  if (!hit || (hit.point.x - cx) * side < 0) return null;
  return [hit.point.x, hit.point.y, hit.point.z];
}

/** A line across the front of the model at height y, from x0 to x1, broken where it leaves the surface. */
function across(mesh: SculptMesh, y: number, x0: number, x1: number, fromZ: number, behind: number, n = 24): Vec3[][] {
  const segs: Vec3[][] = [];
  let cur: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const q = frontPoint(mesh, x0 + ((x1 - x0) * i) / n, y, fromZ, behind);
    if (q) cur.push(q);
    else if (cur.length) {
      if (cur.length > 1) segs.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) segs.push(cur);
  return segs;
}

/** A line down the front from y0 to y1 at x. */
function down(mesh: SculptMesh, x: number, y0: number, y1: number, fromZ: number, behind: number, n = 24): Vec3[][] {
  const pts: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const q = frontPoint(mesh, x, y0 + ((y1 - y0) * i) / n, fromZ, behind);
    if (q) pts.push(q);
  }
  return pts.length > 1 ? [pts] : [];
}

/** Where the features of a face go on this head. */
export function faceGuide(mesh: SculptMesh, frame: HeadFrame, style: FaceStyle = 'realistic'): FaceGuide {
  const s = STYLES[style];
  const H = frame.crown - frame.chin;
  const W = frame.width;
  const at = (f: number) => frame.chin + f * H;
  const ew = W / s.eyesAcross;
  const fromZ = frame.front + H;
  // Only the front half of the head counts as the face.
  const behind = frame.z;
  const half = W / 2;
  const lines: GuideLine[] = [];
  const line = (id: string, label: string, segments: Vec3[][], kind: GuideLine['kind'] = 'main') => {
    if (segments.length) lines.push({ id, label, segments, kind });
  };

  line('middle', '', down(mesh, frame.x, frame.chin, frame.crown, fromZ, behind, 32));
  line('hairline', 'Hairline', across(mesh, at(s.hairline), frame.x - half, frame.x + half, fromZ, behind));
  line('brow', 'Brow', across(mesh, at(s.brow), frame.x - half, frame.x + half, fromZ, behind));
  line('eyes', 'Eyes', across(mesh, at(s.eyes), frame.x - half, frame.x + half, fromZ, behind));
  line('nose', 'Nose', across(mesh, at(s.nose), frame.x - half * 0.8, frame.x + half * 0.8, fromZ, behind));
  line('mouth', 'Mouth', across(mesh, at(s.mouth), frame.x - half * 0.7, frame.x + half * 0.7, fromZ, behind));

  // Five eyes across: ticks between each eye width on the eye line.
  const tick = ew * 0.28;
  for (let k = -2; k <= 2; k++) {
    if (k === 0) continue;
    const x = frame.x + Math.sign(k) * (Math.abs(k) - 0.5) * ew;
    line(`eye-tick${k}`, '', down(mesh, x, at(s.eyes) - tick, at(s.eyes) + tick, fromZ, behind, 6), 'tick');
  }
  // Nose as wide as the gap between the eyes; mouth corners under the middle of each eye.
  const noseY = at(s.nose), mouthY = at(s.mouth), eyeY = at(s.eyes), browY = at(s.brow);
  for (const side of [-1, 1]) {
    line(`nose-side${side}`, '', down(mesh, frame.x + side * ew * 0.5, noseY, eyeY, fromZ, behind, 8), 'tick');
    line(`mouth-side${side}`, '', down(mesh, frame.x + side * ew, mouthY - tick * 0.6, eyeY, fromZ, behind, 10), 'tick');
  }

  const shapes: GuideShape[] = [];
  const eyeR = ew * (style === 'cartoon' ? 0.48 : 0.42);
  for (const side of [-1, 1]) {
    const q = frontPoint(mesh, frame.x + side * ew, eyeY, fromZ, behind);
    if (q) shapes.push({ kind: 'eye', centre: [q[0], q[1], q[2] - eyeR * 0.65], radius: eyeR });
  }
  const root = frontPoint(mesh, frame.x, (browY + eyeY) / 2, fromZ, behind);
  const base = frontPoint(mesh, frame.x, noseY, fromZ, behind);
  if (root && base) {
    const out = (browY - noseY) * s.noseOut;
    shapes.push({
      kind: 'nose',
      root,
      base,
      tip: [base[0], noseY + (browY - noseY) * 0.12, base[2] + out],
      width: style === 'cartoon' ? ew * 0.6 : ew,
    });
  }
  // Ears: from the brow line down to the bottom of the nose, just behind the middle of the head, tilted back.
  const earH = browY - noseY;
  const earZ = frame.z - (frame.front - frame.back) * 0.08;
  for (const side of [-1, 1] as const) {
    const q = sidePoint(mesh, side, frame.x, (browY + noseY) / 2, earZ, W * 2);
    if (q) shapes.push({ kind: 'ear', centre: q, height: earH, width: earH * 0.55, tilt: (15 * Math.PI) / 180, side });
  }

  // Lips: a soft bow on the mouth line.
  const lip: Vec3[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16 - 0.5;
    const bow = Math.cos(t * Math.PI) * ew * 0.08 - (Math.abs(t) < 0.12 ? ew * 0.05 * (1 - Math.abs(t) / 0.12) : 0);
    const q = frontPoint(mesh, frame.x + t * 2 * ew, mouthY + bow, fromZ, behind);
    if (q) lip.push(q);
  }
  if (lip.length > 1) lines.push({ id: 'lips', label: '', segments: [lip], kind: 'shape' });

  return {
    frame,
    style,
    lines,
    shapes,
    levels: { hairline: s.hairline, brow: s.brow, eyes: s.eyes, nose: s.nose, mouth: s.mouth },
    eyeWidth: ew,
  };
}

/** Lines across the body at each head height from the top. */
export function bodyGuide(mesh: SculptMesh, frame: HeadFrame): BodyGuide | null {
  if (frame.source === 'whole') return null;
  const box = mesh.bounds();
  const H = frame.crown - frame.chin;
  if (H <= 0) return null;
  const heads = (box.max.y - box.min.y) / H;
  if (heads < 2.5) return null;
  const fromZ = box.max.z + 1;
  const lines: GuideLine[] = [];
  for (const m of BODY_MARKS) {
    const y = frame.crown - m.heads * H;
    if (y < box.min.y - H * 0.05) break;
    const segs = across(mesh, Math.max(y, box.min.y + 0.004), box.min.x, box.max.x, fromZ, -Infinity, 64);
    if (segs.length) lines.push({ id: `head${m.heads}`, label: `${m.heads} · ${m.label}`, segments: segs, kind: 'main' });
  }
  return { frame, heads, lines };
}

/** "7.3 heads tall", with what that usually means. */
export function headsVerdict(heads: number): string {
  const n = Math.round(heads * 10) / 10;
  const kind =
    heads < 3.5 ? 'a cute, chunky cartoon (chibi figures are 2–3 heads)'
      : heads < 5.5 ? 'a cartoon or child figure'
        : heads < 7 ? 'a young teen, or a short, stocky adult'
          : heads < 7.8 ? 'a realistic adult (most people are 7–7½ heads)'
            : heads < 8.6 ? 'an idealised, heroic figure'
              : 'a very tall, fashion-drawing figure (9 heads)';
  return `Your figure is ${n} heads tall: ${kind}.`;
}
