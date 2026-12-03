import * as THREE from 'three';
import { poseWorld, tailOf, type Pose, type Rig } from '../core/rig';

/**
 * What the Bones workspace draws on top of the model: a round handle on
 * every joint, lines for the bones, the model bent into the test pose, and a
 * heat view of how strongly the chosen bone moves each part.
 */
export class BonesView {
  readonly group = new THREE.Group();
  /** The model bent by the pose test (shares colours and triangles with the real one). */
  readonly posed: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  /** Heat view of the chosen bone's weights. */
  readonly heat: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;

  private handles: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>[] = [];
  private lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private sphere = new THREE.SphereGeometry(1, 16, 12);
  private source: THREE.BufferGeometry | null = null;
  /** Where each joint is drawn right now (posed or at rest, or being dragged). */
  private shown: THREE.Vector3[] = [];

  constructor(material: THREE.Material) {
    this.group.renderOrder = 20;
    this.lines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: '#ffe3a3', transparent: true, opacity: 0.9, depthTest: false }),
    );
    this.lines.renderOrder = 20;
    this.lines.frustumCulled = false;
    this.group.add(this.lines);
    this.posed = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.posed.frustumCulled = false;
    this.posed.visible = false;
    this.heat = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.heat.frustumCulled = false;
    this.heat.visible = false;
  }

  /** Redraw handles and lines; `override` moves one or two joints while a handle is dragged. */
  update(rig: Rig | null, pose: Pose, selected: string, size: number, override?: Map<number, THREE.Vector3>): void {
    this.group.visible = !!rig;
    if (!rig) return;
    const B = rig.names.length;
    while (this.handles.length < B) {
      const h = new THREE.Mesh(this.sphere, new THREE.MeshBasicMaterial({ transparent: true, depthTest: false }));
      h.renderOrder = 21;
      this.handles.push(h);
      this.group.add(h);
    }
    const posed = pose.size ? poseWorld(rig, pose) : null;
    this.shown = rig.names.map((_, b) => override?.get(b) ?? (posed ? posed.pos[b] : new THREE.Vector3(rig.joints[b * 3], rig.joints[b * 3 + 1], rig.joints[b * 3 + 2])));
    const r = Math.max(0.006, size * 0.014);
    this.handles.forEach((h, b) => {
      h.visible = b < B && rig.names[b] !== 'Root';
      if (!h.visible) return;
      h.position.copy(this.shown[b]);
      const sel = rig.names[b] === selected;
      h.scale.setScalar(sel ? r * 1.35 : r);
      h.material.color.set(sel ? '#ff9f43' : rig.names[b].startsWith('Left') ? '#7fd1ff' : rig.names[b].startsWith('Right') ? '#ff8fb1' : '#fff3d6');
      h.material.opacity = 0.95;
    });
    const seg: number[] = [];
    for (let b = 0; b < B; b++) {
      if (rig.names[b] === 'Root') continue;
      const from = this.shown[b];
      const child = rig.parents.indexOf(b);
      let to: THREE.Vector3;
      if (child >= 0 && Number.isNaN(rig.tailOffsets[b * 3])) to = this.shown[child];
      else {
        const t = tailOf(rig, b);
        const rest = new THREE.Vector3(t[0] - rig.joints[b * 3], t[1] - rig.joints[b * 3 + 1], t[2] - rig.joints[b * 3 + 2]);
        if (posed) rest.applyQuaternion(posed.rot[b]);
        to = from.clone().add(rest);
      }
      seg.push(from.x, from.y, from.z, to.x, to.y, to.z);
    }
    this.lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
  }

  /** The joint whose handle is nearest the pointer on screen, within reach. */
  pickHandle(camera: THREE.Camera, ndc: THREE.Vector2, viewport: { w: number; h: number }, rig: Rig | null): number {
    if (!rig || !this.group.visible) return -1;
    let best = -1, bestD = 26 * 26;
    this.shown.forEach((p, b) => {
      if (rig.names[b] === 'Root') return;
      const s = p.clone().project(camera);
      if (s.z > 1) return;
      const dx = ((s.x - ndc.x) / 2) * viewport.w, dy = ((s.y - ndc.y) / 2) * viewport.h;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    });
    return best;
  }

  jointShown(b: number): THREE.Vector3 {
    return this.shown[b].clone();
  }

  /** Point the extra meshes at the model's current geometry (after a new shape or more detail). */
  setSource(geometry: THREE.BufferGeometry | null): void {
    if (geometry === this.source) return;
    this.source = geometry;
    for (const m of [this.posed, this.heat]) {
      m.geometry.dispose();
      m.geometry = new THREE.BufferGeometry();
    }
    if (!geometry) return;
    const pg = this.posed.geometry;
    pg.setIndex(geometry.getIndex());
    for (const name of ['color', 'surface']) {
      const a = geometry.getAttribute(name);
      if (a) pg.setAttribute(name, a);
    }
    const hg = this.heat.geometry;
    hg.setIndex(geometry.getIndex());
    hg.setAttribute('position', geometry.getAttribute('position'));
    hg.setAttribute('normal', geometry.getAttribute('normal'));
  }

  /** Show the model bent into the pose (positions from the skin). */
  showPose(positions: Float32Array | null): void {
    this.posed.visible = !!positions && !!this.source;
    if (!positions || !this.source) return;
    const g = this.posed.geometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (pos && pos.array.length === positions.length) {
      (pos.array as Float32Array).set(positions);
      pos.needsUpdate = true;
    } else {
      g.setAttribute('position', new THREE.BufferAttribute(positions.slice(), 3));
    }
    g.computeVertexNormals();
  }

  /** Colour the model by how much `bone` moves each point: blue none, through green, to red fully. */
  showHeat(rig: Rig | null, bone: string, on: boolean): void {
    const b = rig ? rig.names.indexOf(bone) : -1;
    this.heat.visible = on && !!rig?.weights && b >= 0 && !!this.source;
    if (!this.heat.visible) return;
    const W = rig!.weights!, B = rig!.names.length;
    const V = W.length / B;
    const g = this.heat.geometry;
    let col = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!col || col.count !== V) {
      col = new THREE.BufferAttribute(new Float32Array(V * 3), 3);
      g.setAttribute('color', col);
    }
    const c = col.array as Float32Array;
    const tmp = new THREE.Color();
    for (let v = 0; v < V; v++) {
      const w = W[v * B + b];
      // Blue (0) → green → yellow → red (1); the colour is linear for the renderer.
      tmp.setHSL((1 - w) * 0.66, 0.85, w > 0 ? 0.5 : 0.32, THREE.SRGBColorSpace);
      c[v * 3] = tmp.r;
      c[v * 3 + 1] = tmp.g;
      c[v * 3 + 2] = tmp.b;
    }
    col.needsUpdate = true;
  }

  dispose(): void {
    this.sphere.dispose();
    for (const h of this.handles) h.material.dispose();
    this.lines.geometry.dispose();
    this.lines.material.dispose();
    this.posed.geometry.dispose();
    this.heat.geometry.dispose();
    this.heat.material.dispose();
  }
}
