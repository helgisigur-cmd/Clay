import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Area } from '../core/area';
import type { Clay, ScreenshotView } from '../core/clay';
import type { Tool } from '../core/mesh/brushes';
import { BonesView } from './BonesView';
import { NO_GUIDES, ProportionGuide, type GuideInfo, type GuideSettings } from './ProportionGuide';
import { TouchCamera } from './TouchCamera';

/** Paint tools in the interface: brush and soften are strokes; fill and pick are taps. */
export type PaintToolId = 'brush' | 'fill' | 'pick' | 'soften';
export const PAINT_TOOL_IDS: PaintToolId[] = ['brush', 'fill', 'pick', 'soften'];

/** Bones tools: drag joint handles, bend the model to test the skin, or fix the skin with a brush. */
export type BoneToolId = 'joints' | 'pose' | 'fixup';
export const BONE_TOOL_IDS: BoneToolId[] = ['joints', 'pose', 'fixup'];

export interface BrushSettings {
  mode: 'sculpt' | 'closeup' | 'paint' | 'bones';
  boneTool: BoneToolId;
  /** The chosen bone (handles, heat view and fix-up brush). */
  bone: string;
  /** Fix-up brush: true makes the area follow the bone more, false less. */
  weightAdd: boolean;
  weightStrength: number;
  tool: Tool;
  /** The Close-up workspace's tool (kept apart from Sculpt's). */
  fineTool: Tool;
  paintTool: PaintToolId;
  /** "#rrggbb" or a preset name. */
  paint: string;
  /** Paint opacity 0..1 (sculpt uses `strength`). */
  paintStrength: number;
  /** 0 soft edge .. 1 hard edge. */
  hardness: number;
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
/** A finger held this long without moving opens the quick menu. */
const LONG_PRESS_MS = 550;
/** While stroking, the picking structure catches up at most this often. */
const PICK_REFRESH_MS = 40;

/**
 * The 3D view. It shows what the command layer says the model is, turns a
 * finger on the model into a brush stroke, and only redraws when something
 * changed (saves battery on tablets).
 */
export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  private _brush: BrushSettings = { ...DEFAULT_BRUSH };
  /** The next tap on the model goes here instead of to the tool (e.g. to name a part). */
  tapOnce: ((point: [number, number, number]) => void) | null = null;
  /** A joint handle was tapped. */
  onSelectBone: ((name: string) => void) | null = null;
  /** Called when a pen is first seen, so the interface can offer stylus-only mode. */
  onPenSeen: (() => void) | null = null;
  /** The eyedropper picked this colour (and material) off the model. */
  onPick: ((pick: { color: string; material: string }) => void) | null = null;
  /** A finger held still on the model: show the quick menu there. */
  onLongPress: ((at: { x: number; y: number; point: [number, number, number] }) => void) | null = null;
  /** Things that follow the camera (the Turn and Up/down sliders). */
  private cameraListeners = new Set<() => void>();
  /** The model's height range (min y, max y), kept for the Up/down slider. */
  private heightRange: [number, number] = [0, 1];
  /** A tap tool failed; the message is for the person. */
  onError: ((message: string) => void) | null = null;
  /** Close-up with no area yet: the model was tapped here. */
  onFocusPick: ((point: [number, number, number]) => void) | null = null;
  /** Close-up: the part being worked on; strokes stay inside it and the rest is shaded. */
  private _focus: Area | null = null;
  private focusUniform = { value: 0 };
  /** Proportion guides over the model (lines, labels, ghost shapes). */
  private guides = new ProportionGuide();
  private _guide: GuideSettings = NO_GUIDES;
  /** The guides were redrawn: how the head was found, and the figure's height in heads. */
  onGuideInfo: ((info: GuideInfo | null) => void) | null = null;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
  private controls: TouchCamera;
  private mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private bones: BonesView;
  /** A joint handle being dragged (joints tool) or a limb being bent (pose tool). */
  private drag: { bone: number; twin: number; plane: THREE.Plane; kind: 'joint' | 'pose'; to: THREE.Vector3 | null } | null = null;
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
  /** A press that may become a long press (the quick menu), until the finger moves. */
  private hold: { x: number; y: number; timer: number } | null = null;
  /** A fill or eyedropper tap waiting for the finger to lift (a second finger cancels it). */
  private tap: { tool: 'fill' | 'pick' | 'once' | 'focus'; point: THREE.Vector3; started: number } | null = null;

