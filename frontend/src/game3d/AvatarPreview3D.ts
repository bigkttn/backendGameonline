import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { PlayerPresence } from "../types/protocol";
import { Avatar3D } from "./avatar3d";

export interface AvatarPreviewOptions {
  color: string;
  accessory: string;
  displayName?: string;
}

export class AvatarPreview3D {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private timer: THREE.Timer;
  private pmremTarget: THREE.WebGLRenderTarget;
  private avatar: Avatar3D;
  private playerState: PlayerPresence;
  private disposables: Array<{ dispose(): void }> = [];
  private resizeObserver: ResizeObserver | null = null;

  private yaw = 0.25;
  private isDragging = false;
  private lastPointerX = 0;
  private elapsed = 0;
  private destroyed = false;

  constructor(container: HTMLElement, initial: AvatarPreviewOptions) {
    this.container = container;

    const width = Math.max(container.clientWidth, 180);
    const height = Math.max(container.clientHeight, 200);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.cursor = "grab";
    renderer.domElement.style.touchAction = "none";
    renderer.domElement.style.userSelect = "none";
    const style = renderer.domElement.style as CSSStyleDeclaration & {
      webkitUserSelect?: string;
      webkitTouchCallout?: string;
    };
    style.webkitUserSelect = "none";
    style.webkitTouchCallout = "none";
    container.replaceChildren(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f172a);
    this.scene = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.pmremTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = this.pmremTarget.texture;
    scene.environmentIntensity = 0.65;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 30);
    camera.position.set(0, 1.48, 4.25);
    camera.lookAt(0, 0.96, 0);
    this.camera = camera;

    const hemi = new THREE.HemisphereLight(0xc7d2fe, 0x1e293b, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.2);
    keyLight.position.set(2.5, 4.2, 3.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x818cf8, 0.9);
    rimLight.position.set(-2.5, 2.2, -2.5);
    scene.add(rimLight);

    // Pedestal disc + glowing rim ring
    const pedGeo = new THREE.CylinderGeometry(0.85, 0.95, 0.14, 32);
    const pedMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.35,
    });
    const pedMesh = new THREE.Mesh(pedGeo, pedMat);
    pedMesh.position.y = -0.07;
    pedMesh.receiveShadow = true;
    scene.add(pedMesh);
    this.disposables.push(pedGeo, pedMat);

    const ringGeo = new THREE.RingGeometry(0.78, 0.84, 36);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x6366f1,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.005;
    scene.add(ringMesh);
    this.disposables.push(ringGeo, ringMat);

    this.playerState = {
      user_id: "preview",
      username: "preview",
      display_name: initial.displayName ?? "You",
      department: "General",
      avatar_color: initial.color || "#6366F1",
      avatar_accessory: initial.accessory || "none",
      x: 0,
      y: 0,
      dir: "down",
      moving: false,
      zone: "reception",
      work_status: "working",
      mic_on: false,
      screen_sharing: false,
      voice_room: null,
    };

    this.avatar = new Avatar3D(this.playerState, false);
    this.avatar.setNameplateVisible(false);
    this.avatar.bodyPivot.rotation.y = this.yaw;
    scene.add(this.avatar.root);

    renderer.domElement.addEventListener("pointerdown", this.onPointerDown);
    renderer.domElement.addEventListener("pointermove", this.onPointerMove);
    renderer.domElement.addEventListener("pointerup", this.onPointerUp);
    renderer.domElement.addEventListener("pointercancel", this.onPointerUp);
    renderer.domElement.addEventListener("contextmenu", this.onContextMenu);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(container);
    }

    const timer = new THREE.Timer();
    timer.connect(document);
    this.timer = timer;

    renderer.setAnimationLoop(() => {
      if (this.destroyed) return;
      timer.update();
      const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
      this.elapsed += dt;
      if (!this.isDragging) {
        this.yaw += dt * 0.55;
      }
      this.avatar.setFacingAngle(this.yaw, Math.max(dt, 0.016));
      this.avatar.animate(dt, false, false, false, this.elapsed);
      renderer.render(scene, camera);
    });
  }

  public update(opts: Partial<AvatarPreviewOptions>): void {
    if (this.destroyed) return;
    if (opts.color !== undefined) {
      this.playerState.avatar_color = opts.color;
    }
    if (opts.accessory !== undefined) {
      this.playerState.avatar_accessory = opts.accessory;
    }
    if (opts.displayName !== undefined) {
      this.playerState.display_name = opts.displayName || "You";
    }
    this.avatar.updateAppearance(this.playerState);
    this.avatar.triggerSquash(0.18);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.renderer.setAnimationLoop(null);
    this.timer.dispose();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    const dom = this.renderer.domElement;
    dom.removeEventListener("pointerdown", this.onPointerDown);
    dom.removeEventListener("pointermove", this.onPointerMove);
    dom.removeEventListener("pointerup", this.onPointerUp);
    dom.removeEventListener("pointercancel", this.onPointerUp);
    dom.removeEventListener("contextmenu", this.onContextMenu);

    this.scene.remove(this.avatar.root);
    this.avatar.dispose();
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.pmremTarget.dispose();

    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
    this.renderer.dispose();
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.isDragging = true;
    this.lastPointerX = e.clientX;
    this.renderer.domElement.style.cursor = "grabbing";
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerX;
    this.lastPointerX = e.clientX;
    this.yaw += dx * 0.015;
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.isDragging = false;
    this.renderer.domElement.style.cursor = "grab";
    try {
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) {
        this.renderer.domElement.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onResize = (): void => {
    if (this.destroyed) return;
    const w = Math.max(this.container.clientWidth, 160);
    const h = Math.max(this.container.clientHeight, 160);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };
}
