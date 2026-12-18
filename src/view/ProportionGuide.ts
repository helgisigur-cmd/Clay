import * as THREE from 'three';
import type { SculptMesh } from '../core/mesh/SculptMesh';
import { bodyGuide, faceGuide, headFrame, type FaceStyle, type GuideLine, type GuideShape } from '../core/proportions';
import type { Rig } from '../core/rig';

export interface GuideSettings {
  /** Lines on the face: thirds, eye line, five eyes across, nose and mouth width. */
  face: boolean;
  /** See-through shapes: eyeballs, nose, ears. */
  shapes: boolean;
  /** Lines across the body at each head height. */
  body: boolean;
  style: FaceStyle;
}

export const NO_GUIDES: GuideSettings = { face: false, shapes: false, body: false, style: 'realistic' };

export interface GuideInfo {
  source: 'bones' | 'neck' | 'whole';
  /** Model height in head heights, when it has a body. */
  heads: number | null;
}

const LINE = '#ffd166';
const SHAPE = '#7cc4ff';

/**
 * Proportion guides drawn over the model: thin lines that lie on its surface
 * with small labels, and pale blue "ghost" shapes showing where eyes, nose
 * and ears belong. Nothing here touches the model.
 */
export class ProportionGuide {
  readonly group = new THREE.Group();
  private disposables: { dispose(): void }[] = [];

  update(mesh: SculptMesh | null, rig: Rig | null, s: GuideSettings, head: Uint8Array | null = null): GuideInfo | null {
    this.clear();
    if (!mesh || !(s.face || s.shapes || s.body)) return null;
    const frame = headFrame(mesh, rig, head);
    const H = frame.crown - frame.chin;
    let heads: number | null = null;
    if (s.face || s.shapes) {
      const g = faceGuide(mesh, frame, s.style);
      // Labels alternate sides so close lines (brow and eyes) stay readable.
      if (s.face) for (const l of g.lines) if (l.kind !== 'shape') this.addLine(l, H, l.id === 'brow' || l.id === 'nose');
      if (s.shapes) {
        for (const l of g.lines) if (l.kind === 'shape') this.addLine(l, H);
        for (const sh of g.shapes) this.addShape(sh, H);
      }
    }
    if (s.body) {
      const body = bodyGuide(mesh, frame);
      if (body) {
        heads = body.heads;
        for (const l of body.lines) this.addLine(l, H * 1.6, true);
      }
    }
    return { source: frame.source, heads };
  }

  clear(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.group.clear();
  }

  dispose(): void {
    this.clear();
  }

  private material<T extends THREE.Material>(m: T): T {
    this.disposables.push(m);
    return m;
  }

  private geometry<T extends THREE.BufferGeometry>(g: T): T {
    this.disposables.push(g);
    return g;
  }