  constructor(private container: HTMLElement, private clay: Clay) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'viewport-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#2b2a33');
    // Soft reflections of a room, so wet and metal surfaces visibly shine.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    room.dispose();
    pmrem.dispose();
    this.scene.add(new THREE.HemisphereLight('#f4efe6', '#3a3440', 1.1));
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
      paintedMaterial(this.focusUniform),
    );
    // Sculpting moves the surface past its original bounds.
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.bones = new BonesView(this.mesh.material);
    this.scene.add(this.bones.posed, this.bones.heat, this.bones.group);

    this.cursor = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 64),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthTest: false }),
    );
    this.cursor.renderOrder = 10;
    this.cursor.visible = false;
    this.scene.add(this.cursor);
    this.scene.add(this.guides.group);

    this.controls = new TouchCamera(this.camera, this.renderer.domElement, {
      onChange: () => {
        this.requestFrame();
        if (this.controls) for (const fn of this.cameraListeners) fn();
      },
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
    clay.view = { screenshot: (view, size, box) => Promise.resolve(this.screenshot(view, size, box)) };
    this.updateHeightRange();
    this.unsubscribe = clay.onChange((reason) => {
      this.updateHeightRange();
      const last = clay.project.steps[clay.project.steps.length - 1];
      this.showModel(reason === 'open' || (reason === 'step' && last?.cmd === 'new'));
      this.shadeFocus();
      if (reason !== 'settings' && reason !== 'pose') this.refreshGuides();
    });
  }

  get guide(): GuideSettings {
    return this._guide;
  }

  set guide(s: GuideSettings) {
    const b = this._guide;
    this._guide = s;
    if (b.face !== s.face || b.shapes !== s.shapes || b.body !== s.body || b.style !== s.style) this.refreshGuides();
  }

  private refreshGuides(): void {
    let info: GuideInfo | null = null;
    try {
      info = this.guides.update(this.clay.model.mesh, this.clay.model.rig, this._guide, this.clay.model.regions.get('head') ?? null);
    } catch {
      this.guides.clear();
    }
    this.guides.group.visible = this._brush.mode !== 'bones';
    this.onGuideInfo?.(info);
    this.requestFrame();
  }

  get focus(): Area | null {
    return this._focus;
  }

  set focus(area: Area | null) {
    this._focus = area;
    this.shadeFocus();
  }

  /** Close in on the area being worked on. */
  lookAtFocus(): void {
    if (!this._focus || !this.clay.model.mesh) return;
    try {
      const box = this.clay.areaInfo(this._focus).box;
      if (!box.isEmpty()) this.controls.focus(box);
    } catch {
      /* the area is no longer on the model */
    }
  }

  /** Shade everything outside the close-up area, so it is clear what the tools can reach. */
  private shadeFocus(): void {
    const geometry = this.clay.model.geometry;
    let on = false;
    if (this._focus && geometry && this._brush.mode === 'closeup') {
      try {
        geometry.setAttribute('focus', new THREE.BufferAttribute(this.clay.areaWeights(this._focus), 1));
        on = true;
      } catch {
        /* no such area on this model */
      }
    }
    if (this.focusUniform.value !== (on ? 1 : 0)) this.focusUniform.value = on ? 1 : 0;
    this.requestFrame();
  }

  get brush(): BrushSettings {
    return this._brush;
  }

  set brush(b: BrushSettings) {
    const before = this._brush;
    this._brush = b;
    if (before.mode !== b.mode || before.boneTool !== b.boneTool || before.bone !== b.bone) {
      this.refreshBones();
      this.requestFrame();
    }
    if (before.mode !== b.mode) {
      this.shadeFocus();
      this.guides.group.visible = b.mode !== 'bones';
    }
  }

  /**
   * The Turn slider: how far the model is turned, in degrees (0 = front,
   * positive = its front turned to the right, like a turntable).
   */
  get turnDegrees(): number {
    return Math.round(THREE.MathUtils.radToDeg(-this.controls.turn));
  }

  set turnDegrees(degrees: number) {
    this.controls.turn = THREE.MathUtils.degToRad(-degrees);
  }

  /** Call `fn` whenever the camera moves; returns a function that stops it. */
  onCamera(fn: () => void): () => void {
    this.cameraListeners.add(fn);
    return () => this.cameraListeners.delete(fn);
  }

  /**
   * The Up/down slider: where on the model the view looks, from 0 (its
   * lowest point, the feet) to 1 (its top, the head). Values outside 0..1
   * mean the view was moved above or below the model.
   */
  get lookHeight(): number {
    const [lo, hi] = this.heightRange;
    return (this.controls.target.y - lo) / Math.max(1e-6, hi - lo);
  }

  set lookHeight(f: number) {
    const [lo, hi] = this.heightRange;
    this.controls.height = lo + f * (hi - lo);
  }

  private updateHeightRange(): void {
    const box = this.clay.model.mesh?.bounds();
    if (box) this.heightRange = [box.min.y, box.max.y];
    for (const fn of this.cameraListeners) fn();
  }

  /** Centre the camera on the model. */
  frameModel(): void {
    const box = this.clay.model.mesh?.bounds() ?? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    this.controls.frame(box);
  }

  /**
   * A square PNG of the model from one side (or as on screen), as a data: URL.
   * "left" looks at the model's own left side (+X), as you would see it
   * standing on that side.
   */
  screenshot(view: ScreenshotView, size: number, part?: THREE.Box3): string {
    const box = part && !part.isEmpty() ? part : this.clay.model.mesh?.bounds() ?? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    const centre = box.getCenter(new THREE.Vector3());
    const radius = Math.max(0.05, box.getSize(new THREE.Vector3()).length() / 2);
    let cam: THREE.PerspectiveCamera;
    if (view === 'current') {
      cam = this.camera.clone();
      cam.aspect = 1;
    } else {
      const dirs: Record<Exclude<ScreenshotView, 'current'>, [number, number, number]> = {
        front: [0, 0.12, 1], back: [0, 0.12, -1], left: [1, 0.12, 0], right: [-1, 0.12, 0], top: [0, 1, 0.0001], three_quarter: [0.75, 0.5, 1],
      };
      cam = new THREE.PerspectiveCamera(30, 1, 0.01, 200);
      const dist = (radius / Math.sin(THREE.MathUtils.degToRad(cam.fov) / 2)) * 1.05;
      cam.position.copy(centre).addScaledVector(new THREE.Vector3(...dirs[view]).normalize(), dist);
      cam.lookAt(centre);
    }
    cam.updateProjectionMatrix();
    const canvas = this.renderer.domElement;
    const ratio = this.renderer.getPixelRatio();
    const cursor = this.cursor.visible;
    const guides = this.guides.group.visible;
    this.cursor.visible = false;
    this.guides.group.visible = false;
    this.clay.model.mesh?.flushToGpu();
    // Draw once at the picture's size, read it, and put the screen back (all before the browser repaints).
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.renderer.render(this.scene, cam);
    const url = canvas.toDataURL('image/png');
    this.renderer.setPixelRatio(ratio);
    this.cursor.visible = cursor;
    this.guides.group.visible = guides;
    this.resize();
    this.renderer.render(this.scene, this.camera);
    return url;
  }

  dispose(): void {
    if (this.clay.view) this.clay.view = null;
    this.unsubscribe();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.bones.dispose();
    this.guides.dispose();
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
    if (this.tapOnce) {
      const hit = this.pick(e, 0);
      if (!hit) return false;
      this.tap = { tool: 'once', point: hit.point.clone(), started: performance.now() };
      return true;
    }
    if (this.brush.mode === 'bones') return this.bonesStart(e);
    const hit = this.pick(e, 0);
    if (!hit) return false;
    this.startHold(e, hit.point);

    if (this.brush.mode === 'paint') {
      const b = this.brush;
      if (b.paintTool === 'fill' || b.paintTool === 'pick') {
        this.tap = { tool: b.paintTool, point: hit.point.clone(), started: performance.now() };
        this.showCursor(hit, this.worldRadius(hit.point) * 0.35);
        this.requestFrame();
        return true;
      }
      const radius = this.worldRadius(hit.point);
      this.stroke = { started: performance.now(), radius, tool: 'smooth', grabPlane: null };
      try {
        this.clay.beginPaintStroke(b.paintTool, radius, b.paintStrength, b.hardness, b.paint);
      } catch (err) {
        this.stroke = null;
        this.onError?.(err instanceof Error ? err.message : String(err));
        return false;
      }
      this.clay.strokePoint([hit.point.x, hit.point.y, hit.point.z, pressureOf(e)]);
      this.showCursor(hit, radius);
      this.afterDab();
      return true;
    }

    const closeup = this.brush.mode === 'closeup';
    if (closeup && !this._focus) {
      // Close-up starts with a tap on the part to work on.
      this.tap = { tool: 'focus', point: hit.point.clone(), started: performance.now() };
      this.showCursor(hit, this.worldRadius(hit.point) * 0.35);
      this.requestFrame();
      return true;
    }
    let tool = closeup ? this.brush.fineTool : this.brush.tool;
    if (this.brush.invert && (tool === 'add' || tool === 'carve')) tool = tool === 'add' ? 'carve' : 'add';
    const radius = this.worldRadius(hit.point);
    const grabPlane = tool === 'grab'
      ? new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()), hit.point)
      : null;
    this.stroke = { started: performance.now(), radius, tool, grabPlane };
    try {
      this.clay.beginStroke(tool, radius, this.brush.strength, closeup ? this._focus : null);
    } catch (err) {
      this.stroke = null;
      this.onError?.(err instanceof Error ? err.message : String(err));
      return false;
    }
    this.clay.strokePoint([hit.point.x, hit.point.y, hit.point.z, pressureOf(e)]);
    this.showCursor(hit, radius);
    this.afterDab();
    return true;
  }

  /** Bones workspace: grab a joint handle, bend a limb, or start a fix-up stroke. */
  private bonesStart(e: PointerEvent): boolean {
    const rig = this.clay.model.rig;
    if (!rig) return false;
    const b = this.bones.pickHandle(this.camera, this.ndc(e), { w: this.container.clientWidth, h: this.container.clientHeight }, rig);
    const tool = this.brush.boneTool;
    if (b >= 0) {
      this.onSelectBone?.(rig.names[b]);
      if (tool === 'fixup') return true;
      if (tool === 'pose' && !rig.weights) {
        this.onError?.('Tap Auto-skin first, so the model follows the bones.');
        return true;
      }
      const at = this.bones.jointShown(b);
      const twinName = rig.names[b].startsWith('Left') ? 'Right' + rig.names[b].slice(4) : rig.names[b].startsWith('Right') ? 'Left' + rig.names[b].slice(5) : '';
      this.drag = {
        bone: b,
        twin: twinName ? rig.names.indexOf(twinName) : -1,
        plane: new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()), at),
        kind: tool === 'pose' ? 'pose' : 'joint',
        to: null,
      };
      return true;
    }
    if (tool !== 'fixup') return false;
    if (!rig.weights) {
      this.onError?.('Tap Auto-skin first; then the brush fixes what it got wrong.');
      return false;
    }
    const hit = this.pick(e, 0);
    if (!hit) return false;
    const radius = this.worldRadius(hit.point);
    this.stroke = { started: performance.now(), radius, tool: 'smooth', grabPlane: null };
    try {
      this.clay.beginWeightStroke(this.brush.bone, this.brush.weightAdd, radius, this.brush.weightStrength);
    } catch (err) {
      this.stroke = null;
      this.onError?.(err instanceof Error ? err.message : String(err));
      return false;
    }
    this.clay.strokePoint([hit.point.x, hit.point.y, hit.point.z, pressureOf(e)]);
    this.showCursor(hit, radius);
    this.refreshBones();
    this.afterDab();
    return true;
  }

  private dragMove(e: PointerEvent): void {
    const d = this.drag!;
    const p = this.rayFrom(e).intersectPlane(d.plane, new THREE.Vector3());
    if (!p) return;
    d.to = p;
    if (d.kind === 'pose') {
      try {
        this.clay.run('bones.pose', { bone: this.clay.model.rig!.names[d.bone], to: [p.x, p.y, p.z] });
      } catch (err) {
        this.onError?.(err instanceof Error ? err.message : String(err));
        this.drag = null;
      }
      return;
    }
    this.refreshBones();
    this.requestFrame();
  }

  private dragEnd(cancel: boolean): void {
    const d = this.drag!;
    this.drag = null;
    if (d.kind === 'joint' && d.to && !cancel) {
      const rig = this.clay.model.rig!;
      try {
        this.clay.run('bones.move', { bone: rig.names[d.bone], to: [d.to.x, d.to.y, d.to.z], mirror: this.clay.project.settings.symmetry });
      } catch (err) {
        this.onError?.(err instanceof Error ? err.message : String(err));
      }
    }
    this.refreshBones();
    this.requestFrame();
  }

  /** Where a point of the model is on screen (client pixels), for tests and guided tours. */
  pointOnScreen(p: [number, number, number]): { x: number; y: number } {
    const s = new THREE.Vector3(...p).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((s.x + 1) / 2) * rect.width, y: rect.top + ((1 - s.y) / 2) * rect.height };
  }

  /** Where a joint's handle is on screen (client pixels), for tests and guided tours. */
  jointOnScreen(name: string): { x: number; y: number } | null {
    const rig = this.clay.model.rig;
    const b = rig ? rig.names.indexOf(name) : -1;
    if (b < 0) return null;
    this.refreshBones();
    const s = this.bones.jointShown(b).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((s.x + 1) / 2) * rect.width, y: rect.top + ((1 - s.y) / 2) * rect.height };
  }

  private ndc(e: { clientX: number; clientY: number }): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  }

  /** Bring the skeleton, pose and heat view up to date with the model and the chosen tool. */
  private refreshBones(): void {
    const { rig, geometry, mesh } = this.clay.model;
    const bonesMode = this._brush.mode === 'bones';
    this.bones.setSource(geometry);
    const fixup = bonesMode && this._brush.boneTool === 'fixup';
    // Bones: the pose test (and any expression preview). Elsewhere: the expression preview only.
    const posed = fixup ? null : this.clay.posedPositions(bonesMode);
    this.bones.showPose(posed);
    this.bones.showHeat(rig, this._brush.bone, fixup);
    this.mesh.visible = !!geometry && !this.bones.posed.visible && !this.bones.heat.visible;
    let override: Map<number, THREE.Vector3> | undefined;
    const d = this.drag;
    if (d?.kind === 'joint' && d.to) {
      override = new Map([[d.bone, d.to]]);
      if (this.clay.project.settings.symmetry) {
        if (d.twin >= 0) override.set(d.twin, new THREE.Vector3(-d.to.x, d.to.y, d.to.z));
        else override.set(d.bone, new THREE.Vector3(0, d.to.y, d.to.z));
      }
    }
    const box = mesh?.bounds();
    const size = box ? box.max.distanceTo(box.min) : 1;
    this.bones.update(bonesMode ? rig : null, fixup ? new Map() : this.clay.pose, this._brush.bone, size, override);
  }

  /** Held still for a moment: undo the dab it made and open the quick menu. */
  private startHold(e: PointerEvent, point: THREE.Vector3): void {
    this.endHold();
    if (!this.onLongPress) return;
    const at = { x: e.clientX, y: e.clientY };
    const timer = window.setTimeout(() => {
      this.hold = null;
      if (this.stroke) {
        this.stroke = null;
        this.clay.cancelStroke();
      }
      this.tap = null;
      this.cursor.visible = false;
      this.requestFrame();
      this.onLongPress?.({ ...at, point: [point.x, point.y, point.z] });
    }, LONG_PRESS_MS);
    this.hold = { ...at, timer };
  }

  private endHold(): void {
    if (this.hold) clearTimeout(this.hold.timer);
    this.hold = null;
  }

  /** Centre the view on a point of the model (from the quick menu). */
  lookAt(point: [number, number, number]): void {
    this.controls.lookAt(new THREE.Vector3(...point));
  }

  private strokeMove(e: PointerEvent): void {
    if (this.hold && Math.hypot(e.clientX - this.hold.x, e.clientY - this.hold.y) > 8) this.endHold();
    if (this.drag) {
      this.dragMove(e);
      return;
    }
    if (this.tap) return;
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
    this.endHold();
    if (this.drag) {
      this.dragEnd(false);
      return;
    }
    if (this.tap) {
      const tap = this.tap;
      this.tap = null;
      this.cursor.visible = false;
      this.runTap(tap.tool, tap.point);
      this.requestFrame();
      return;
    }
    if (!this.stroke) return;
    this.stroke = null;
    this.cursor.visible = false;
    this.clay.endStroke();
    this.refreshBones();
    this.afterDab();
  }

  private runTap(tool: 'fill' | 'pick' | 'once' | 'focus', point: THREE.Vector3): void {
    const at = [point.x, point.y, point.z];
    if (tool === 'focus') {
      this.onFocusPick?.([point.x, point.y, point.z]);
      return;
    }
    if (tool === 'once') {
      const fn = this.tapOnce;
      this.tapOnce = null;
      fn?.([point.x, point.y, point.z]);
      return;
    }
    try {
      if (tool === 'fill') this.clay.run('paint.fill', { at, color: this.brush.paint });
      else this.onPick?.(this.clay.run('paint.pick', { at }) as { color: string; material: string });
    } catch (err) {
      this.onError?.(err instanceof Error ? err.message : String(err));
    }
  }

  private strokeInterrupt(): void {
    this.endHold();
    if (this.drag) {
      this.dragEnd(true);
      return;
    }
    if (this.tap) {
      // A second finger: it was a camera gesture, not a tap.
      this.tap = null;
      this.cursor.visible = false;
      this.requestFrame();
      return;
    }
    if (!this.stroke) return;
    const quick = performance.now() - this.stroke.started < GESTURE_GRACE_MS;
    this.stroke = null;
    this.cursor.visible = false;
    if (quick) this.clay.cancelStroke();
    else this.clay.endStroke();
    this.refreshBones();
    this.afterDab();
  }

  private hover(e: PointerEvent | null): void {
    if (!e || this.stroke || this.tap) {
      if (!this.stroke && !this.tap && this.cursor.visible) {
        this.cursor.visible = false;
        this.requestFrame();
      }
      return;
    }
    if (e.pointerType === 'pen') this.notePen();
    if (this.brush.mode === 'bones' && this.brush.boneTool !== 'fixup') return;
    const hit = this.pick(e, 120);
    const tapTool = (this.brush.mode === 'paint' && (this.brush.paintTool === 'fill' || this.brush.paintTool === 'pick'))
      || (this.brush.mode === 'closeup' && !this._focus);
    if (hit) this.showCursor(hit, this.worldRadius(hit.point) * (tapTool ? 0.35 : 1));
    else this.cursor.visible = false;
    this.requestFrame();
  }

  private notePen(): void {
    if (this.penSeen) return;
    this.penSeen = true;
    this.onPenSeen?.();
  }

  private afterDab(): void {
    if (this.stroke && this._brush.mode === 'bones') this.bones.showHeat(this.clay.model.rig, this._brush.bone, true);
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
    const { geometry } = this.clay.model;
    if (this.mesh.geometry !== geometry) this.mesh.geometry = geometry ?? new THREE.BufferGeometry();
    this.mesh.visible = !!geometry;
    this.refreshBones();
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

export const DEFAULT_BRUSH: BrushSettings = {
  mode: 'sculpt',
  boneTool: 'joints',
  bone: 'LeftLowerArm',
  weightAdd: true,
  weightStrength: 0.5,
  tool: 'add',
  fineTool: 'crease',
  paintTool: 'brush',
  paint: 'wet_wood',
  paintStrength: 1,
  hardness: 0.3,
  sizePx: 40,
  strength: 0.5,
  invert: false,
  stylusOnly: false,
};

/**
 * Standard material that takes colour from the vertex colours, and roughness
 * and metalness from the per-vertex `surface` attribute, so each painted
 * material shines the way it will in the game.
 */
function paintedMaterial(focusOn: { value: number }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    // Close-up: `focus` per point (1 inside the area); outside it is shaded down while focusOn is 1.
    shader.uniforms.focusOn = focusOn;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 surface;\nvarying vec2 vSurface;\nattribute float focus;\nvarying float vFocus;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvSurface = surface;\n\tvFocus = focus;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurface;\nvarying float vFocus;\nuniform float focusOn;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tif (focusOn > 0.5) diffuseColor.rgb *= mix(0.3, 1.0, vFocus);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;');
  };
  material.customProgramCacheKey = () => 'clay-painted';
  return material;
}

function pressureOf(e: PointerEvent): number {
  // Only a pen reports real pressure; a finger or mouse sculpts at full strength.
  if (e.pointerType !== 'pen') return 1;
  return e.pressure > 0 ? Math.min(1, e.pressure * 1.4) : 0.5;
}
