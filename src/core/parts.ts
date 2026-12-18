import type { RawMesh } from './mesh/baseMeshes';
import { CLAY_LINEAR, CLAY_ROUGHNESS, type SculptMesh } from './mesh/SculptMesh';
import { surfaceNets } from './mesh/surfaceNets';
import { headFrame } from './proportions';
import { boneIndex, fitJoints, jointOf, makeRig, type Rig } from './rig';
import type { Vec3 } from './types';

/**
 * Body parts: ready-made starting models for a head, hands, feet, a torso, arms and legs,
 * put on a figure where its own part was. The old part is cut away (at the
 * neck, wrist, ankle, or the torso's five openings) and the hole is closed;
 * the new part reaches a little way into the body, so the join is hidden. Parts are built
 * from rounded shapes blended together (like the figure itself), in the
 * classic proportions the Proportions guides show.
 */

export type PartKind = 'head' | 'hand' | 'foot' | 'torso' | 'arm' | 'leg';
export type HeadStyle = 'realistic' | 'cartoon';
export type HandStyle = 'relaxed' | 'open';
export type FootStyle = 'bare' | 'boot';
export type TorsoStyle = 'masculine' | 'feminine';
export type HandSide = 'left' | 'right' | 'both';
export type LimbStyle = 'lean' | 'strong';

type Styles<S extends string> = Record<S, { label: string; hint: string }>;
export const PART_STYLES: {
  head: Styles<HeadStyle>; hand: Styles<HandStyle>; foot: Styles<FootStyle>; torso: Styles<TorsoStyle>; arm: Styles<LimbStyle>; leg: Styles<LimbStyle>;
} = {
  head: {
    realistic: {
      label: 'Realistic head',
      hint: 'Adult proportions: eyes halfway down, the face in thirds, ears from brow to nose. Eye sockets, eyeballs, nose, lips, ears and a jaw line.',
    },
    cartoon: {
      label: 'Cartoon head',
      hint: 'A big skull with big eyes set low and wide, a small nose and mouth, round cheeks.',
    },
  },
  hand: {
    relaxed: { label: 'Relaxed hand', hint: 'Fingers gently curled, as a hand rests. Five fingers with knuckles, the thumb on the front.' },
    open: { label: 'Open hand', hint: 'Fingers straight and spread a little: easy to sculpt between them.' },
  },
  foot: {
    bare: { label: 'Bare foot', hint: 'A heel, an arch on the inside, the ball of the foot and five toes, the big toe on the inside. Ankle bones stick out, the inside one higher.' },
    boot: { label: 'Boot', hint: 'A simple boot: a shaft up the shin, a rounded toe and a sole with a heel. A good start for any shoe.' },
  },
  torso: {
    masculine: { label: 'Broad torso', hint: 'Wide shoulders and ribcage, chest muscles, a narrow waist and hips. Collarbones, a navel and a groove down the back.' },
    feminine: { label: 'Curvy torso', hint: 'A narrower ribcage and waist, wider hips, a chest and rounder seat. Collarbones, a navel and a groove down the back.' },
  },
  arm: {
    lean: { label: 'Lean arm', hint: 'Slim, with soft muscle shapes: the shoulder cap, biceps and triceps, a narrow elbow and a forearm that tapers to a flat wrist.' },
    strong: { label: 'Strong arm', hint: 'The same forms, bigger: a round shoulder cap, a full biceps in front and triceps behind, a thick forearm below the elbow.' },
  },
  leg: {
    lean: { label: 'Lean leg', hint: 'Slim, with soft muscle shapes: the thigh tapers to the knee, a kneecap, the calf higher on the outside and lower on the inside.' },
    strong: { label: 'Strong leg', hint: 'The same forms, bigger: a full thigh with the teardrop muscle above the knee on the inside, a big two-headed calf.' },
  },
};

export function isPartKind(v: unknown): v is PartKind {
  return v === 'head' || v === 'hand' || v === 'foot' || v === 'torso' || v === 'arm' || v === 'leg';
}
export function isLimbStyle(v: unknown): v is LimbStyle {
  return v === 'lean' || v === 'strong';
}
export function isFootStyle(v: unknown): v is FootStyle {
  return v === 'bare' || v === 'boot';
}
export function isTorsoStyle(v: unknown): v is TorsoStyle {
  return v === 'masculine' || v === 'feminine';
}
export function isHeadStyle(v: unknown): v is HeadStyle {
  return v === 'realistic' || v === 'cartoon';
}
export function isHandStyle(v: unknown): v is HandStyle {
  return v === 'relaxed' || v === 'open';
}
export function isHandSide(v: unknown): v is HandSide {
  return v === 'left' || v === 'right' || v === 'both';
}

/** The region names parts get, so Close-up and the paint tools can pick them. */
export const PART_REGIONS = {
  head: 'head', left: 'left_hand', right: 'right_hand', leftFoot: 'left_foot', rightFoot: 'right_foot', torso: 'torso',
  leftArm: 'left_arm', rightArm: 'right_arm', leftLeg: 'left_leg', rightLeg: 'right_leg',
} as const;

/** Why a part cannot be put on, in words for the person. */
export class PartError extends Error {}

// ---- shapes ---------------------------------------------------------------

type P = readonly number[];

function sphere(x: number, y: number, z: number, c: P, r: number): number {
  return Math.hypot(x - c[0], y - c[1], z - c[2]) - r;
}

/** Distance to an ellipsoid (a good estimate, exact on its surface). */
function ellipsoid(x: number, y: number, z: number, c: P, r: P): number {
  const dx = x - c[0], dy = y - c[1], dz = z - c[2];
  const k0 = Math.hypot(dx / r[0], dy / r[1], dz / r[2]);
  const k1 = Math.hypot(dx / (r[0] * r[0]), dy / (r[1] * r[1]), dz / (r[2] * r[2]));
  return k1 === 0 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
}

function capsule(x: number, y: number, z: number, a: P, b: P, r: number): number {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const t = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz || 1)));
  return Math.hypot(pax - bax * t, pay - bay * t, paz - baz * t) - r;
}

/** A capsule that is thicker at one end (radius ra at a, rb at b). */
function roundCone(x: number, y: number, z: number, a: P, b: P, ra: number, rb: number): number {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const l2 = bx * bx + by * by + bz * bz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const px = x - a[0], py = y - a[1], pz = z - a[2];
  const yy = px * bx + py * by + pz * bz;
  const zz = yy - l2;
  const qx = px * l2 - bx * yy, qy = py * l2 - by * yy, qz = pz * l2 - bz * yy;
  const x2 = qx * qx + qy * qy + qz * qz;
  const y2 = yy * yy * l2;
  const z2 = zz * zz * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - ra;
}