  private addLine(l: GuideLine, H: number, labelRight = false): void {
    const r = H * (l.kind === 'main' ? 0.0045 : 0.003);
    const color = l.kind === 'shape' ? SHAPE : LINE;
    const mat = this.material(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: l.kind === 'tick' ? 0.75 : 0.95 }));
    for (const seg of l.segments) {
      const pts = seg.map((q) => new THREE.Vector3(q[0], q[1], q[2]));
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = this.geometry(new THREE.TubeGeometry(curve, Math.max(4, pts.length * 2), r, 5, false));
      const m = new THREE.Mesh(tube, mat);
      m.renderOrder = 2;
      this.group.add(m);
    }
    if (l.label) {
      const all = l.segments.flat();
      // Label beside the line's end: left for the face, right for the body.
      let end = all[0];
      for (const q of all) if (labelRight ? q[0] > end[0] : q[0] < end[0]) end = q;
      const sprite = this.label(l.label, H * (l.id.startsWith('head') ? 0.1 : 0.06));
      const w = sprite.scale.x;
      sprite.position.set(end[0] + (labelRight ? 1 : -1) * (w / 2 + H * 0.03), end[1], end[2]);
      this.group.add(sprite);
    }
  }

  private label(text: string, height: number): THREE.Sprite {
    const font = 44;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    ctx.font = `600 ${font}px system-ui, sans-serif`;
    const w = Math.ceil(ctx.measureText(text).width) + 28;
    canvas.width = w;
    canvas.height = font + 22;
    ctx.font = `600 ${font}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(32, 30, 40, 0.78)';
    ctx.beginPath();
    ctx.roundRect(0, 0, w, canvas.height, 14);
    ctx.fill();
    ctx.fillStyle = LINE;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 14, canvas.height / 2 + 2);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(tex);
    const mat = this.material(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set((height * w) / canvas.height, height, 1);
    sprite.renderOrder = 5;
    return sprite;
  }

  /** A ghost: faint everywhere (seen through the clay), stronger where it is in front. */
  private addGhost(geometry: THREE.BufferGeometry, place: (m: THREE.Mesh) => void): void {
    const g = this.geometry(geometry);
    const xray = this.material(new THREE.MeshBasicMaterial({ color: SHAPE, transparent: true, opacity: 0.16, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    const front = this.material(new THREE.MeshStandardMaterial({ color: SHAPE, transparent: true, opacity: 0.5, depthWrite: false, roughness: 0.4, side: THREE.DoubleSide }));
    for (const mat of [xray, front]) {
      const m = new THREE.Mesh(g, mat);
      m.renderOrder = mat === xray ? 3 : 4;
      place(m);
      this.group.add(m);
    }
  }

  private addShape(sh: GuideShape, H: number): void {
    if (sh.kind === 'eye') {
      this.addGhost(new THREE.SphereGeometry(sh.radius, 24, 16), (m) => m.position.set(...sh.centre));
    } else if (sh.kind === 'nose') {
      const [rx, ry, rz] = sh.root;
      const [bx, by, bz] = sh.base;
      const [tx, ty, tz] = sh.tip;
      const w = sh.width / 2;
      const out = tz - bz;
      // Root between the eyes, a tip out front, wings at each side of the base, and the underside.
      const pos = new Float32Array([
        rx, ry, rz, // 0 root
        tx, ty, tz, // 1 tip
        bx - w, by, bz - out * 0.25, // 2 right wing
        bx + w, by, bz - out * 0.25, // 3 left wing
        bx, by - H * 0.006, bz + out * 0.35, // 4 under the tip
      ]);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex([0, 2, 1, 0, 1, 3, 2, 4, 1, 1, 4, 3, 0, 3, 2]);
      g.computeVertexNormals();
      this.addGhost(g, () => {});
    } else {
      // An ear: an egg shape, wide at the top and narrowing to the lobe, standing off the side of the head.
      const a = sh.width / 2, b = sh.height / 2;
      const pts: THREE.Vector2[] = [];
      for (let i = 0; i < 40; i++) {
        const t = (i / 40) * Math.PI * 2;
        const lower = Math.sin(t) < 0 ? 1 - 0.35 * -Math.sin(t) : 1;
        pts.push(new THREE.Vector2(a * Math.cos(t) * lower, b * Math.sin(t)));
      }
      const shape = new THREE.Shape(pts);
      const g = new THREE.ExtrudeGeometry(shape, { depth: a * 0.22, bevelEnabled: true, bevelThickness: a * 0.12, bevelSize: a * 0.12, bevelSegments: 3 });
      // Shape u points back (-z), v up, extrusion out of the side (+x); then tilt the top back.
      const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0));
      g.applyMatrix4(basis);
      g.applyMatrix4(new THREE.Matrix4().makeRotationX(-sh.tilt));
      // The ear's front edge sits at the middle of the head's side.
      g.translate(0, 0, -a * 0.3);
      this.addGhost(g, (m) => {
        m.position.set(...sh.centre);
        if (sh.side < 0) m.scale.x = -1;
      });
    }
  }
}
