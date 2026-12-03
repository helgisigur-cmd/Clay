import * as THREE from 'three';

/**
 * Touch-first camera.
 *
 *   one finger / stylus / left mouse drag   orbit
 *   two-finger drag / pinch / twist         pan / zoom / roll
 *   two-finger tap / three-finger tap       undo / redo (reported via callbacks)
 *   right or middle mouse drag, wheel       pan, zoom (desktop)
 *
 * A one-finger drag that starts on the model can be claimed by a brush
 * (`onStrokeStart` returns true). If a second finger lands during it, the
 * brush is told (`onStrokeInterrupt`) and the camera takes both fingers.
 *
 * The camera only redraws when something moves: `onChange` asks for a frame.
 */
export interface TouchCameraOptions {
  onChange(): void;
  onTwoFingerTap?(): void;
  onThreeFingerTap?(): void;
  onStrokeStart?(e: PointerEvent): boolean;
  onStrokeMove?(e: PointerEvent): void;
  onStrokeEnd?(e: PointerEvent): void;
  onStrokeInterrupt?(): void;
  /** Mouse or pen moving with nothing pressed (to show the brush outline). */
  onHover?(e: PointerEvent | null): void;
}

interface Pointer {
  x: number;
  y: number;
  button: number;
}

const TAP_MS = 280;
const TAP_MOVE_PX = 12;

export class TouchCamera {
  readonly target = new THREE.Vector3(0, 0.25, 0);
  private radius = 2;
  private theta = Math.PI / 5; // around Y, from +Z
  private phi = Math.PI / 2.6; // from +Y
  private roll = 0;

  private pointers = new Map<number, Pointer>();
  private gesture: { distance: number; angle: number; mid: THREE.Vector2 } | null = null;
  private tap: { count: number; start: number; moved: number } | null = null;
  private claimed: number | null = null;

  constructor(
    private camera: THREE.PerspectiveCamera,
    private element: HTMLElement,
    private options: TouchCameraOptions,
  ) {
    element.style.touchAction = 'none';
    element.addEventListener('pointerdown', this.onDown);
    element.addEventListener('pointermove', this.onMove);
    element.addEventListener('pointerup', this.onUp);
    element.addEventListener('pointercancel', this.onUp);
    element.addEventListener('pointerleave', this.onLeave);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    this.apply();
  }

  /** Point the camera at a box so the whole model is in view. */
  frame(box: THREE.Box3): void {
    const size = box.getSize(new THREE.Vector3());
    box.getCenter(this.target);
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.max(size.y, size.x / this.camera.aspect, size.z) * 0.5;
    this.radius = THREE.MathUtils.clamp((fit / Math.tan(fov / 2)) * 1.6 + size.length() * 0.3, 0.2, 200);
    this.theta = Math.PI / 5;
    this.phi = Math.PI / 2.6;
    this.roll = 0;
    this.apply();
  }

  /** Close in on a small box (a face, a hand), keeping the angle the camera looks from. */
  focus(box: THREE.Box3): void {
    const size = box.getSize(new THREE.Vector3());
    box.getCenter(this.target);
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.max(size.y, size.x / this.camera.aspect, size.z) * 0.5;
    this.radius = THREE.MathUtils.clamp((fit / Math.tan(fov / 2)) * 2.6 + size.length() * 0.4, 0.05, 200);
    this.apply();
  }

  /** How far the camera has gone round the model, in radians (0 = looking at the front), -π..π. */
  get turn(): number {
    return Math.atan2(Math.sin(this.theta), Math.cos(this.theta));
  }

  set turn(angle: number) {
    this.theta = angle;
    this.apply();
  }

  /** Move the point the camera looks at up or down (metres), keeping the angle and distance. */
  set height(y: number) {
    this.target.y = y;
    this.apply();
  }