function roundBox(x: number, y: number, z: number, c: P, half: P, r: number): number {
  const qx = Math.abs(x - c[0]) - half[0] + r, qy = Math.abs(y - c[1]) - half[1] + r, qz = Math.abs(z - c[2]) - half[2] + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

/** Smooth union: shapes blend into each other like clay. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
/** Smooth cut: take b away from a with a soft edge. */
function scut(a: number, b: number, k: number): number {
  return -smin(-a, b, k);
}

// ---- head -----------------------------------------------------------------

interface HeadShape {
  cranium: [P, P]; face: [P, P]; lowerFace: [P, P]; jaw: [P, P, number]; chin: [P, number]; cheek: [P, number];
  brow: [P, P, number]; socket: [P, number]; eye: [P, number];
  nose: [P, P, number, number]; wing: [P, number];
  upperLip: [P, P, number]; lowerLip: [P, P, number]; mouth: [P, P, number];
  ear: [P, P, number, number];
}

/**
 * Heads in head heights: chin at y = 0, crown at y = 1, the middle of the head
 * at z = 0, facing +z. Realistic: eyes at 1/2, brow at 4/7, the bottom of the
 * nose at 2/7, the mouth a third of the way from nose to chin, five eye-widths
 * across, ears from the brow line to the bottom of the nose.
 */
const HEADS: Record<HeadStyle, HeadShape> = {
  realistic: {
    cranium: [[0, 0.6, -0.05], [0.33, 0.4, 0.42]],
    face: [[0, 0.42, 0.08], [0.315, 0.2, 0.28]],
    lowerFace: [[0, 0.25, 0.08], [0.27, 0.19, 0.26]],
    jaw: [[0.27, 0.24, -0.06], [0.09, 0.06, 0.23], 0.07],
    chin: [[0, 0.08, 0.27], 0.08],
    cheek: [[0.2, 0.4, 0.21], 0.075],
    brow: [[0, 0.585, 0.33], [0.19, 0.58, 0.28], 0.045],
    socket: [[0.135, 0.5, 0.38], 0.08],
    eye: [[0.135, 0.5, 0.275], 0.065],
    nose: [[0, 0.5, 0.36], [0, 0.33, 0.45], 0.03, 0.04],
    wing: [[0.045, 0.31, 0.39], 0.035],
    upperLip: [[0, 0.225, 0.35], [0.085, 0.215, 0.32], 0.026],
    lowerLip: [[0, 0.17, 0.335], [0.075, 0.18, 0.31], 0.029],
    mouth: [[0, 0.198, 0.39], [0.1, 0.2, 0.33], 0.011],
    ear: [[0.32, 0.43, -0.07], [0.035, 0.14, 0.075], 0.26, 0.045],
  },
  cartoon: {
    cranium: [[0, 0.6, -0.03], [0.42, 0.42, 0.44]],
    face: [[0, 0.36, 0.08], [0.34, 0.2, 0.3]],
    lowerFace: [[0, 0.24, 0.08], [0.3, 0.2, 0.28]],
    jaw: [[0.3, 0.25, -0.02], [0.1, 0.1, 0.2], 0.1],
    chin: [[0, 0.11, 0.2], 0.11],
    cheek: [[0.22, 0.3, 0.2], 0.12],
    brow: [[0, 0.56, 0.38], [0.2, 0.57, 0.33], 0.03],
    socket: [[0.17, 0.43, 0.42], 0.1],
    eye: [[0.17, 0.43, 0.3], 0.11],
    nose: [[0, 0.42, 0.4], [0, 0.33, 0.46], 0.02, 0.045],
    wing: [[0.035, 0.31, 0.42], 0.03],
    upperLip: [[0, 0.215, 0.4], [0.06, 0.21, 0.37], 0.02],
    lowerLip: [[0, 0.18, 0.39], [0.05, 0.185, 0.36], 0.022],
    mouth: [[0, 0.198, 0.43], [0.07, 0.2, 0.38], 0.01],
    ear: [[0.42, 0.42, -0.02], [0.04, 0.12, 0.09], 0.15, 0.05],
  },
};

interface Neck {
  /** Where the body is cut, in head heights below the chin (negative). */
  cut: number;
  /** Middle of the neck, z. */
  z: number;
  /** Radius of the body's neck at the cut. */
  r: number;
}

function headField(style: HeadStyle, neck: Neck) {
  const s = HEADS[style];
  const [earC, earR, tilt, bowl] = s.ear;
  const cos = Math.cos(tilt), sin = Math.sin(tilt);
  return (x: number, y: number, z: number): number => {
    const ax = Math.abs(x); // mirror-symmetric by construction
    let d = ellipsoid(ax, y, z, s.cranium[0], s.cranium[1]);
    d = smin(d, ellipsoid(ax, y, z, s.face[0], s.face[1]), 0.1);
    d = smin(d, ellipsoid(ax, y, z, s.lowerFace[0], s.lowerFace[1]), 0.1);
    d = smin(d, capsule(ax, y, z, s.jaw[0], s.jaw[1], s.jaw[2]), 0.1);
    d = smin(d, sphere(ax, y, z, s.chin[0], s.chin[1]), 0.06);
    d = smin(d, sphere(ax, y, z, s.cheek[0], s.cheek[1]), 0.08);
    d = smin(d, capsule(ax, y, z, s.brow[0], s.brow[1], s.brow[2]), 0.05);
    d = scut(d, sphere(ax, y, z, s.socket[0], s.socket[1]), 0.04);
    d = Math.min(d, sphere(ax, y, z, s.eye[0], s.eye[1]));
    let n = roundCone(ax, y, z, s.nose[0], s.nose[1], s.nose[2], s.nose[3]);
    n = smin(n, sphere(ax, y, z, s.wing[0], s.wing[1]), 0.03);
    d = smin(d, n, 0.04);
    d = smin(d, capsule(ax, y, z, s.upperLip[0], s.upperLip[1], s.upperLip[2]), 0.025);
    d = smin(d, capsule(ax, y, z, s.lowerLip[0], s.lowerLip[1], s.lowerLip[2]), 0.025);
    d = scut(d, capsule(ax, y, z, s.mouth[0], s.mouth[1], s.mouth[2]), 0.012);
    // The ear, tilted back, with a bowl in it.
    const dy = y - earC[1], dz = z - earC[2];
    let ear = ellipsoid(ax, dy * cos + dz * sin, -dy * sin + dz * cos, [earC[0], 0, 0], earR);
    ear = scut(ear, sphere(ax, y, z, [earC[0] + earR[0] * 0.9, earC[1] - 0.01, earC[2] + 0.01], bowl), 0.02);
    d = smin(d, ear, 0.03);
    // The neck: as wide as the body's at the cut, narrowing below it so it sinks into the body.
    const top = [0, 0.25, neck.z - 0.02];
    const cut = [0, neck.cut, neck.z];
    const nk = Math.min(capsule(ax, y, z, cut, top, neck.r * 1.03), roundCone(ax, y, z, [0, neck.cut - 0.3, neck.z], cut, neck.r * 0.8, neck.r * 1.03));
    return smin(d, nk, 0.1);
  };
}

// ---- hand -----------------------------------------------------------------

/**
 * A left hand in hand lengths: the wrist at the origin, the fingers along +x,
 * the back of the hand up (+y), the thumb to the front (+z), as a figure in a
 * T-pose holds it. The middle finger's tip is at about x = 1.
 */
function handField(style: HandStyle, wristR: number) {
  const curl = style === 'relaxed' ? 0.28 : 0.05;
  const spread = style === 'open' ? 1.8 : 1;
  const fingers = [
    { z: 0.17, x: 0.46, len: 0.43, a: 0.07, r: 1 },
    { z: 0.057, x: 0.48, len: 0.5, a: 0.02, r: 1 },
    { z: -0.057, x: 0.465, len: 0.47, a: -0.05, r: 0.95 },
    { z: -0.168, x: 0.43, len: 0.37, a: -0.12, r: 0.86 },
  ];
  const SEG = [0.45, 0.3, 0.25];
  const RAD = [0.04, 0.036, 0.032];
  // Each finger: four points (knuckle, two joints, tip) and their radii.
  const chains = fingers.map((f) => {
    const pts: number[][] = [[f.x, 0.005, f.z]];
    const a = f.a * spread;
    for (let i = 0; i < 3; i++) {
      const c = curl * (0.5 + i);
      const prev = pts[i];
      const l = f.len * SEG[i];
      pts.push([prev[0] + l * Math.cos(a) * Math.cos(c), prev[1] - l * Math.sin(c), prev[2] + l * Math.sin(a) * Math.cos(c)]);
    }
    return { pts, r: [...RAD, RAD[2] * 0.9].map((v) => v * f.r) };
  });
  const thumb = style === 'relaxed'
    ? [[0.08, -0.03, 0.16], [0.27, -0.06, 0.29], [0.39, -0.09, 0.35], [0.48, -0.12, 0.37]]
    : [[0.08, -0.02, 0.17], [0.25, -0.03, 0.33], [0.34, -0.04, 0.45], [0.41, -0.045, 0.54]];
  const thumbR = [0.06, 0.05, 0.045, 0.039];
  return (x: number, y: number, z: number): number => {
    let palm = roundBox(x, y, z, [0.25, 0, 0], [0.21, 0.045, 0.2], 0.035);
    palm = smin(palm, ellipsoid(x, y, z, [0.17, -0.05, 0.13], [0.13, 0.06, 0.09]), 0.04); // thumb muscle
    palm = smin(palm, ellipsoid(x, y, z, [0.22, -0.035, -0.15], [0.15, 0.05, 0.06]), 0.04); // little-finger side
    let fd = Infinity;
    for (const c of chains) {
      for (let i = 0; i < 3; i++) fd = Math.min(fd, roundCone(x, y, z, c.pts[i], c.pts[i + 1], c.r[i], c.r[i + 1]));
    }
    let d = smin(palm, fd, 0.035);
    let td = Infinity;
    for (let i = 0; i < 3; i++) td = Math.min(td, roundCone(x, y, z, thumb[i], thumb[i + 1], thumbR[i], thumbR[i + 1]));
    d = smin(d, td, 0.05);
    // The wrist: as wide as the arm at the cut, narrowing into the forearm.
    const wrist = Math.min(
      capsule(x, y, z, [0, 0, 0], [0.08, 0, 0], wristR * 1.03),
      roundCone(x, y, z, [-0.32, 0, 0], [0, 0, 0], wristR * 0.8, wristR * 1.03),
    );
    return smin(d, wrist, 0.12);
  };
}

// ---- foot -----------------------------------------------------------------

/**
 * A foot, in foot lengths: the cut across the shin at the origin, the sole at
 * y = -ankleHeight, toes towards +z, +x to the outside (little toe). `up` is
 * the leg's direction up into the body; legR the shin's radius at the cut.
 */
function footField(style: FootStyle, legR: number, ankleHeight: number, up: Vec3) {
  const y0 = -ankleHeight;
  const ar = Math.max(0.12, 0.75 * legR);
  const ankle: P = [0, y0 + 0.28, -0.03];
  const stubTop: P = [up[0] * 0.22, up[1] * 0.22, up[2] * 0.22];
  const stubLow: P = [-up[0] * 0.05, -up[1] * 0.05, -up[2] * 0.05];
  const toeX = [-0.035, 0.04, 0.105, 0.162];
  const toeTip = [0.74, 0.7, 0.655, 0.6];
  const toeR = [0.045, 0.042, 0.038, 0.034];
  return (x: number, y: number, z: number) => {
    // The leg reaching up into the shin hides the join.
    const stub = Math.min(capsule(x, y, z, [0, 0, 0], stubLow, legR * 1.03), roundCone(x, y, z, stubTop, [0, 0, 0], legR * 0.7, legR * 1.03));
    let d: number;
    if (style === 'bare') {
      const leg = roundCone(x, y, z, [0, 0, 0], ankle, legR * 1.0, ar);
      let foot = ellipsoid(x, y, z, [0, y0 + 0.1, -0.13], [0.12, 0.105, 0.12]);
      foot = smin(foot, ellipsoid(x, y, z, [0.005, y0 + 0.1, 0.16], [0.16, 0.1, 0.3]), 0.08);
      foot = smin(foot, ellipsoid(x, y, z, [-0.015, y0 + 0.07, 0.48], [0.2, 0.075, 0.14]), 0.08);
      foot = smin(foot, capsule(x, y, z, [0, y0 + 0.26, 0.0], [-0.04, y0 + 0.11, 0.44], 0.08), 0.1);
      // Ankle bones: the inside one higher and further forward.
      foot = smin(foot, sphere(x, y, z, [ar * 0.85, y0 + 0.23, -0.05], 0.045), 0.04);
      foot = smin(foot, sphere(x, y, z, [-ar * 0.85, y0 + 0.28, -0.02], 0.045), 0.04);
      // Toes: the big toe on the inside, the others shorter towards the outside.
      let toes = capsule(x, y, z, [-0.12, y0 + 0.07, 0.52], [-0.125, y0 + 0.06, 0.76 - 0.062], 0.062);
      for (let i = 0; i < 4; i++) {
        toes = Math.min(toes, capsule(x, y, z, [toeX[i], y0 + 0.06, 0.52], [toeX[i] + 0.012 * i, y0 + toeR[i], toeTip[i] - toeR[i]], toeR[i]));
      }
      foot = smin(foot, toes, 0.05);
      // The arch: the inside of the sole lifts off the ground.
      foot = scut(foot, ellipsoid(x, y, z, [-0.2, y0 - 0.01, 0.17], [0.1, 0.06, 0.2]), 0.05);
      d = smin(foot, leg, 0.1);
    } else {
      const shaft = roundCone(x, y, z, [up[0] * 0.14, up[1] * 0.14, up[2] * 0.14], [0, y0 + 0.2, -0.03], legR * 1.14, Math.max(ar * 1.15, legR * 1.0));
      let boot = ellipsoid(x, y, z, [0, y0 + 0.14, -0.12], [0.13, 0.13, 0.14]);
      boot = smin(boot, ellipsoid(x, y, z, [-0.01, y0 + 0.11, 0.28], [0.165, 0.1, 0.38]), 0.1);
      boot = smin(boot, ellipsoid(x, y, z, [-0.025, y0 + 0.09, 0.6], [0.16, 0.085, 0.17]), 0.06);
      boot = smin(boot, shaft, 0.1);
      // The sole and heel: a slab under the boot, a little wider, with a crease where they meet.
      const slabY = y0 + 0.03;
      const outline = ellipsoid(x, slabY, z, [-0.015, slabY, 0.26], [0.19, 1, 0.53]);
      const sole = -smin(-outline, -(Math.abs(y - slabY) - 0.03), 0.015);
      const heel = roundBox(x, y, z, [0, y0 + 0.05, -0.14], [0.12, 0.05, 0.12], 0.02);
      d = Math.min(boot, sole, heel);
    }
    // A flat sole to stand on.
    d = -smin(-d, -(y0 - y), 0.012);
    return Math.min(d, stub);
  };
}

// ---- torso ----------------------------------------------------------------

/** A torso's openings in its own units (metres on a 1.75 m figure, hips at y 0.9). */
interface TorsoFrame {
  neck: Opening & { r: number };
  arm: Opening & { r: number };
  leg: Opening & { r: number };
}

function torsoField(style: TorsoStyle, f: TorsoFrame) {
  const m = style === 'masculine';
  const a = f.arm, l = f.leg, n = f.neck;
  const stub = (o: Opening & { r: number }, x: number, y: number, z: number) =>
    Math.min(
      capsule(x, y, z, o.at, [o.at[0] - o.dir[0] * 0.02, o.at[1] - o.dir[1] * 0.02, o.at[2] - o.dir[2] * 0.02], o.r * 1.03),
      roundCone(x, y, z, o.at, [o.at[0] + o.dir[0] * 0.07, o.at[1] + o.dir[1] * 0.07, o.at[2] + o.dir[2] * 0.07], o.r * 1.03, o.r * 0.8),
    );
  const shoulder: P = [a.root[0] + 0.01, a.at[1] - 0.005, a.at[2]];
  return (x0: number, y: number, z: number) => {
    const x = Math.abs(x0);
    let d: number;
    if (m) {
      d = ellipsoid(x, y, z, [0, 1.235, -0.005], [0.165, 0.185, 0.105]);
      d = smin(d, ellipsoid(x, y, z, [0, 1.04, 0], [0.135, 0.15, 0.09]), 0.08);
      d = smin(d, ellipsoid(x, y, z, [0, 0.92, -0.01], [0.145, 0.1, 0.1]), 0.08);
      d = smin(d, ellipsoid(x, y, z, [0.11, 1.24, -0.03], [0.075, 0.12, 0.07]), 0.06);
      d = smin(d, ellipsoid(x, y, z, [0.065, 1.255, 0.045], [0.09, 0.06, 0.05]), 0.06);
      d = smin(d, ellipsoid(x, y, z, [0.07, 0.885, -0.05], [0.072, 0.08, 0.062]), 0.04);
      d = smin(d, capsule(x, y, z, [0.04, 1.405, -0.03], [shoulder[0] * 0.9, shoulder[1] + 0.005, shoulder[2] - 0.02], 0.035), 0.05);
      d = smin(d, sphere(x, y, z, shoulder, 0.055), 0.05);
    } else {
      d = ellipsoid(x, y, z, [0, 1.21, -0.005], [0.135, 0.18, 0.1]);
      d = smin(d, ellipsoid(x, y, z, [0, 1.04, 0.0], [0.105, 0.14, 0.085]), 0.08);
      d = smin(d, ellipsoid(x, y, z, [0, 0.915, -0.01], [0.17, 0.11, 0.105]), 0.08);
      d = smin(d, ellipsoid(x, y, z, [0.068, 1.2, 0.062], [0.065, 0.06, 0.055]), 0.03);
      d = smin(d, ellipsoid(x, y, z, [0.072, 0.875, -0.05], [0.08, 0.085, 0.07]), 0.05);
      d = smin(d, capsule(x, y, z, [0.04, 1.405, -0.03], [shoulder[0] * 0.9, shoulder[1] + 0.005, shoulder[2] - 0.02], 0.028), 0.05);
      d = smin(d, sphere(x, y, z, shoulder, 0.048), 0.05);
    }
    // Shoulder blades.
    d = smin(d, ellipsoid(x, y, z, [0.07, 1.27, -0.075], [0.055, 0.07, 0.035]), 0.03);
    // The limbs and neck reaching to the cuts.
    d = smin(d, capsule(x, y, z, shoulder, a.at, a.r), 0.05);
    d = smin(d, capsule(x, y, z, l.root, l.at, l.r), 0.07);
    d = smin(d, capsule(x, y, z, n.root, n.at, n.r), 0.05);
    // Collarbones.
    d = smin(d, capsule(x, y, z, [0.025, n.root[1] - 0.025, 0.06], [shoulder[0] - 0.03, shoulder[1] - 0.005, 0.025], 0.013), 0.02);
    // A groove down the back and a navel.
    d = scut(d, capsule(x, y, z, [0, 1.02, m ? -0.1 : -0.09], [0, 1.3, -0.112], 0.011), 0.02);
    d = scut(d, sphere(x, y, z, [0, 1.0, m ? 0.104 : 0.087], 0.011), 0.012);
    return Math.min(d, stub(a, x, y, z), stub(l, x, y, z), stub(n, x, y, z));
  };
}

// ---- arms and legs ---------------------------------------------------------

/**
 * An arm or a leg, in metres on a 1.75 m figure, along its own axis: u from the
 * cut at the shoulder or hip (0) to the cut at the wrist or ankle (L), the
 * elbow or knee at u = bend. Round it, a = to the front and b = down (arm) or
 * to the inside (leg). The ends are round and as wide as the model there (r0,
 * r1), so they meet it without a step; between them the shape follows the
 * muscles. A short stub reaches past each end into the body, the hand or the foot.
 */
interface LimbFrame {
  L: number;
  bend: number;
  /** The body's outline at the shoulder or hip cut: its radius in each of RIM_BINS directions round the limb. */
  r0: number[];
  r1: number;
  /** Where what is left of the body begins, before the root (<= 0) and past the end (>= L): the stubs reach that far at full width. */
  in0: number;
  in1: number;
}

const RIM_BINS = 24;

/** A radius per direction round the limb, read from bins (angle 0 = to the front). */
function binRadius(bins: number[], th: number): number {
  const x = ((th / (2 * Math.PI)) * bins.length + bins.length) % bins.length;
  const i = Math.floor(x), t = x - i;
  return bins[i] * (1 - t) + bins[(i + 1) % bins.length] * t;
}

/** A muscle: a bulge along the limb (u, width su) on one side of it (angle th, spread w), in degrees. */
type Lobe = [amp: number, uc: number, su: number, th: number, w: number];

const RAD = Math.PI / 180;

/** A smooth curve through (u, r) points. */
function profile(pts: [number, number][]) {
  return (u: number): number => {
    if (u <= pts[0][0]) return pts[0][1];
    const n = pts.length - 1;
    if (u >= pts[n][0]) return pts[n][1];
    let i = 0;
    while (u > pts[i + 1][0]) i++;
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
    const t = (u - p1[0]) / (p2[0] - p1[0]);
    // Catmull-Rom on the radii, with slopes scaled to the uneven spacing.
    const m1 = ((p2[1] - p0[1]) / (p2[0] - p0[0] || 1)) * (p2[0] - p1[0]);
    const m2 = ((p3[1] - p1[1]) / (p3[0] - p1[0] || 1)) * (p2[0] - p1[0]);
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
  };
}

const smooth01 = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** The limb's own radii along it (shoulder or hip, upper, above the bend, bend, below it, lower, wrist or ankle), in metres on a 1.75 m figure. */
const LIMB_RADII: Record<'arm' | 'leg', Record<LimbStyle, number[]>> = {
  arm: { strong: [0.05, 0.046, 0.041, 0.039, 0.041, 0.034, 0.029], lean: [0.045, 0.041, 0.036, 0.034, 0.036, 0.03, 0.026] },
  leg: { strong: [0.094, 0.08, 0.06, 0.053, 0.056, 0.044, 0.038], lean: [0.086, 0.072, 0.054, 0.048, 0.05, 0.04, 0.035] },
};

function limbField(kind: 'arm' | 'leg', style: LimbStyle, f: LimbFrame) {
  const { L, bend: E, r1 } = f;
  const F = L - E;
  const big = style === 'strong';
  const m = big ? 1 : 0.55;
  let nominal: [number, number][], lobes: Lobe[], flat: number;
  const r = LIMB_RADII[kind][style];
  if (kind === 'arm') {
    nominal = [[0, r[0]], [0.5 * E, r[1]], [0.88 * E, r[2]], [E, r[3]], [E + 0.22 * F, r[4]], [E + 0.6 * F, r[5]], [L, r[6]]];
    lobes = [
      [0.008, 0.02 * E, 0.35 * E, -90, 125], // the shoulder cap (deltoid), on top
      [0.008, 0.52 * E, 0.26 * E, 0, 70], // biceps, in front
      [0.007, 0.38 * E, 0.32 * E, -165, 80], // triceps, behind
      [0.004, E + 0.005, 0.022, 180, 40], // the point of the elbow
      [0.007, E + 0.18 * F, 0.2 * F, -60, 85], // the forearm's top (brachioradialis)
      [0.005, E + 0.26 * F, 0.22 * F, 115, 75], // the forearm's underside
    ];
    flat = 0.16; // the wrist: wider front to back than up and down
  } else {
    nominal = [[0, r[0]], [0.45 * E, r[1]], [0.86 * E, r[2]], [E, r[3]], [E + 0.25 * F, r[4]], [E + 0.62 * F, r[5]], [L, r[6]]];
    lobes = [
      [0.012, 0.45 * E, 0.3 * E, -20, 100], // the front of the thigh (quadriceps)
      [0.011, 0.86 * E, 0.1 * E, 60, 60], // the teardrop above the knee, on the inside
      [0.008, 0.4 * E, 0.3 * E, 180, 80], // hamstrings, behind
      [0.008, 0.08 * E, 0.25 * E, 110, 60], // the inner thigh
      [0.007, E - 0.004, 0.02, 0, 45], // kneecap
      [0.014, E + 0.29 * F, 0.15 * F, 150, 60], // calf, inner head: lower and bigger
      [0.011, E + 0.22 * F, 0.13 * F, -150, 55], // calf, outer head: higher
      [0.004, E + 0.25 * F, 0.2 * F, -30, 45], // the muscle beside the shin bone
      [-0.004, E + 0.5 * F, 0.35 * F, 10, 30], // the flat of the shin
    ];
    flat = 0;
  }
  const nom = profile(nominal);
  const { r0, in0, in1 } = f;
  const n0 = nom(0), n1 = nom(L);
  const fadeIn = 0.4 * E, fadeOut = (kind === 'arm' ? 0.45 : 0.4) * F;
  const base = (u: number, root: number) => nom(u) + (root - n0) * (1 - smooth01(0, fadeIn, u)) + (r1 - n1) * smooth01(L - fadeOut, L, u);
  const coses = lobes.map((l) => Math.cos(l[4] * RAD));
  // The stubs: full width as far as the body, the hand or the foot begins, then narrowing.
  const s0 = (kind === 'arm' ? 0.06 : 0.07) - in0, s1 = (kind === 'arm' ? 0.025 : 0.05) + (in1 - L);
  const full0 = in0 - 0.006, full1 = in1 + 0.006;
  const tipEnd = kind === 'arm' ? 0.5 : 0.8;
  return (u: number, a: number, b: number): number => {
    const rho = Math.hypot(a, b);
    let R: number;
    const th = Math.atan2(b, a);
    const root = binRadius(r0, th);
    if (u <= 0) R = root * (1 - 0.2 * smooth01(full0, -s0, u));
    else if (u >= L) R = r1 * (1 - (1 - tipEnd) * smooth01(full1, L + s1, u));
    else {
      let bump = 0;
      for (let i = 0; i < lobes.length; i++) {
        const [amp, uc, su, thc, ] = lobes[i];
        const c = Math.cos(th - thc * RAD);
        if (c <= coses[i]) continue;
        const ang = (c - coses[i]) / (1 - coses[i]);
        const along = (u - uc) / su;
        bump += amp * m * ang * ang * Math.exp(-along * along);
      }
      const ends = smooth01(0, 0.05, u) * smooth01(L, L - 0.04, u);
      const wrist = flat * Math.cos(2 * th) * Math.exp(-(((u - (L - 0.12 * F)) / (0.12 * F)) ** 2)) * smooth01(L, L - 0.03, u);
      R = base(u, root) * (1 + wrist) + bump * ends;
    }
    return Math.max(rho - R, -s0 - u, u - L - s1);
  };
}

/** Mesh a field inside a box (any box: the grid is moved to sit around it). */
function meshField(field: (x: number, y: number, z: number) => number, min: Vec3, max: Vec3, cell: number, symmetric: boolean): RawMesh {
  const ox = symmetric ? 0 : (min[0] + max[0]) / 2, oz = (min[2] + max[2]) / 2;
  const raw = surfaceNets((x, y, z) => field(x + ox, y, z + oz), [min[0] - ox, min[1], min[2] - oz], [max[0] - ox, max[1], max[2] - oz], cell, symmetric);
  const p = raw.positions;
  for (let i = 0; i < p.length; i += 3) {
    p[i] += ox;
    p[i + 2] += oz;
  }
  return raw;
}

// ---- where parts go -------------------------------------------------------

export interface HeadSlot {
  chin: number;
  height: number;
  z: number;
  cutY: number;
  /** Which points of the model belong to the old head. */
  inSlot: (p: Float32Array, v: number) => boolean;
}

/** Where a head goes: the figure's head, found from the Head bone or the neck. */
export function headSlot(mesh: SculptMesh, rig: Rig | null, head: Uint8Array | null = null): HeadSlot {
  const f = headFrame(mesh, rig, head);
  if (f.source === 'whole') throw new PartError('A head goes on a figure with a neck. Start from New shape → Figure.');
  const height = f.crown - f.chin;
  let cutY = f.chin - 0.12 * height;
  const reach = Math.max(f.width, 0.7 * height) * 0.9;
  if (head) {
    // A head put on before: the new one joins the body where that one did (the top of the body's neck
    // under it). Lower down, the shoulders would be taken for the neck.
    const p = mesh.positions, zc = (f.front + f.back) / 2;
    let top = -Infinity;
    for (let v = 0; v < Math.min(mesh.vertexCount, head.length); v++) {
      if (head[v]) continue;
      const y = p[v * 3 + 1];
      if (y < f.chin && Math.abs(p[v * 3] - f.x) < 0.45 * height && Math.abs(p[v * 3 + 2] - zc) < 0.45 * height) top = Math.max(top, y);
    }
    if (top > f.chin - 0.4 * height && Math.abs(top - cutY) > 0.02 * height) cutY = top;
  }
  return {
    chin: f.chin,
    height,
    z: (f.front + f.back) / 2,
    cutY,
    inSlot: (p, v) => p[v * 3 + 1] > cutY && Math.abs(p[v * 3]) < reach,
  };
}

/** Where a hand or a foot goes: the cut across the wrist or the ankle. */
export interface HandSlot {
  /** The middle of the cut (wrist, or the shin just above the ankle). */
  wrist: Vec3;
  /** Along the limb, away from the body (towards the fingers, down to the foot). */
  dir: Vec3;
  /** Hand length (wrist to the tip of the middle finger), or foot length. */
  length: number;
  side: 'left' | 'right';
  inSlot: (p: Float32Array, v: number) => boolean;
}

const norm = (v: number[]): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

function limbSlotFrom(wrist: Vec3, dir: Vec3, length: number, side: 'left' | 'right'): HandSlot {
  const s = side === 'left' ? 1 : -1;
  const reach = length * 1.6;
  return {
    wrist, dir, length, side,
    inSlot: (p, v) => {
      const x = p[v * 3] - wrist[0], y = p[v * 3 + 1] - wrist[1], z = p[v * 3 + 2] - wrist[2];
      return p[v * 3] * s > 0 && x * dir[0] + y * dir[1] + z * dir[2] > 0 && x * x + y * y + z * z < reach * reach;
    },
  };
}

/** Where a hand goes: at the wrist, from the arm bones, or (no bones) at the end of a T-pose arm. */
export function handSlot(mesh: SculptMesh, rig: Rig | null, side: 'left' | 'right'): HandSlot {
  const box = mesh.bounds();
  const height = box.max.y - box.min.y;
  const k = height / 1.75;
  const length = 0.107 * height;
  const s = side === 'left' ? 1 : -1;
  const p = mesh.positions, V = mesh.vertexCount;
  const prefix = side === 'left' ? 'Left' : 'Right';
  const hand = rig && rig.template === 'human' ? boneIndex(rig, `${prefix}Hand`) : -1;
  const lower = rig && rig.template === 'human' ? boneIndex(rig, `${prefix}LowerArm`) : -1;
  let wrist: Vec3, dir: Vec3;
  if (hand >= 0 && lower >= 0) {
    wrist = jointOf(rig!, hand);
    const e = jointOf(rig!, lower);
    dir = norm([wrist[0] - e[0], wrist[1] - e[1], wrist[2] - e[2]]);
  } else {
    if (headFrame(mesh, null).source === 'whole') throw new PartError('Hands go on a figure: start from New shape → Figure, or add bones (Bones → Human).');
    let tip = 0;
    for (let v = 0; v < V; v++) tip = Math.max(tip, p[v * 3] * s);
    if (tip < 0.3 * height) {
      throw new PartError('Clay cannot find the hands. Hold the arms out (a T-pose), or add bones first: Bones → Human.');
    }
    wrist = [s * (tip - 0.12 * k), 0, 0];
    dir = [s, 0, 0];
    // The arm's height and depth at the wrist.
    let n = 0, cy = 0, cz = 0;
    for (let v = 0; v < V; v++) {
      const ax = p[v * 3] * s;
      if (ax > tip - 0.15 * k && ax < tip - 0.12 * k) { cy += p[v * 3 + 1]; cz += p[v * 3 + 2]; n++; }
    }
    if (!n) throw new PartError('Clay cannot find the wrist. Add bones first: Bones → Human.');
    wrist[1] = cy / n;
    wrist[2] = cz / n;
  }
  // Centre the wrist on the arm itself (bones may sit a little off it).
  let n = 0;
  const c = [0, 0, 0];
  for (let v = 0; v < V; v++) {
    const x = p[v * 3] - wrist[0], y = p[v * 3 + 1] - wrist[1], z = p[v * 3 + 2] - wrist[2];
    const t = x * dir[0] + y * dir[1] + z * dir[2];
    if (p[v * 3] * s > 0 && Math.abs(t) < 0.012 * k && x * x + y * y + z * z < (0.09 * k) ** 2) {
      c[0] += p[v * 3]; c[1] += p[v * 3 + 1]; c[2] += p[v * 3 + 2]; n++;
    }
  }
  if (n) wrist = [c[0] / n, c[1] / n, c[2] / n];
  return limbSlotFrom(wrist, dir, length, side);
}

/** A hand's or foot's slot at a place remembered from the last one put on there. */
export function endSlotAt(mesh: SculptMesh, kind: 'hand' | 'foot', at: Vec3, dir: Vec3, side: 'left' | 'right'): HandSlot {
  const box = mesh.bounds();
  const height = box.max.y - box.min.y;
  return limbSlotFrom(at, dir, (kind === 'hand' ? 0.107 : 0.15) * height, side);
}

/** The same slot on the other side of the body (exactly mirrored, so mirrored sculpting stays exact). */
export function mirrorSlot(slot: HandSlot): HandSlot {
  return limbSlotFrom([-slot.wrist[0], slot.wrist[1], slot.wrist[2]], [-slot.dir[0], slot.dir[1], slot.dir[2]], slot.length, slot.side === 'left' ? 'right' : 'left');
}

/** The figure's joints: from its own bones, or (no bones) from a human skeleton fitted to it for the moment. */
function humanJoints(mesh: SculptMesh, rig: Rig | null, what: string): (name: string) => Vec3 {
  let r = rig && rig.template === 'human' ? rig : null;
  if (!r) {
    if (headFrame(mesh, null).source === 'whole') throw new PartError(`${what} on a figure: start from New shape → Figure, or add bones (Bones → Human).`);
    r = fitJoints(mesh, makeRig('human', mesh.bounds()));
  }
  const rr = r;
  return (name) => {
    const b = boneIndex(rr, name);
    if (b < 0) throw new PartError(`The bones have no ${name}. Use the Human bones (Bones → Human).`);
    return jointOf(rr, b);
  };
}

/** Where a foot goes: across the shin just above the ankle, from the leg bones (or a skeleton fitted for the moment). */
export function footSlot(mesh: SculptMesh, rig: Rig | null, side: 'left' | 'right'): HandSlot {
  const box = mesh.bounds();
  const height = box.max.y - box.min.y;
  const k = height / 1.75;
  const joint = humanJoints(mesh, rig, 'Feet go');
  const prefix = side === 'left' ? 'Left' : 'Right';
  const ankle = joint(`${prefix}Foot`), knee = joint(`${prefix}LowerLeg`);
  const dir = norm([ankle[0] - knee[0], ankle[1] - knee[1], ankle[2] - knee[2]]);
  if (dir[1] > -0.7) throw new PartError('Clay cannot find the feet: the legs should stand straight down. Check the bones (Bones → Fit to body).');
  let cut: Vec3 = [ankle[0] - dir[0] * 0.1 * k, ankle[1] - dir[1] * 0.1 * k, ankle[2] - dir[2] * 0.1 * k];
  // Centre the cut on the leg itself.
  const p = mesh.positions, V = mesh.vertexCount, s = side === 'left' ? 1 : -1;
  let n = 0;
  const c = [0, 0, 0];
  for (let v = 0; v < V; v++) {
    const x = p[v * 3] - cut[0], y = p[v * 3 + 1] - cut[1], z = p[v * 3 + 2] - cut[2];
    const t = x * dir[0] + y * dir[1] + z * dir[2];
    if (p[v * 3] * s > 0 && Math.abs(t) < 0.012 * k && x * x + y * y + z * z < (0.12 * k) ** 2) {
      c[0] += p[v * 3]; c[1] += p[v * 3 + 1]; c[2] += p[v * 3 + 2]; n++;
    }
  }
  if (!n) throw new PartError('Clay cannot find the ankle to put the foot on.');
  cut = [c[0] / n, c[1] / n, c[2] / n];
  return limbSlotFrom(cut, dir, 0.15 * height, side);
}

/** One opening of the torso: where an arm, a leg or the neck goes on. */
export interface Opening {
  /** The middle of the cut. */
  at: Vec3;
  /** Out of the torso, along the limb. */
  dir: Vec3;
  /** Where the limb starts inside the torso (shoulder, hip, base of the neck). */
  root: Vec3;
}

export interface TorsoSlot {
  /** Base of the neck and hip joints' height, and the torso's middle (front to back). */
  neckY: number;
  /** The neck's radius where it is cut. */
  neckR: number;
  hipY: number;
  z: number;
  neck: Opening;
  /** Left side; the right side is its mirror image. */
  arm: Opening;
  leg: Opening;
  inSlot: (p: Float32Array, v: number) => boolean;
}

/** Of a piece of the model, the share a piece must have in the torso to count as an earlier torso (the body itself is about 40% torso). */
export const TORSO_SHARE = 0.75;

/** Where a torso goes: everything between the neck, the shoulders and the hips. */
export function torsoSlot(mesh: SculptMesh, rig: Rig | null, anchors?: ReadonlyMap<string, [Vec3, Vec3]>): TorsoSlot {
  const box = mesh.bounds();
  const k = (box.max.y - box.min.y) / 1.75;
  const joint = humanJoints(mesh, rig, 'A torso goes');
  const neckJ = joint('Neck'), headJ = joint('Head');
  const ua = joint('LeftUpperArm'), la = joint('LeftLowerArm');
  const ul = joint('LeftUpperLeg'), ll = joint('LeftLowerLeg');
  const armDir = norm([la[0] - ua[0], la[1] - ua[1], la[2] - ua[2]]);
  const legDir = norm([ll[0] - ul[0], ll[1] - ul[1], ll[2] - ul[2]]);
  if (armDir[0] < 0.7) throw new PartError('A torso goes on a figure with its arms held out (a T-pose), as the Figure starts.');
  if (legDir[1] > -0.7) throw new PartError('A torso goes on a figure standing with its legs straight down, as the Figure starts.');
  const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  // Where arms and legs were put on before, if any, so the openings meet them.
  const armHere = anchors?.get('left_shoulder')?.[0], legHere = anchors?.get('left_hip')?.[0];
  const armAt = armHere ?? lerp(ua, la, 0.3), legAt = legHere ?? lerp(ul, ll, 0.3);
  const p = mesh.positions, V = mesh.vertexCount;
  const beyond = (x: number, y: number, z: number) =>
    (x - armAt[0]) * armDir[0] + (y - armAt[1]) * armDir[1] + (z - armAt[2]) * armDir[2] > 0 ||
    (x - legAt[0]) * legDir[0] + (y - legAt[1]) * legDir[1] + (z - legAt[2]) * legDir[2] > 0;
  // The torso's middle, front to back.
  let n = 0, zc = 0;
  for (let v = 0; v < V; v++) {
    const y = p[v * 3 + 1];
    if (y > ul[1] && y < neckJ[1] && !beyond(Math.abs(p[v * 3]), y, p[v * 3 + 2])) { zc += p[v * 3 + 2]; n++; }
  }
  zc = n ? zc / n : neckJ[2];
  // Cut the neck where it is narrowest, between its base and the head joint.
  let neckCut = neckJ[1] + 0.5 * (headJ[1] - neckJ[1]), neckZ = zc, neckR = Infinity;
  for (let i = 0; i <= 12; i++) {
    const y0 = neckJ[1] + (headJ[1] - neckJ[1]) * (0.15 + (0.7 * i) / 12);
    let m = 0, sz = 0;
    for (let v = 0; v < V; v++) {
      const x = p[v * 3], z = p[v * 3 + 2] - zc;
      if (Math.abs(p[v * 3 + 1] - y0) < 0.006 * k && x * x + z * z < (0.1 * k) ** 2) { sz += p[v * 3 + 2]; m++; }
    }
    if (!m) continue;
    const cz = sz / m;
    let r = 0;
    for (let v = 0; v < V; v++) {
      const x = p[v * 3], z = p[v * 3 + 2] - cz;
      if (Math.abs(p[v * 3 + 1] - y0) < 0.006 * k && x * x + (p[v * 3 + 2] - zc) ** 2 < (0.1 * k) ** 2) r = Math.max(r, Math.hypot(x, z));
    }
    if (r < neckR) { neckR = r; neckCut = y0; neckZ = cz; }
  }
  if (!Number.isFinite(neckR)) throw new PartError('Clay cannot find the neck. Add bones first: Bones → Human.');
  const inSlot = (q: Float32Array, v: number) => {
    const x = Math.abs(q[v * 3]), y = q[v * 3 + 1], z = q[v * 3 + 2];
    return y < neckCut && !beyond(x, y, z);
  };
  // Centre each limb's opening on the limb itself (bones may sit off it).
  const centre = (at: Vec3, dir: Vec3, reach: number): Vec3 => {
    const c = [0, 0, 0];
    let m = 0;
    for (let v = 0; v < V; v++) {
      if (p[v * 3] <= 0) continue;
      const x = p[v * 3] - at[0], y = p[v * 3 + 1] - at[1], z = p[v * 3 + 2] - at[2];
      const t = x * dir[0] + y * dir[1] + z * dir[2];
      if (t >= 0 && t < 0.015 * k && x * x + y * y + z * z - t * t < reach * reach) {
        c[0] += p[v * 3]; c[1] += p[v * 3 + 1]; c[2] += p[v * 3 + 2]; m++;
      }
    }
    if (!m) throw new PartError('Clay cannot find where the arms and legs join the torso. Add bones first: Bones → Human.');
    return [c[0] / m, c[1] / m, c[2] / m];
  };
  const neckAt: Vec3 = [0, neckCut, neckZ];
  const arm = armHere ?? centre(armAt, armDir, 0.1 * k);
  const leg = legHere ?? centre(legAt, legDir, 0.14 * k);
  return {
    neckY: neckJ[1], hipY: ul[1], z: zc, neckR,
    neck: { at: neckAt, dir: [0, 1, 0], root: [0, neckJ[1] - 0.05 * k, neckAt[2]] },
    arm: { at: arm, dir: armDir, root: [ua[0], arm[1], arm[2]] },
    leg: { at: leg, dir: legDir, root: [ul[0], ul[1], leg[2]] },
    inSlot,
  };
}

/** Where an arm or a leg goes: from the cut at the shoulder or hip to the cut at the wrist or ankle. */
export interface LimbSlot {
  kind: 'arm' | 'leg';
  /** The middle of the cut at the shoulder or hip, and of the cut at the wrist or ankle. */
  root: Vec3;
  end: Vec3;
  /** From root to end. */
  dir: Vec3;
  /** How far along the elbow or knee is, and the end. */
  bend: number;
  length: number;
  /** Size of the figure: 1 for a 1.75 m figure. */
  k: number;
  side: 'left' | 'right';
  inSlot: (p: Float32Array, v: number) => boolean;
}

function limbSlotOf(kind: 'arm' | 'leg', root: Vec3, end: Vec3, bendAt: Vec3, k: number, side: 'left' | 'right'): LimbSlot {
  const s = side === 'left' ? 1 : -1;
  const d = norm([end[0] - root[0], end[1] - root[1], end[2] - root[2]]);
  const length = (end[0] - root[0]) * d[0] + (end[1] - root[1]) * d[1] + (end[2] - root[2]) * d[2];
  const bend = (bendAt[0] - root[0]) * d[0] + (bendAt[1] - root[1]) * d[1] + (bendAt[2] - root[2]) * d[2];
  const reach = (kind === 'arm' ? 0.1 : 0.15) * k;
  return {
    kind, root, end, dir: d, bend, length, k, side,
    inSlot: (p, v) => {
      if (p[v * 3] * s <= 0) return false;
      const x = p[v * 3] - root[0], y = p[v * 3 + 1] - root[1], z = p[v * 3 + 2] - root[2];
      const t = x * d[0] + y * d[1] + z * d[2];
      return t > 0 && t < length && x * x + y * y + z * z - t * t < reach * reach;
    },
  };
}

/** Where an arm or a leg goes, from the bones (or a skeleton fitted for the moment): the left one; the right is its mirror image. */
export function limbSlot(mesh: SculptMesh, rig: Rig | null, kind: 'arm' | 'leg', side: 'left' | 'right', anchors?: ReadonlyMap<string, [Vec3, Vec3]>): LimbSlot {
  const box = mesh.bounds();
  const k = (box.max.y - box.min.y) / 1.75;
  const joint = humanJoints(mesh, rig, kind === 'arm' ? 'Arms go' : 'Legs go');
  const pre = side === 'left' ? 'Left' : 'Right';
  const s = side === 'left' ? 1 : -1;
  const a = joint(`${pre}${kind === 'arm' ? 'UpperArm' : 'UpperLeg'}`);
  const b = joint(`${pre}${kind === 'arm' ? 'LowerArm' : 'LowerLeg'}`);
  const c = joint(`${pre}${kind === 'arm' ? 'Hand' : 'Foot'}`);
  const along = norm([c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
  if (kind === 'arm' && along[0] * s < 0.7) throw new PartError('Arms go on a figure with its arms held out (a T-pose), as the Figure starts.');
  if (kind === 'leg' && along[1] > -0.7) throw new PartError('Legs go on a figure standing with its legs straight down, as the Figure starts.');
  // The same cuts as the torso, hands and feet use: 0.3 of the way down the upper arm or thigh,
  // and the wrist or just above the ankle.
  const lerp = (p: Vec3, q: Vec3, t: number): Vec3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  let root = lerp(a, b, 0.3);
  let end: Vec3 = c;
  if (kind === 'leg') {
    const down = norm([c[0] - b[0], c[1] - b[1], c[2] - b[2]]);
    end = [c[0] - down[0] * 0.1 * k, c[1] - down[1] * 0.1 * k, c[2] - down[2] * 0.1 * k];
  }
  // Centre each cut on the limb itself (bones may sit a little off it).
  const p = mesh.positions, V = mesh.vertexCount;
  const centre = (at: Vec3, reach: number): Vec3 => {
    const sum = [0, 0, 0];
    let n = 0;
    for (let v = 0; v < V; v++) {
      if (p[v * 3] * s <= 0) continue;
      const x = p[v * 3] - at[0], y = p[v * 3 + 1] - at[1], z = p[v * 3 + 2] - at[2];
      const t = x * along[0] + y * along[1] + z * along[2];
      if (Math.abs(t) < 0.012 * k && x * x + y * y + z * z - t * t < reach * reach) {
        sum[0] += p[v * 3]; sum[1] += p[v * 3 + 1]; sum[2] += p[v * 3 + 2]; n++;
      }
    }
    if (!n) throw new PartError(`Clay cannot find the ${kind === 'arm' ? 'arm' : 'leg'}. Add bones first: Bones → Human.`);
    return [sum[0] / n, sum[1] / n, sum[2] / n];
  };
  const reach = (kind === 'arm' ? 0.09 : 0.13) * k;
  // Where parts were put on before, if any; else on the limb itself.
  const rootAt = anchors?.get(`${side}_${kind === 'arm' ? 'shoulder' : 'hip'}`);
  const endAt = anchors?.get(`${side}_${kind === 'arm' ? 'wrist' : 'ankle'}`);
  root = rootAt ? rootAt[0] : centre(root, reach);
  end = endAt ? endAt[0] : centre(end, reach);
  return limbSlotOf(kind, root, end, b, k, side);
}

/** The places a part put on in this slot fixes, for the next part there. */
export function slotAnchors(slot: HeadSlot | HandSlot | TorsoSlot | LimbSlot): [string, [Vec3, Vec3]][] {
  if ('kind' in slot) {
    const [a, b] = slot.kind === 'arm' ? ['shoulder', 'wrist'] : ['hip', 'ankle'];
    return [[`${slot.side}_${a}`, [slot.root, slot.dir]], [`${slot.side}_${b}`, [slot.end, slot.dir]]];
  }
  if ('wrist' in slot) {
    // A hand points along the arm, a foot down the leg.
    return [[`${slot.side}_${slot.dir[1] < -0.7 ? 'ankle' : 'wrist'}`, [slot.wrist, slot.dir]]];
  }
  if ('arm' in slot) {
    const m = (q: Vec3): Vec3 => [-q[0], q[1], q[2]];
    return [
      ['left_shoulder', [slot.arm.at, slot.arm.dir]], ['right_shoulder', [m(slot.arm.at), m(slot.arm.dir)]],
      ['left_hip', [slot.leg.at, slot.leg.dir]], ['right_hip', [m(slot.leg.at), m(slot.leg.dir)]],
    ];
  }
  return [];
}

/** The same arm or leg slot on the other side (exactly mirrored). */
export function mirrorLimbSlot(slot: LimbSlot): LimbSlot {
  const m = (q: Vec3): Vec3 => [-q[0], q[1], q[2]];
  const bendAt: Vec3 = [slot.root[0] + slot.dir[0] * slot.bend, slot.root[1] + slot.dir[1] * slot.bend, slot.root[2] + slot.dir[2] * slot.bend];
  return limbSlotOf(slot.kind, m(slot.root), m(slot.end), m(bendAt), slot.k, slot.side === 'left' ? 'right' : 'left');
}

// ---- cutting the old part away -------------------------------------------

/** Connected pieces of a mesh: a piece number per vertex. */
export function pieces(index: Uint32Array, V: number): Int32Array {
  const parent = new Int32Array(V);
  for (let v = 0; v < V; v++) parent[v] = v;
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = find(index[t]);
    parent[find(index[t + 1])] = a;
    parent[find(index[t + 2])] = a;
  }
  const out = new Int32Array(V);
  for (let v = 0; v < V; v++) out[v] = find(v);
  return out;
}

export interface Cut {
  raw: RawMesh;
  /** New number of each old point, or -1 if it was cut away. */
  map: Int32Array;
  /** Points added to close the holes (they come right after the kept points). */
  caps: number;
}

/**
 * Cut away the points in a slot: whole pieces that are mostly in it (an
 * earlier part), and the triangles of other pieces that reach into it. Each
 * hole this leaves is closed with a fan, so the model stays watertight.
 */
export function cutAway(raw: RawMesh, inSlot: (p: Float32Array, v: number) => boolean, share = 0.5): Cut {
  const p = raw.positions, index = raw.index;
  const V = p.length / 3;
  const piece = pieces(index, V);
  const total = new Map<number, number>(), inside = new Map<number, number>();
  const marked = new Uint8Array(V);
  for (let v = 0; v < V; v++) {
    total.set(piece[v], (total.get(piece[v]) ?? 0) + 1);
    if (inSlot(p, v)) {
      marked[v] = 1;
      inside.set(piece[v], (inside.get(piece[v]) ?? 0) + 1);
    }
  }
  for (let v = 0; v < V; v++) if ((inside.get(piece[v]) ?? 0) > share * total.get(piece[v])!) marked[v] = 1;

  // Keep triangles with no marked corner; remember the edges of the ones cut.
  const kept: number[] = [];
  const cutEdges = new Set<number>();
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (marked[a] || marked[b] || marked[c]) {
      cutEdges.add(a * V + b).add(b * V + c).add(c * V + a);
    } else {
      kept.push(a, b, c);
    }
  }
  // Edges of kept triangles whose other side was cut: the rims of the holes.
  const rim: [number, number][] = [];
  for (let t = 0; t < kept.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = kept[t + k], b = kept[t + ((k + 1) % 3)];
      if (cutEdges.has(b * V + a)) rim.push([a, b]);
    }
  }
  // Group rim edges into holes.
  const parent = new Map<number, number>();
  const find = (v: number): number => {
    let r = v;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(v, r);
    return r;
  };
  for (const [a, b] of rim) {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    parent.set(find(a), find(b));
  }
  const holes = new Map<number, number[]>();
  for (const v of parent.keys()) {
    const r = find(v);
    if (!holes.has(r)) holes.set(r, []);
    holes.get(r)!.push(v);
  }

  // Number the kept points.
  const map = new Int32Array(V).fill(-1);
  let n = 0;
  for (const v of kept) if (map[v] < 0) map[v] = n++;
  const caps = holes.size;
  const N = n + caps;
  const positions = new Float32Array(N * 3), base = new Float32Array(N * 3), colors = new Float32Array(N * 3);
  const surface = new Float32Array(N * 2), matIds = new Uint8Array(N);
  for (let v = 0; v < V; v++) {
    const m = map[v];
    if (m < 0) continue;
    for (let k = 0; k < 3; k++) {
      positions[m * 3 + k] = p[v * 3 + k];
      base[m * 3 + k] = raw.base ? raw.base[v * 3 + k] : p[v * 3 + k];
      colors[m * 3 + k] = raw.colors ? raw.colors[v * 3 + k] : CLAY_LINEAR[k];
    }
    surface[m * 2] = raw.surface ? raw.surface[v * 2] : CLAY_ROUGHNESS;
    surface[m * 2 + 1] = raw.surface ? raw.surface[v * 2 + 1] : 0;
    matIds[m] = raw.matIds ? raw.matIds[v] : 0;
  }
  const out: number[] = kept.map((v) => map[v]);
  const centreOf = new Map<number, number>();
  let c = n;
  for (const [r, verts] of holes) {
    centreOf.set(r, c);
    const sum = [0, 0, 0], col = [0, 0, 0], surf = [0, 0];
    for (const v of verts) {
      for (let k = 0; k < 3; k++) {
        sum[k] += positions[map[v] * 3 + k];
        col[k] += colors[map[v] * 3 + k];
      }
      surf[0] += surface[map[v] * 2];
      surf[1] += surface[map[v] * 2 + 1];
    }
    for (let k = 0; k < 3; k++) {
      positions[c * 3 + k] = base[c * 3 + k] = sum[k] / verts.length;
      colors[c * 3 + k] = col[k] / verts.length;
    }
    surface[c * 2] = surf[0] / verts.length;
    surface[c * 2 + 1] = surf[1] / verts.length;
    matIds[c] = matIds[map[verts[0]]];
    c++;
  }
  for (const [a, b] of rim) out.push(map[b], map[a], centreOf.get(find(a))!);
  return { raw: { positions, index: Uint32Array.from(out), colors, surface, matIds, base }, map, caps };
}

