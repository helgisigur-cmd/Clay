import * as THREE from 'three';
import type { Clay } from '../core/clay';
import type { Tool } from '../core/mesh/brushes';
import { TouchCamera } from './TouchCamera';

export interface BrushSettings {
  tool: Tool;
  /** Brush radius on screen, in CSS pixels. */
  sizePx: number;
  /** 0..1 */
  strength: number;
  /** Held invert button: Add becomes Carve and Carve becomes Add. */
  invert: boolean;
  /** Fingers only move the camera; only the pen sculpts. */
  stylusOnly: boolean;
}

/** A finger that lands and a second one within this time is a camera gesture, not a stroke. */
const GESTURE_GRACE_MS = 250;
/** While stroking, the picking structure catches up at most this often. */
const PICK_REFRESH_MS = 40;

/**
 * The 3D view. It shows what the command layer says the model is, turns a
 * finger on the model into a brush stroke, and only redraws when something
 * changed (saves battery on tablets).
 */
export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  brush: BrushSettings = { tool: 'add', sizePx: 40, strength: 0.5, invert: false, stylusOnly: false };
  /** Called when a pen is first seen, so the interface can offer stylus-only mode. */
  onPenSeen: (() => void) | null = null;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
  private controls: TouchCamera;
  private mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private cursor: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private raycaster = new THREE.Raycaster();
  private frameRequested = false;
  private resizeObserver: ResizeObserver;
  private unsubscribe: () => void;
  private penSeen = false;
  private stroke: {
    started: number;
    radius: number;
    tool: Tool;
    grabPlane: THREE.Plane | null;
  } | null = null;

  constructor(private container: HTMLElement, private clay: Clay) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'viewport-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#2b2a33');
    this.scene.add(new THREE.HemisphereLight('#f4efe6', '#3a3440', 1.5));
    const key = new THREE.DirectionalLight('#ffffff', 2.2);
    key.position.set(2, 4, 3);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight('#9fb4ff', 0.7);
    rim.position.set(-3, 2, -2);
    this.scene.add(rim);

    // 10 cm grid over a 4 m floor, so real-world size is easy to judge.
    this.scene.add(new THREE.GridHelper(4, 40, '#6d6a7c', '#45434f'));

    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ color: '#b8a48c', roughness: 0.75, metalness: 0 }),
    );
    // Sculpting moves the surface past its original bounds.
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    this.cursor = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 64),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthTest: false }),
    );
    this.cursor.renderOrder = 10;
    this.cursor.visible = false;
    this.scene.add(this.cursor);

    this.controls = new TouchCamera(this.camera, this.renderer.domElement, {
      onChange: () => this.requestFrame(),
      onTwoFingerTap: () => clay.canUndo && clay.run('undo'),
      onThreeFingerTap: () => clay.canRedo && clay.run('redo'),
      onStrokeStart: (e) => this.strokeStart(e),
      onStrokeMove: (e) => this.strokeMove(e),
      onStrokeEnd: () => this.strokeEnd(),
      onStrokeInterrupt: () => this.strokeInterrupt(),
      onHover: (e) => this.hover(e),
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.showModel(true);
    this.unsubscribe = clay.onChange((reason) => {
      const last = clay.project.steps[clay.project.steps.length - 1];
      this.showModel(reason === 'open' || (reason === 'step' && last?.cmd === 'new'));
    });
  }

  /** Centre the camera on the model. */
  frameModel(): void {
    const box = this.clay.model.mesh?.bounds() ?? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    this.controls.frame(box);
  }

  dispose(): void {
    this.unsubscribe();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.mesh.material.dispose();
    this.cursor.geometry.dispose();
    this.cursor.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- strokes ----------------------------------------------------------------

  private strokeStart(e: PointerEvent): boolean {
    if (e.pointerType === 'pen') this.notePen();
    if (this.brush.stylusOnly && e.pointerType === 'touch') return false;
    const mesh = this.clay.model.mesh;
    if (!mesh) return false;
    const hit = this.pick(e, 0);
    if (!hit) return false;

    let tool = this.brush.tool;
    if (this.brush.invert && (tool === 'add' || tool === 'carve')) tool = tool === 'add' ? 'carve' : 'add';
    const radius = this.worldRadius(hit.point);
    const grabPlane = tool === 'grab'
      ? new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()), hit.point)
      : null;
    this.stroke = { started: performance.now(), radius, tool, grabPlane };
    this.clay.beginStroke(tool, radius, this.brush.strength);
    this.clay.strokePoint([hit.point.x, hit.point.y, hit.point.z, pressureOf(e)]);
    this.showCursor(hit, radius);
    this.afterDab();
    return true;
  }

  private strokeMove(e: PointerEvent): void {
    const s = this.stroke;
    if (!s) return;
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [e]) {
      if (s.grabPlane) {
        const ray = this.rayFrom(ev);
        const p = ray.intersectPlane(s.grabPlane, new THREE.Vector3());
        if (p) this.clay.strokePoint([p.x, p.y, p.z]);
      } else {
        // Dense meshes refresh picking less often so strokes stay smooth.
        const hit = this.pick(ev, Math.max(PICK_REFRESH_MS, this.clay.model.triangles / 2500));
        if (hit) {
          this.clay.strokePoint([hit.point.x, hit.point.y, hit.point.z, pressureOf(ev)]);
          this.showCursor(hit, s.radius);
        }
      }
    }
    this.afterDab();
  }

  private strokeEnd(): void {
    if (!this.stroke) return;
    this.stroke = null;
    this.cursor.visible = false;
    this.clay.endStroke();
    this.afterDab();
  }

  private strokeInterrupt(): void {
    if (!this.stroke) return;
    const quick = performance.now() - this.stroke.started < GESTURE_GRACE_MS;
    this.stroke = null;
    this.cursor.visible = false;
    if (quick) this.clay.cancelStroke();
    else this.clay.endStroke();
    this.afterDab();
  }

  private hover(e: PointerEvent | null): void {
    if (!e || this.stroke) {
      if (!this.stroke && this.cursor.visible) {
        this.cursor.visible = false;
        this.requestFrame();
      }
      return;
    }
    if (e.pointerType === 'pen') this.notePen();
    const hit = this.pick(e, 120);
    if (hit) this.showCursor(hit, this.worldRadius(hit.point));
    else this.cursor.visible = false;
    this.requestFrame();
  }

  private notePen(): void {
    if (this.penSeen) return;
    this.penSeen = true;
    this.onPenSeen?.();
  }

  private afterDab(): void {
    this.requestFrame();
  }

  // ---- picking ------------------------------------------------------------------

  private rayFrom(e: { clientX: number; clientY: number }): THREE.Ray {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray;
  }

  private pick(e: { clientX: number; clientY: number }, maxAgeMs: number): THREE.Intersection | null {
    const mesh = this.clay.model.mesh;
    if (!mesh) return null;
    return mesh.raycast(this.rayFrom(e).clone(), maxAgeMs);
  }

  /** The brush's on-screen radius, in metres at the depth of `point`. */
  private worldRadius(point: THREE.Vector3): number {
    const distance = this.camera.position.distanceTo(point);
    const perPixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / Math.max(1, this.container.clientHeight);
    return this.brush.sizePx * perPixel;
  }

  private showCursor(hit: THREE.Intersection, radius: number): void {
    const normal = hit.face ? hit.face.normal.clone() : new THREE.Vector3(0, 0, 1);
    if (normal.dot(this.raycaster.ray.direction) > 0) normal.negate();
    this.cursor.position.copy(hit.point).addScaledVector(normal, radius * 0.02);
    this.cursor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    this.cursor.scale.setScalar(radius);
    this.cursor.visible = true;
  }

  // ---- drawing ------------------------------------------------------------------

  private showModel(reframe: boolean): void {
    const { geometry, color } = this.clay.model;
    if (this.mesh.geometry !== geometry) this.mesh.geometry = geometry ?? new THREE.BufferGeometry();
    this.mesh.visible = !!geometry;
    this.mesh.material.color.set(color);
    if (reframe) this.frameModel();
    this.requestFrame();
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestFrame();
  }

  private requestFrame(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      this.clay.model.mesh?.flushToGpu();
      this.renderer.render(this.scene, this.camera);
    });
  }
}

function pressureOf(e: PointerEvent): number {
  // Only a pen reports real pressure; a finger or mouse sculpts at full strength.
  if (e.pointerType !== 'pen') return 1;
  return e.pressure > 0 ? Math.min(1, e.pressure * 1.4) : 0.5;
}