  /** Turn around a new point (keeps the distance and angle). */
  lookAt(point: THREE.Vector3): void {
    this.target.copy(point);
    this.apply();
  }

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.onDown);
    this.element.removeEventListener('pointermove', this.onMove);
    this.element.removeEventListener('pointerup', this.onUp);
    this.element.removeEventListener('pointercancel', this.onUp);
    this.element.removeEventListener('pointerleave', this.onLeave);
    this.element.removeEventListener('wheel', this.onWheel);
  }

  private apply(): void {
    const s = new THREE.Spherical(this.radius, this.phi, this.theta);
    this.camera.position.setFromSpherical(s).add(this.target);
    this.camera.near = Math.max(0.005, this.radius / 200);
    this.camera.far = this.radius * 200;
    this.camera.updateProjectionMatrix();
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
    this.camera.rotateZ(this.roll);
    this.options.onChange();
  }

  private orbit(dx: number, dy: number): void {
    // Screen movement is turned by the camera's roll so dragging still feels natural.
    const c = Math.cos(this.roll);
    const s = Math.sin(this.roll);
    const rx = dx * c + dy * s;
    const ry = -dx * s + dy * c;
    const speed = (2 * Math.PI) / Math.max(this.element.clientHeight, 300);
    this.theta -= rx * speed;
    this.phi = THREE.MathUtils.clamp(this.phi - ry * speed, 0.05, Math.PI - 0.05);
  }

  private pan(dx: number, dy: number): void {
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const perPixel = (2 * this.radius * Math.tan(fov / 2)) / Math.max(this.element.clientHeight, 1);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.target.addScaledVector(right, -dx * perPixel).addScaledVector(up, dy * perPixel);
  }

  private zoom(factor: number): void {
    this.radius = THREE.MathUtils.clamp(this.radius * factor, 0.05, 500);
  }

  private twoFingerState() {
    const [a, b] = [...this.pointers.values()].slice(0, 2);
    return {
      distance: Math.hypot(b.x - a.x, b.y - a.y),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      mid: new THREE.Vector2((a.x + b.x) / 2, (a.y + b.y) / 2),
    };
  }

  private onDown = (e: PointerEvent) => {
    this.element.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
    this.options.onHover?.(null);
    if (this.pointers.size === 1 && e.button === 0 && !e.shiftKey && this.options.onStrokeStart?.(e)) {
      this.claimed = e.pointerId;
      this.tap = null;
      return;
    }
    if (this.claimed !== null) {
      // A second finger: the camera gets the gesture, the brush lets go.
      this.options.onStrokeInterrupt?.();
      this.claimed = null;
    }
    if (e.pointerType === 'touch') {
      if (this.pointers.size === 1) this.tap = { count: 1, start: performance.now(), moved: 0 };
      else if (this.tap) this.tap.count = Math.max(this.tap.count, this.pointers.size);
    }
    this.gesture = this.pointers.size === 2 ? this.twoFingerState() : null;
  };

  private onMove = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType !== 'touch') this.options.onHover?.(e);
      return;
    }
    if (e.pointerId === this.claimed) {
      p.x = e.clientX;
      p.y = e.clientY;
      this.options.onStrokeMove?.(e);
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.tap) this.tap.moved += Math.abs(dx) + Math.abs(dy);

    if (this.pointers.size === 1) {
      if (p.button === 1 || p.button === 2 || e.shiftKey) this.pan(dx, dy);
      else this.orbit(dx, dy);
      this.apply();
    } else if (this.pointers.size === 2 && this.gesture) {
      const now = this.twoFingerState();
      this.pan(now.mid.x - this.gesture.mid.x, now.mid.y - this.gesture.mid.y);
      if (now.distance > 0 && this.gesture.distance > 0) this.zoom(this.gesture.distance / now.distance);
      let turn = now.angle - this.gesture.angle;
      if (turn > Math.PI) turn -= 2 * Math.PI;
      if (turn < -Math.PI) turn += 2 * Math.PI;
      this.roll += turn;
      this.gesture = now;
      this.apply();
    }
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (e.pointerId === this.claimed) {
      this.claimed = null;
      this.options.onStrokeEnd?.(e);
    }
    if (this.pointers.size === 0 && this.tap) {
      const quick = performance.now() - this.tap.start < TAP_MS && this.tap.moved < TAP_MOVE_PX * this.tap.count;
      if (quick && this.tap.count === 2) this.options.onTwoFingerTap?.();
      if (quick && this.tap.count === 3) this.options.onThreeFingerTap?.();
      this.tap = null;
    }
    this.gesture = this.pointers.size === 2 ? this.twoFingerState() : null;
  };

  private onLeave = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) this.options.onHover?.(null);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey) this.zoom(Math.exp(e.deltaY * 0.01)); // trackpad pinch
    else this.zoom(Math.exp(e.deltaY * 0.0015));
    this.apply();
  };
}