/** How wide the model is around an axis, at the rim of a cut: the largest distance of rim-band points from the axis. */
function rimRadius(p: Float32Array, keep: (v: number) => boolean, centre: Vec3, axis: Vec3, band: [number, number], maxR = Infinity): { r: number; centre: Vec3 } {
  const V = p.length / 3;
  const pts: number[] = [];
  for (let v = 0; v < V; v++) {
    if (!keep(v)) continue;
    const x = p[v * 3] - centre[0], y = p[v * 3 + 1] - centre[1], z = p[v * 3 + 2] - centre[2];
    const t = x * axis[0] + y * axis[1] + z * axis[2];
    if (t >= band[0] && t <= band[1] && x * x + y * y + z * z - t * t < maxR * maxR) pts.push(v);
  }
  if (!pts.length) return { r: 0, centre };
  const c = [0, 0, 0];
  for (const v of pts) for (let k = 0; k < 3; k++) c[k] += p[v * 3 + k] / pts.length;
  let r = 0;
  for (const v of pts) {
    const x = p[v * 3] - c[0], y = p[v * 3 + 1] - c[1], z = p[v * 3 + 2] - c[2];
    const t = x * axis[0] + y * axis[1] + z * axis[2];
    r = Math.max(r, Math.hypot(x - t * axis[0], y - t * axis[1], z - t * axis[2]));
  }
  return { r, centre: c as Vec3 };
}

