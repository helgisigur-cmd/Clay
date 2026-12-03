import * as THREE from 'three';
import type { Clay } from '../core/clay';
import { TouchCamera } from './TouchCamera';

/**
 * The 3D view. It only shows what the command layer says the model is,
 * and only redraws when something changed (saves battery on tablets).
 */
export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
  private controls: TouchCamera;
  private mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private grid: THREE.GridHelper;
  private frameRequested = false;
  private resizeObserver: ResizeObserver;
  private unsubscribe: () => void;

  constructor(private container: HTMLElement, private clay: Clay) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'viewport-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#2b2a33');
    this.scene.add(new THREE.HemisphereLight('#f4efe6', '#3a3440', 1.6));
    const key = new THREE.DirectionalLight('#ffffff', 2.2);
    key.position.set(2, 4, 3);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight('#9fb4ff', 0.6);
    rim.position.set(-3, 2, -2);
    this.scene.add(rim);

    // 10 cm grid over a 4 m floor, so real-world size is easy to judge.
    this.grid = new THREE.GridHelper(4, 40, '#6d6a7c', '#45434f');
    this.scene.add(this.grid);

    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ color: '#b8a48c', roughness: 0.85, metalness: 0, flatShading: false }),
    );
    this.scene.add(this.mesh);

    this.controls = new TouchCamera(this.camera, this.renderer.domElement, {
      onChange: () => this.requestFrame(),
      onTwoFingerTap: () => clay.run('undo'),
      onThreeFingerTap: () => clay.run('redo'),
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.showModel(true);
    this.unsubscribe = clay.onChange((reason) => this.showModel(reason === 'open' || reason === 'step'));
  }

  /** Centre the camera on the model. */
  frameModel(): void {
    const geometry = this.clay.model.geometry;
    const box = geometry?.boundingBox?.clone() ?? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    this.controls.frame(box);
  }

  dispose(): void {
    this.unsubscribe();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.mesh.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private showModel(reframe: boolean): void {
    const { geometry, color } = this.clay.model;
    this.mesh.geometry = geometry ?? new THREE.BufferGeometry();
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
      this.renderer.render(this.scene, this.camera);
    });
  }
}