/** Like rimRadius, but the average distance from the axis: the round shape that fits the rim best. */
function fitRadius(p: Float32Array, keep: (v: number) => boolean, centre: Vec3, axis: Vec3, band: [number, number], maxR: number): { r: number; centre: Vec3 } {
  const at = rimRadius(p, keep, centre, axis, band, maxR);
  if (at.r === 0) return at;
  const c = at.centre;
  let sum = 0, n = 0;
  for (let v = 0; v < p.length / 3; v++) {
    if (!keep(v)) continue;
    const x = p[v * 3] - centre[0], y = p[v * 3 + 1] - centre[1], z = p[v * 3 + 2] - centre[2];
    const t = x * axis[0] + y * axis[1] + z * axis[2];
    if (t < band[0] || t > band[1] || x * x + y * y + z * z - t * t >= maxR * maxR) continue;
    const qx = p[v * 3] - c[0], qy = p[v * 3 + 1] - c[1], qz = p[v * 3 + 2] - c[2];
    const s = qx * axis[0] + qy * axis[1] + qz * axis[2];
    sum += Math.hypot(qx - s * axis[0], qy - s * axis[1], qz - s * axis[2]);
    n++;
  }
  return { r: sum / n, centre: c };
}

/** The pieces of the model that stay (not mostly inside the slot), as a test per point. */
export function staying(raw: RawMesh, inSlot: (p: Float32Array, v: number) => boolean, share = 0.5): (v: number) => boolean {
  const V = raw.positions.length / 3;
  const piece = pieces(raw.index, V);
  const total = new Map<number, number>(), inside = new Map<number, number>();
  for (let v = 0; v < V; v++) {
    total.set(piece[v], (total.get(piece[v]) ?? 0) + 1);
    if (inSlot(raw.positions, v)) inside.set(piece[v], (inside.get(piece[v]) ?? 0) + 1);
  }
  return (v) => (inside.get(piece[v]) ?? 0) <= share * total.get(piece[v])!;
}

// ---- building parts -------------------------------------------------------

/** Grid steps, in head heights and hand lengths: fine enough for lips and the gaps between fingers. */
const HEAD_CELL = 0.02;
const HAND_CELL = 0.02;
const FOOT_CELL = 0.02;
/** For the torso: in metres on a 1.75 m figure. */
const TORSO_CELL = 0.01;

/** A head for the slot, in the model's space. */
export function buildHead(raw: RawMesh, slot: HeadSlot, style: HeadStyle, torso?: Uint8Array): RawMesh {
  const H = slot.height;
  const stay = staying(raw, slot.inSlot);
  // The thinnest band below the cut that has points (a torso put on earlier is a coarser grid).
  let rim = { r: 0, centre: [0, slot.cutY, slot.z] as Vec3 };
  for (const w of [0.02, 0.04, 0.07]) if (rim.r === 0) rim = rimRadius(raw.positions, stay, [0, slot.cutY, slot.z], [0, 1, 0], [-w * H, 0], 0.45 * H);
  if (rim.r === 0) throw new PartError('Clay cannot find the neck to put the head on.');
  // A torso put on earlier has a wider, rounded neck top: the new neck takes its width just
  // below the cut, so the two meet without a step.
  if (torso) {
    const lower = rimRadius(raw.positions, (v) => torso[v] === 1 && stay(v), [0, slot.cutY, slot.z], [0, 1, 0], [-0.07 * H, -0.02 * H], 1.4 * rim.r);
    rim.r = Math.max(rim.r, Math.min(lower.r, 1.35 * rim.r));
  }
  const neck: Neck = { cut: (slot.cutY - slot.chin) / H, z: (rim.centre[2] - slot.z) / H, r: rim.r / H };
  const mesh = meshField(headField(style, neck), [-0.55, neck.cut - 0.36 - neck.r, -0.6], [0.55, 1.06, 0.62], HEAD_CELL, true);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    p[i] *= H;
    p[i + 1] = slot.chin + p[i + 1] * H;
    p[i + 2] = slot.z + p[i + 2] * H;
  }
  return mesh;
}

/** A hand for the slot, in the model's space. */
export function buildHand(raw: RawMesh, slot: HandSlot, style: HandStyle): RawMesh {
  const L = slot.length;
  const d = slot.dir;
  const stay = staying(raw, slot.inSlot);
  const rim = rimRadius(raw.positions, stay, slot.wrist, d, [-0.08 * L, 0]);
  if (rim.r === 0) throw new PartError('Clay cannot find the wrist to put the hand on.');
  // The hand's own directions: along the arm, the back of the hand up, the thumb to the front.
  let up = [0 - d[1] * d[0], 1 - d[1] * d[1], 0 - d[1] * d[2]];
  if (Math.hypot(up[0], up[1], up[2]) < 1e-3) up = [0, 0, 1];
  const ey = norm(up);
  const cx = [d[1] * ey[2] - d[2] * ey[1], d[2] * ey[0] - d[0] * ey[2], d[0] * ey[1] - d[1] * ey[0]];
  const ez: Vec3 = slot.side === 'left' ? [cx[0], cx[1], cx[2]] : [-cx[0], -cx[1], -cx[2]];
  const mesh = meshField(handField(style, rim.r / L), [-0.38 - rim.r / L, -0.42, -0.32], [1.06, 0.32, 0.64], HAND_CELL, false);
  const p = mesh.positions;
  const w = slot.wrist;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] * L, y = p[i + 1] * L, z = p[i + 2] * L;
    p[i] = w[0] + x * d[0] + y * ey[0] + z * ez[0];
    p[i + 1] = w[1] + x * d[1] + y * ey[1] + z * ez[1];
    p[i + 2] = w[2] + x * d[2] + y * ey[2] + z * ez[2];
  }
  if (slot.side === 'right') {
    // A mirrored hand: turn the triangles round so they still face out.
    const idx = mesh.index;
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  }
  return mesh;
}

/** A foot for the slot, in the model's space. */
export function buildFoot(raw: RawMesh, slot: HandSlot, style: FootStyle): RawMesh {
  const F = slot.length;
  const d = slot.dir, c = slot.wrist;
  const stay = staying(raw, slot.inSlot);
  const rim = rimRadius(raw.positions, stay, c, d, [-0.08 * F, 0], 0.35 * F);
  if (rim.r === 0) throw new PartError('Clay cannot find the ankle to put the foot on.');
  const p0 = raw.positions;
  let ground = Infinity;
  for (let v = 0; v < p0.length / 3; v++) if (slot.inSlot(p0, v)) ground = Math.min(ground, p0[v * 3 + 1]);
  if (!Number.isFinite(ground)) ground = c[1] - 0.6 * F;
  const hc = Math.max(0.35, (c[1] - ground) / F);
  // The foot stands level whatever the shin does; +x points to the outside of this foot.
  const sx = slot.side === 'left' ? 1 : -1;
  const up: Vec3 = [-d[0] * sx, -d[1], -d[2]];
  const top = Math.max(0.4, up[1] * 0.3 + rim.r / F + 0.05);
  const mesh = meshField(footField(style, rim.r / F, hc, up), [-0.42, -hc - 0.05, -0.45], [0.42, top, 1.0], FOOT_CELL, false);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    p[i] = c[0] + sx * p[i] * F;
    p[i + 1] = c[1] + p[i + 1] * F;
    p[i + 2] = c[2] + p[i + 2] * F;
  }
  if (sx < 0) {
    const idx = mesh.index;
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  }
  return mesh;
}

/** A torso for the slot, in the model's space. */
export function buildTorso(raw: RawMesh, slot: TorsoSlot, style: TorsoStyle): RawMesh {
  const k = (slot.neckY - slot.hipY) / 0.5;
  const stay = staying(raw, slot.inSlot, TORSO_SHARE);
  const keep = (v: number) => stay(v) && !slot.inSlot(raw.positions, v);
  const rimOf = (o: Opening, side: boolean) => {
    const r = rimRadius(raw.positions, (v) => keep(v) && (!side || raw.positions[v * 3] > 0), o.at, o.dir, [0, 0.015 * k], side ? 0.12 * k : 1.3 * slot.neckR);
    if (r.r === 0) throw new PartError('Clay cannot find where the arms, legs and neck join the torso.');
    return r.r;
  };
  // Into the torso's own units: hips at y 0.9, a 1.75 m figure.
  const toLocal = (q: Vec3): Vec3 => [q[0] / k, 0.9 + (q[1] - slot.hipY) / k, (q[2] - slot.z) / k];
  const open = (o: Opening, side: boolean) => ({ at: toLocal(o.at), dir: o.dir, root: toLocal(o.root), r: rimOf(o, side) / k });
  const frame: TorsoFrame = { neck: open(slot.neck, false), arm: open(slot.arm, true), leg: open(slot.leg, true) };
  const xMax = frame.arm.at[0] + 0.07 * frame.arm.dir[0] + frame.arm.r + 0.05;
  const yMin = frame.leg.at[1] + 0.07 * frame.leg.dir[1] - frame.leg.r - 0.05;
  const yMax = frame.neck.at[1] + 0.07 + frame.neck.r + 0.04;
  const mesh = meshField(torsoField(style, frame), [-xMax, yMin, -0.26], [xMax, yMax, 0.26], TORSO_CELL, true);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    p[i] *= k;
    p[i + 1] = slot.hipY + (p[i + 1] - 0.9) * k;
    p[i + 2] = slot.z + p[i + 2] * k;
  }
  return mesh;
}

/**
 * An arm or a leg for the slot, in the model's space. The hand or foot beyond
 * the wrist or ankle cut is narrowed (or widened) in `raw` itself, near the cut,
 * to fit the new limb.
 */
export function buildLimb(raw: RawMesh, slot: LimbSlot, style: LimbStyle): RawMesh {
  const { k, dir: d, side } = slot;
  const sx = side === 'left' ? 1 : -1;
  const P = raw.positions;
  const outside = (v: number) => P[v * 3] * sx > 0 && !slot.inSlot(P, v);
  const maxR = (slot.kind === 'arm' ? 0.1 : 0.14) * k;
  // The limb's own directions: along it, to the front, and down (arm) or inwards (leg).
  const fz = [0 - d[2] * d[0], 0 - d[2] * d[1], 1 - d[2] * d[2]];
  const fr = norm(Math.hypot(fz[0], fz[1], fz[2]) < 1e-3 ? [0, 1, 0] : fz);
  const c = [d[1] * fr[2] - d[2] * fr[1], d[2] * fr[0] - d[0] * fr[2], d[0] * fr[1] - d[1] * fr[0]];
  const mb: Vec3 = [c[0] * sx, c[1] * sx, c[2] * sx];
  /** A point's place round an axis through o: along it, and across it (front, down/in). */
  const local = (v: number, o: Vec3) => {
    const x = P[v * 3] - o[0], y = P[v * 3 + 1] - o[1], z = P[v * 3 + 2] - o[2];
    return [x * d[0] + y * d[1] + z * d[2], x * fr[0] + y * fr[1] + z * fr[2], x * mb[0] + y * mb[1] + z * mb[2]];
  };
  // At the shoulder or hip the limb takes the body's own outline (the hip of a figure is not
  // round), measured where what is left of the body begins.
  let in0 = -Infinity;
  for (let v = 0; v < P.length / 3; v++) {
    if (!outside(v)) continue;
    const [t, a, b] = local(v, slot.root);
    if (t <= 0 && t > -0.1 * k && a * a + b * b < maxR * maxR) in0 = Math.max(in0, t);
  }
  if (!Number.isFinite(in0)) throw new PartError(`Clay cannot find where the ${slot.kind} joins the body.`);
  const bins = new Array<number>(RIM_BINS).fill(0);
  for (let v = 0; v < P.length / 3; v++) {
    if (!outside(v)) continue;
    const [t, a, b] = local(v, slot.root);
    if (t > in0 + 1e-6 || t < in0 - (slot.kind === 'arm' ? 0.015 : 0.05) * k || a * a + b * b >= maxR * maxR) continue;
    const i = Math.floor(((Math.atan2(b, a) / (2 * Math.PI)) * RIM_BINS + RIM_BINS) % RIM_BINS);
    bins[i] = Math.max(bins[i], Math.hypot(a, b));
  }
  // Fill the directions no point fell in from their neighbours, then even it out.
  const known = bins.map((r, i) => [i, r]).filter(([, r]) => r > 0);
  if (known.length < 3) throw new PartError(`Clay cannot find where the ${slot.kind} joins the body.`);
  for (let i = 0; i < RIM_BINS; i++) {
    if (bins[i] > 0) continue;
    let lo = i, hi = i;
    while (bins[(lo + RIM_BINS) % RIM_BINS] === 0) lo--;
    while (bins[hi % RIM_BINS] === 0) hi++;
    const t = (i - lo) / (hi - lo);
    bins[i] = -(bins[(lo + RIM_BINS) % RIM_BINS] * (1 - t) + bins[hi % RIM_BINS] * t); // negative: filled
  }
  let r0 = bins.map(Math.abs);
  for (let pass = 0; pass < 2; pass++) r0 = r0.map((r, i) => (r0[(i + RIM_BINS - 1) % RIM_BINS] + 2 * r + r0[(i + 1) % RIM_BINS]) / 4);
  // At the wrist or ankle the limb has its own size; the hand or foot beyond it (the figure's
  // own, or a part put on earlier) is narrowed or widened from where it begins, to fit.
  const r1 = LIMB_RADII[slot.kind][style][6] * k;
  let in1 = Infinity;
  for (let v = 0; v < P.length / 3; v++) {
    if (!outside(v)) continue;
    const [t, a, b] = local(v, slot.end);
    if (t >= -0.002 * k && t < 0.1 * k && a * a + b * b < 0.64 * maxR * maxR) in1 = Math.min(in1, t);
  }
  if (!Number.isFinite(in1)) throw new PartError(`Clay cannot find where the ${slot.kind} joins the ${slot.kind === 'arm' ? 'hand' : 'foot'}.`);
  const from: Vec3 = [slot.end[0] + d[0] * in1, slot.end[1] + d[1] * in1, slot.end[2] + d[2] * in1];
  const far = fitRadius(P, outside, from, d, [-1e-6, 0.012 * k], maxR * 0.8);
  if (far.r === 0) throw new PartError(`Clay cannot find where the ${slot.kind} joins the ${slot.kind === 'arm' ? 'hand' : 'foot'}.`);
  const scale = Math.min(1.6, Math.max(0.4, r1 / far.r));
  const fall = (slot.kind === 'arm' ? 0.035 : 0.12) * k;
  const c1 = far.centre;
  const moves: [number, number][] = [];
  for (let v = 0; v < P.length / 3; v++) {
    if (!outside(v)) continue;
    const [t, a, b] = local(v, from);
    if (t < -0.002 * k || t > fall || a * a + b * b > maxR * maxR) continue;
    moves.push([v, scale + (1 - scale) * smooth01(0, fall, t)]);
  }
  for (const q of raw.base && raw.base !== P ? [P, raw.base] : [P]) {
    for (const [v, f] of moves) {
      const qx = q[v * 3] - c1[0], qy = q[v * 3 + 1] - c1[1], qz = q[v * 3 + 2] - c1[2];
      const s = qx * d[0] + qy * d[1] + qz * d[2];
      q[v * 3] = c1[0] + s * d[0] + (qx - s * d[0]) * f;
      q[v * 3 + 1] = c1[1] + s * d[1] + (qy - s * d[1]) * f;
      q[v * 3 + 2] = c1[2] + s * d[2] + (qz - s * d[2]) * f;
    }
  }
  const frame: LimbFrame = {
    L: slot.length / k, bend: slot.bend / k, r0: r0.map((r) => r / k), r1: r1 / k, in0: in0 / k, in1: (slot.length + in1) / k,
  };
  const R = Math.max(...frame.r0, frame.r1, slot.kind === 'arm' ? 0.06 : 0.1) * 1.35 + 0.02;
  const cell = slot.kind === 'arm' ? 0.006 : 0.008;
  const field = limbField(slot.kind, style, frame);
  const mesh = meshField((x, y, z) => field(x, y, z), [frame.in0 - 0.08, -R, -R], [frame.in1 + 0.06, R, R], cell, false);
  const p = mesh.positions, o = slot.root;
  for (let i = 0; i < p.length; i += 3) {
    const u = p[i] * k, a = p[i + 1] * k, b = p[i + 2] * k;
    p[i] = o[0] + u * d[0] + a * fr[0] + b * mb[0];
    p[i + 1] = o[1] + u * d[1] + a * fr[1] + b * mb[1];
    p[i + 2] = o[2] + u * d[2] + a * fr[2] + b * mb[2];
  }
  // (along, front, down/in) is a left-handed frame on one side: turn the triangles round there.
  const det = d[0] * (fr[1] * mb[2] - fr[2] * mb[1]) - d[1] * (fr[0] * mb[2] - fr[2] * mb[0]) + d[2] * (fr[0] * mb[1] - fr[1] * mb[0]);
  if (det < 0) {
    const idx = mesh.index;
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  }
  return mesh;
}

/** Add a part's points and triangles after the model's. */
export function appendPart(raw: RawMesh, part: RawMesh): RawMesh {
  const V = raw.positions.length / 3, P = part.positions.length / 3;
  const positions = new Float32Array((V + P) * 3);
  positions.set(raw.positions);
  positions.set(part.positions, V * 3);
  const base = new Float32Array((V + P) * 3);
  base.set(raw.base ?? raw.positions);
  base.set(part.positions, V * 3);
  const colors = new Float32Array((V + P) * 3);
  colors.set(raw.colors!);
  const surface = new Float32Array((V + P) * 2);
  surface.set(raw.surface!);
  // A new part is bare clay; a saved one brings its paint.
  if (part.colors && part.surface) {
    colors.set(part.colors, V * 3);
    surface.set(part.surface, V * 2);
  } else {
    for (let v = V; v < V + P; v++) {
      colors.set(CLAY_LINEAR, v * 3);
      surface[v * 2] = CLAY_ROUGHNESS;
    }
  }
  const matIds = new Uint8Array(V + P);
  matIds.set(raw.matIds!);
  if (part.matIds) matIds.set(part.matIds, V);
  const index = new Uint32Array(raw.index.length + part.index.length);
  index.set(raw.index);
  for (let i = 0; i < part.index.length; i++) index[raw.index.length + i] = part.index[i] + V;
  return { positions, index, colors, surface, matIds, base };
}

/** Carry a per-point array (stride numbers per point) through a cut, then add zeros for new points. */
export function carryThroughCut<T extends Float32Array | Uint8Array>(arr: T, stride: number, map: Int32Array, newCount: number): T {
  const out = new (arr.constructor as { new(n: number): T })(newCount * stride);
  for (let v = 0; v < map.length; v++) {
    const m = map[v];
    if (m < 0) continue;
    for (let k = 0; k < stride; k++) out[m * stride + k] = arr[v * stride + k];
  }
  return out;
}

// ---- where each part goes, by kind and side --------------------------------

export type AnySlot = HeadSlot | HandSlot | TorsoSlot | LimbSlot;

export interface PartJob {
  kind: PartKind;
  slot: AnySlot;
  /** The region the part becomes. */
  region: string;
  /** Share of a piece that must be in the slot for the whole piece to go (see cutAway). */
  share: number;
}

/**
 * The slots a part of a kind goes into, on one side or both (the right one an
 * exact mirror image of the left). Without human bones, anchors (where the last
 * part there went) decide; with them, the bones.
 */
export function findPartSlots(
  mesh: SculptMesh, rig: Rig | null, anchors: ReadonlyMap<string, [Vec3, Vec3]>, kind: PartKind, side: HandSide,
  head: Uint8Array | null = null,
): PartJob[] {
  if (kind === 'head') return [{ kind, slot: headSlot(mesh, rig, head), region: PART_REGIONS.head, share: 0.5 }];
  if (kind === 'torso') return [{ kind, slot: torsoSlot(mesh, rig, anchors), region: PART_REGIONS.torso, share: TORSO_SHARE }];
  if (kind === 'arm' || kind === 'leg') {
    const left = side !== 'right' ? limbSlot(mesh, rig, kind, 'left', anchors) : null;
    const right = side === 'right' ? limbSlot(mesh, rig, kind, 'right', anchors) : side === 'both' ? mirrorLimbSlot(left!) : null;
    const out: PartJob[] = [];
    for (const slot of [left, right]) {
      if (!slot) continue;
      const region = kind === 'arm'
        ? slot.side === 'left' ? PART_REGIONS.leftArm : PART_REGIONS.rightArm
        : slot.side === 'left' ? PART_REGIONS.leftLeg : PART_REGIONS.rightLeg;
      // Never take whole pieces: the hand or foot beyond the limb stays.
      out.push({ kind, slot, region, share: 1 });
    }
    return out;
  }
  const foot = kind === 'foot';
  const find = (at: 'left' | 'right') => {
    const anchor = anchors.get(`${at}_${foot ? 'ankle' : 'wrist'}`);
    if (anchor) return endSlotAt(mesh, foot ? 'foot' : 'hand', anchor[0], anchor[1], at);
    return (foot ? footSlot : handSlot)(mesh, rig, at);
  };
  const left = side !== 'right' ? find('left') : null;
  const right = side === 'right' ? find('right') : side === 'both' ? mirrorSlot(left!) : null;
  const out: PartJob[] = [];
  for (const slot of [left, right]) {
    if (!slot) continue;
    const region = foot
      ? slot.side === 'left' ? PART_REGIONS.leftFoot : PART_REGIONS.rightFoot
      : PART_REGIONS[slot.side];
    out.push({ kind, slot, region, share: 0.5 });
  }
  return out;
}

/** The region a part of a kind on a side becomes. */
export function partRegion(kind: PartKind, side: 'left' | 'right'): string {
  switch (kind) {
    case 'head': return PART_REGIONS.head;
    case 'torso': return PART_REGIONS.torso;
    case 'hand': return PART_REGIONS[side];
    case 'foot': return side === 'left' ? PART_REGIONS.leftFoot : PART_REGIONS.rightFoot;
    case 'arm': return side === 'left' ? PART_REGIONS.leftArm : PART_REGIONS.rightArm;
    case 'leg': return side === 'left' ? PART_REGIONS.leftLeg : PART_REGIONS.rightLeg;
  }
}
