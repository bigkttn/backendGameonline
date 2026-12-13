import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  PROXIMITY_RADIUS,
  getZoneAt,
  getZoneById,
  moveWithCollision,
  type Point,
} from "../game/officeMap";
import {
  findInteractableAtPoint,
  findNearestInteractable,
  findOfficePath,
  type OfficeInteractableSpot,
} from "../game/pathfinding";
import type {
  Direction,
  IOfficeEngine,
  OfficeCallbacks,
  PlayerPresence,
} from "../types/protocol";
import { Avatar3D } from "./avatar3d";
import { JuiceManager3D } from "./juice3d";
import {
  buildOfficeScene3D,
  mapToWorldX,
  mapToWorldZ,
  worldToMapX,
  worldToMapY,
  type OfficeScene3DHandle,
} from "./officeScene3d";

interface TrackedPlayer3D {
  data: PlayerPresence;
  avatar: Avatar3D;
  renderX: number; // map px
  renderY: number; // map px
  targetX: number; // map px
  targetY: number; // map px
  facingYaw: number;
  dir: Direction;
  moving: boolean;
  zone: string;
}

const WALK_SPEED_PX = 215; // px per second in map space (same feel as 2D)
const MOVE_SEND_INTERVAL = 1 / 15; // ~15 Hz throttle

function directionToYaw(dir: Direction): number {
  switch (dir) {
    case "up":
      return Math.PI;
    case "down":
      return 0;
    case "right":
      return Math.PI / 2;
    case "left":
      return -Math.PI / 2;
  }
}

function vectorToDirection(dx: number, dy: number): Direction {
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? "right" : "left";
  }
  return dy >= 0 ? "down" : "up";
}

export class OfficeEngine3D implements IOfficeEngine {
  private container: HTMLElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private timer: THREE.Timer | null = null;
  private pmremRenderTarget: THREE.WebGLRenderTarget | null = null;
  private officeHandle: OfficeScene3DHandle | null = null;
  private juice: JuiceManager3D | null = null;
  private keyLight: THREE.DirectionalLight | null = null;

  private callbacks: OfficeCallbacks | null = null;
  private selfId = "";
  private players = new Map<string, TrackedPlayer3D>();
  private pendingSetPlayers: PlayerPresence[] | null = null;
  private pendingUpserts = new Map<string, PlayerPresence>();
  private pendingRemovals = new Set<string>();
  private pendingPositions = new Map<
    string,
    { x: number; y: number; dir: Direction; moving: boolean; zone: string }
  >();
  private currentZoneId = "reception";
  private lastNearbyKey = "";

  // Input state
  private inputEnabled = true;
  private reducedMotion = false;
  private keys = new Set<string>();
  private pathQueue: Point[] = [];
  private lastWaypointDist = Infinity;
  private pathStalledTime = 0;
  private virtualVx = 0;
  private virtualVy = 0;
  private activeInteractable: OfficeInteractableSpot | null = null;
  private pendingInteractSpot: OfficeInteractableSpot | null = null;
  private sittingSpot: OfficeInteractableSpot | null = null;
  private isSitting = false;
  private footstepTimer = 0;
  private moveSendTimer = 0;
  private wasMoving = false;
  private elapsed = 0;

  // Camera orbit & follow state
  private cameraYaw = 0;
  private targetCameraYaw = 0;
  private cameraDist = 14.5;
  private targetCameraDist = 14.5;
  private camFocusPos = new THREE.Vector3(mapToWorldX(240), 0.7, mapToWorldZ(840));
  private overrideFocusTarget: THREE.Vector3 | null = null;
  private overrideFocusTimer = 0;
  private cameraTrauma = 0;

  // Pointer orbit drag state
  private isRightDragging = false;
  private lastPointerX = 0;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;

  public async init(
    container: HTMLElement,
    selfPlayer: PlayerPresence,
    callbacks: OfficeCallbacks
  ): Promise<void> {
    this.container = container;
    this.selfId = selfPlayer.user_id;
    this.callbacks = callbacks;
    this.destroyed = false;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    // 1. WebGLRenderer (r187 best practices)
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    renderer.domElement.style.userSelect = "none";
    const domStyle = renderer.domElement.style as CSSStyleDeclaration & {
      webkitUserSelect?: string;
      webkitTouchCallout?: string;
    };
    domStyle.webkitUserSelect = "none";
    domStyle.webkitTouchCallout = "none";
    container.replaceChildren(renderer.domElement);
    this.renderer = renderer;

    // 2. Scene + Indoor PBR Environment (RoomEnvironment via PMREMGenerator)
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f172a);
    scene.fog = new THREE.FogExp2(0x0f172a, 0.0075);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.pmremRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = this.pmremRenderTarget.texture;
    scene.environmentIntensity = 0.55;
    roomEnv.dispose();
    pmrem.dispose();
    this.scene = scene;

    // 3. Camera
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 140);
    this.camera = camera;

    // 4. Lighting Rig
    const hemi = new THREE.HemisphereLight(0xc7d2fe, 0x1e293b, 0.9);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.3);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.03;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 55;
    keyLight.shadow.camera.left = -18;
    keyLight.shadow.camera.right = 18;
    keyLight.shadow.camera.top = 18;
    keyLight.shadow.camera.bottom = -18;
    scene.add(keyLight);
    scene.add(keyLight.target);
    this.keyLight = keyLight;

    // Warm no-shadow accent light in the Cafe / Lounge
    const cafeLight = new THREE.PointLight(0xf59e0b, 8, 16, 1.5);
    cafeLight.position.set(mapToWorldX(1040), 3.6, mapToWorldZ(810));
    cafeLight.castShadow = false;
    scene.add(cafeLight);

    // Subtle cool accent light in Meeting A
    const meetingLight = new THREE.PointLight(0xa855f7, 5, 14, 1.6);
    meetingLight.position.set(mapToWorldX(1290), 3.4, mapToWorldZ(170));
    meetingLight.castShadow = false;
    scene.add(meetingLight);

    // 5. Build 3D Office Map & FX layer
    this.officeHandle = buildOfficeScene3D();
    scene.add(this.officeHandle.root);

    this.juice = new JuiceManager3D();
    this.juice.setReducedMotion(this.reducedMotion);
    scene.add(this.juice.root);

    // 6. Spawn self player & snap camera
    this.upsertPlayer(selfPlayer);
    const selfZone = getZoneAt(selfPlayer.x, selfPlayer.y);
    this.currentZoneId = selfZone.id;
    this.camFocusPos.set(mapToWorldX(selfPlayer.x), 0.7, mapToWorldZ(selfPlayer.y));
    this.updateCameraTransform(1);
    this.updateKeyLightFollow();
    this.updateInteractable(selfPlayer.x, selfPlayer.y);

    // Flush any updates queued prior to init completion
    if (this.pendingSetPlayers) {
      const queued = this.pendingSetPlayers;
      this.pendingSetPlayers = null;
      this.setPlayers(queued);
    }
    if (this.pendingUpserts.size > 0) {
      for (const p of this.pendingUpserts.values()) {
        if (!this.pendingRemovals.has(p.user_id)) {
          this.upsertPlayer(p);
        }
      }
      this.pendingUpserts.clear();
    }
    if (this.pendingRemovals.size > 0) {
      for (const uid of this.pendingRemovals) {
        this.removePlayer(uid);
      }
      this.pendingRemovals.clear();
    }

    // 7. Expose verification & debugging globals (Three.js + existing officeApp contract)
    Object.assign(window, {
      renderer,
      scene,
      officeApp: {
        mode: "3d",
        renderer: { name: "webgl" },
        ticker: { started: true },
        stage: { children: scene.children },
        canvas: renderer.domElement,
      },
    });

    // 8. Input & Resize Listeners
    this.attachEvents();

    // 9. Start r187 Timer animation loop
    const timer = new THREE.Timer();
    timer.connect(document);
    this.timer = timer;

    renderer.setAnimationLoop(() => {
      if (this.destroyed) return;
      timer.update();
      const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
      this.tick(dt);
      renderer.render(scene, camera);
    });
  }

  public setPlayers(players: PlayerPresence[]): void {
    if (this.destroyed) return;
    if (!this.scene) {
      this.pendingSetPlayers = players;
      this.pendingUpserts.clear();
      this.pendingRemovals.clear();
      return;
    }
    const incomingIds = new Set<string>();
    for (const p of players) {
      incomingIds.add(p.user_id);
      this.upsertPlayer(p);
    }
    for (const existingId of Array.from(this.players.keys())) {
      if (existingId !== this.selfId && !incomingIds.has(existingId)) {
        this.removePlayer(existingId);
      }
    }
    this.updateProximity();
  }

  public upsertPlayer(player: PlayerPresence): void {
    if (this.destroyed) return;
    if (!this.scene) {
      this.pendingRemovals.delete(player.user_id);
      this.pendingUpserts.set(player.user_id, player);
      return;
    }

    const safeX = Number.isFinite(player.x) ? player.x : 240;
    const safeY = Number.isFinite(player.y) ? player.y : 840;
    const safePlayer: PlayerPresence = { ...player, x: safeX, y: safeY };

    const isSelf = safePlayer.user_id === this.selfId;
    const existing = this.players.get(safePlayer.user_id);

    if (existing) {
      if (existing.avatar.root.parent !== this.scene) {
        this.scene.add(existing.avatar.root);
      }
      existing.avatar.root.visible = true;
      existing.data = isSelf
        ? {
            ...safePlayer,
            x: existing.renderX,
            y: existing.renderY,
            dir: existing.dir,
            moving: existing.moving,
            zone: existing.zone,
          }
        : { ...safePlayer };
      existing.avatar.updateAppearance(existing.data);
      if (!isSelf) {
        existing.targetX = safeX;
        existing.targetY = safeY;
        existing.dir = safePlayer.dir;
        existing.moving = safePlayer.moving;
        existing.zone = safePlayer.zone;
        existing.facingYaw = directionToYaw(safePlayer.dir);
        if (Math.hypot(safeX - existing.renderX, safeY - existing.renderY) > 260) {
          existing.renderX = safeX;
          existing.renderY = safeY;
          existing.avatar.root.position.set(mapToWorldX(safeX), 0, mapToWorldZ(safeY));
        }
      }
      return;
    }

    const pendingPos = this.pendingPositions.get(safePlayer.user_id);
    this.pendingPositions.delete(safePlayer.user_id);
    const startX = pendingPos ? pendingPos.x : safeX;
    const startY = pendingPos ? pendingPos.y : safeY;
    const startDir = pendingPos ? pendingPos.dir : safePlayer.dir;
    const startMoving = isSelf ? false : pendingPos ? pendingPos.moving : safePlayer.moving;
    const startZone = pendingPos ? pendingPos.zone : safePlayer.zone;

    const avatar = new Avatar3D(safePlayer, isSelf);
    avatar.root.position.set(mapToWorldX(startX), 0, mapToWorldZ(startY));
    avatar.root.visible = true;
    const initYaw = directionToYaw(startDir);
    avatar.bodyPivot.rotation.y = initYaw;
    this.scene.add(avatar.root);

    this.players.set(safePlayer.user_id, {
      data: { ...safePlayer, x: startX, y: startY, dir: startDir, moving: startMoving, zone: startZone },
      avatar,
      renderX: startX,
      renderY: startY,
      targetX: startX,
      targetY: startY,
      facingYaw: initYaw,
      dir: startDir,
      moving: startMoving,
      zone: startZone,
    });
    this.updateProximity();
  }

  public updatePlayerPosition(
    userId: string,
    x: number,
    y: number,
    dir: Direction,
    moving: boolean,
    zone: string
  ): void {
    if (userId === this.selfId) return;
    const tracked = this.players.get(userId);
    if (!tracked) {
      this.pendingPositions.set(userId, { x, y, dir, moving, zone });
      return;
    }

    const dx = x - tracked.targetX;
    const dy = y - tracked.targetY;
    tracked.targetX = x;
    tracked.targetY = y;
    tracked.dir = dir;
    tracked.moving = moving;
    tracked.zone = zone;
    tracked.data.x = x;
    tracked.data.y = y;
    tracked.data.dir = dir;
    tracked.data.moving = moving;
    tracked.data.zone = zone;
    if (Math.hypot(dx, dy) > 1.5) {
      tracked.facingYaw = Math.atan2(dx, dy);
    } else {
      tracked.facingYaw = directionToYaw(dir);
    }
  }

  public removePlayer(userId: string): void {
    if (userId === this.selfId) return;
    if (!this.scene) {
      this.pendingUpserts.delete(userId);
      this.pendingPositions.delete(userId);
      this.pendingRemovals.add(userId);
      return;
    }
    const tracked = this.players.get(userId);
    if (!tracked) return;
    this.scene.remove(tracked.avatar.root);
    tracked.avatar.dispose();
    this.players.delete(userId);
    this.pendingPositions.delete(userId);
    this.updateProximity();
  }

  public triggerEmote(userId: string, emote: string): void {
    const tracked = this.players.get(userId);
    if (!tracked) return;
    tracked.avatar.triggerSquash(0.24);
    this.juice?.spawnEmote(mapToWorldX(tracked.renderX), mapToWorldZ(tracked.renderY), emote);
  }

  public triggerAttendanceEffect(userId: string, eventType: string): void {
    const tracked = this.players.get(userId);
    if (!tracked) return;
    tracked.avatar.triggerSquash(0.32);
    this.juice?.spawnAttendanceBurst(
      mapToWorldX(tracked.renderX),
      mapToWorldZ(tracked.renderY),
      eventType
    );
    if (userId === this.selfId && !this.reducedMotion) {
      this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.32);
    }
  }

  public focusOnPlayer(userId: string): void {
    const tracked = this.players.get(userId);
    if (!tracked) return;
    this.overrideFocusTarget = new THREE.Vector3(
      mapToWorldX(tracked.renderX),
      0.7,
      mapToWorldZ(tracked.renderY)
    );
    this.overrideFocusTimer = 2.0;
  }

  public teleportToZone(zoneId: string): void {
    const zone = getZoneById(zoneId);
    const self = this.players.get(this.selfId);
    if (!zone || !self) return;

    this.pathQueue = [];
    this.juice?.hideDestination();
    this.overrideFocusTarget = null;
    if (this.isSitting || this.sittingSpot) {
      this.isSitting = false;
      this.sittingSpot = null;
      self.avatar.setSitting(false);
    }

    self.renderX = zone.spawnPoint.x;
    self.renderY = zone.spawnPoint.y;
    self.targetX = zone.spawnPoint.x;
    self.targetY = zone.spawnPoint.y;
    self.moving = false;
    self.dir = "down";
    self.facingYaw = 0;
    self.zone = zone.id;
    self.data.x = zone.spawnPoint.x;
    self.data.y = zone.spawnPoint.y;
    self.data.moving = false;
    self.data.dir = "down";
    self.data.zone = zone.id;
    self.avatar.root.position.set(mapToWorldX(self.renderX), 0, mapToWorldZ(self.renderY));
    self.avatar.triggerSquash(0.24);

    if (this.currentZoneId !== zone.id) {
      this.currentZoneId = zone.id;
      this.callbacks?.onZoneChange(zone.id, zone.label);
    }

    this.callbacks?.onMove(
      Math.round(self.renderX),
      Math.round(self.renderY),
      self.dir,
      false,
      zone.id
    );
    this.updateProximity();
    this.updateInteractable(self.renderX, self.renderY);
  }

  public setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.pathQueue = [];
      this.virtualVx = 0;
      this.virtualVy = 0;
      this.juice?.hideDestination();
    }
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    this.juice?.setReducedMotion(enabled);
  }

  public setVirtualMoveVector(vx: number, vy: number): void {
    if (!this.inputEnabled) return;
    const mag = Math.hypot(vx, vy);
    if (mag > 1) {
      this.virtualVx = vx / mag;
      this.virtualVy = vy / mag;
    } else {
      this.virtualVx = vx;
      this.virtualVy = vy;
    }
    if (Math.hypot(this.virtualVx, this.virtualVy) > 0.05) {
      this.pendingInteractSpot = null;
      this.pathQueue = [];
      this.juice?.hideDestination();
    }
  }

  public triggerInteract(): void {
    const self = this.players.get(this.selfId);
    if (!self || !this.inputEnabled) return;
    if (this.sittingSpot && (!this.activeInteractable || this.sittingSpot.id === this.activeInteractable.id)) {
      this.standUp(self, true);
      return;
    }
    const spot = this.activeInteractable;
    if (!spot) return;
    this.interactWithSpot(spot);
  }

  private standUp(self: TrackedPlayer3D, emitMove: boolean): void {
    if (!this.sittingSpot) return;
    const spot = this.sittingSpot;
    this.sittingSpot = null;
    this.isSitting = false;
    self.avatar.setSitting(false);

    self.renderX = spot.approachX;
    self.renderY = spot.approachY;
    self.targetX = spot.approachX;
    self.targetY = spot.approachY;
    self.moving = false;
    self.data.x = spot.approachX;
    self.data.y = spot.approachY;
    self.data.moving = false;
    self.avatar.root.position.set(mapToWorldX(self.renderX), 0, mapToWorldZ(self.renderY));

    const zone = getZoneAt(self.renderX, self.renderY);
    self.zone = zone.id;
    self.data.zone = zone.id;
    if (this.currentZoneId !== zone.id) {
      this.currentZoneId = zone.id;
      this.callbacks?.onZoneChange(zone.id, zone.label);
    }

    if (emitMove) {
      self.avatar.triggerSquash(0.16);
      this.callbacks?.onMove(
        Math.round(self.renderX),
        Math.round(self.renderY),
        self.dir,
        false,
        self.zone
      );
      this.updateInteractable(self.renderX, self.renderY);
    }
  }

  private interactWithSpot(spot: OfficeInteractableSpot): void {
    const self = this.players.get(this.selfId);
    if (!self || !this.inputEnabled) return;

    this.pendingInteractSpot = null;
    this.pathQueue = [];
    this.juice?.hideDestination();
    this.overrideFocusTarget = null;

    self.renderX = spot.seatX;
    self.renderY = spot.seatY;
    self.targetX = spot.seatX;
    self.targetY = spot.seatY;
    self.dir = spot.facing;
    self.facingYaw = directionToYaw(spot.facing);
    self.moving = false;
    self.data.x = spot.seatX;
    self.data.y = spot.seatY;
    self.data.dir = spot.facing;
    self.data.moving = false;
    self.avatar.root.position.set(mapToWorldX(self.renderX), 0, mapToWorldZ(self.renderY));

    const sitKind = spot.kind === "desk" || spot.kind === "meeting" || spot.kind === "sofa";
    this.isSitting = sitKind;
    this.sittingSpot = sitKind ? spot : null;
    self.avatar.setSitting(sitKind);

    const zone = getZoneAt(self.renderX, self.renderY);
    self.zone = zone.id;
    self.data.zone = zone.id;
    if (this.currentZoneId !== zone.id) {
      this.currentZoneId = zone.id;
      this.callbacks?.onZoneChange(zone.id, zone.label);
    }

    self.avatar.triggerSquash(0.28);
    const wx = mapToWorldX(self.renderX);
    const wz = mapToWorldZ(self.renderY);
    this.juice?.spawnInteractBurst(wx, wz, spot.kind);
    this.juice?.spawnEmote(wx, wz, spot.emote);
    this.targetCameraDist = Math.min(this.targetCameraDist, 11.5);

    this.callbacks?.onMove(
      Math.round(self.renderX),
      Math.round(self.renderY),
      self.dir,
      false,
      self.zone
    );
    this.callbacks?.onInteract?.(spot);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.detachEvents();

    if (this.renderer) {
      this.renderer.setAnimationLoop(null);
    }
    this.timer?.dispose();
    this.timer = null;

    for (const tracked of this.players.values()) {
      this.scene?.remove(tracked.avatar.root);
      tracked.avatar.dispose();
    }
    this.players.clear();

    this.officeHandle?.dispose();
    this.officeHandle = null;
    this.juice?.dispose();
    this.juice = null;
    this.pmremRenderTarget?.dispose();
    this.pmremRenderTarget = null;

    if (this.renderer) {
      const dom = this.renderer.domElement;
      if (dom.parentElement === this.container) {
        this.container?.removeChild(dom);
      }
      this.renderer.dispose();
      this.renderer = null;
    }

    const g = window as unknown as Record<string, unknown>;
    delete g.renderer;
    delete g.scene;
    delete g.officeApp;

    this.scene = null;
    this.camera = null;
    this.container = null;
    this.callbacks = null;
  }

  private tick(dt: number): void {
    this.elapsed += dt;

    // 1. Camera Q/E keyboard rotation
    if (this.inputEnabled) {
      if (this.keys.has("KeyQ")) this.targetCameraYaw -= 1.85 * dt;
      if (this.keys.has("KeyE")) this.targetCameraYaw += 1.85 * dt;
    }

    // 2. Step local player movement (camera-relative WASD/Arrows or click-to-walk)
    const self = this.players.get(this.selfId);
    if (self) {
      let rawRight = 0;
      let rawForward = 0;
      if (this.inputEnabled) {
        if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) rawForward += 1;
        if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) rawForward -= 1;
        if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) rawRight += 1;
        if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) rawRight -= 1;
      }

      let vx = 0;
      let vy = 0;
      if (rawRight !== 0 || rawForward !== 0) {
        this.pendingInteractSpot = null;
        this.pathQueue = [];
        this.juice?.hideDestination();
        this.overrideFocusTarget = null;

        const len = Math.hypot(rawRight, rawForward);
        const nr = rawRight / len;
        const nf = rawForward / len;

        // Forward on XZ = (-sin(yaw), -cos(yaw)); Right on XZ = (cos(yaw), -sin(yaw))
        const sinY = Math.sin(this.cameraYaw);
        const cosY = Math.cos(this.cameraYaw);
        vx = (nr * cosY - nf * sinY) * WALK_SPEED_PX;
        vy = (-nr * sinY - nf * cosY) * WALK_SPEED_PX;
      } else if (this.inputEnabled && Math.hypot(this.virtualVx, this.virtualVy) > 0.05) {
        this.pendingInteractSpot = null;
        this.pathQueue = [];
        this.juice?.hideDestination();
        this.overrideFocusTarget = null;

        const nr = this.virtualVx;
        const nf = -this.virtualVy;
        const sinY = Math.sin(this.cameraYaw);
        const cosY = Math.cos(this.cameraYaw);
        vx = (nr * cosY - nf * sinY) * WALK_SPEED_PX;
        vy = (-nr * sinY - nf * cosY) * WALK_SPEED_PX;
      } else if (this.pathQueue.length > 0 && this.inputEnabled) {
        let advanced = false;
        while (this.pathQueue.length > 0) {
          const wp = this.pathQueue[0];
          if (Math.hypot(wp.x - self.renderX, wp.y - self.renderY) <= 7) {
            this.pathQueue.shift();
            this.lastWaypointDist = Infinity;
            this.pathStalledTime = 0;
            advanced = true;
          } else {
            break;
          }
        }
        if (this.pathQueue.length === 0) {
          this.juice?.hideDestination();
          if (
            this.pendingInteractSpot &&
            Math.hypot(
              this.pendingInteractSpot.approachX - self.renderX,
              this.pendingInteractSpot.approachY - self.renderY
            ) <= 56
          ) {
            const spot = this.pendingInteractSpot;
            this.pendingInteractSpot = null;
            this.interactWithSpot(spot);
          } else {
            this.pendingInteractSpot = null;
          }
        } else {
          if (advanced) {
            this.juice?.showPath(
              mapToWorldX(self.renderX),
              mapToWorldZ(self.renderY),
              this.pathQueue.map((p) => ({ x: mapToWorldX(p.x), z: mapToWorldZ(p.y) }))
            );
          }
          const wp = this.pathQueue[0];
          const dx = wp.x - self.renderX;
          const dy = wp.y - self.renderY;
          const dist = Math.hypot(dx, dy);
          if (dist < this.lastWaypointDist - 1.2) {
            this.lastWaypointDist = dist;
            this.pathStalledTime = 0;
          } else {
            this.pathStalledTime += dt;
            if (this.pathStalledTime > 0.55) {
              this.pathQueue = [];
              this.juice?.hideDestination();
            }
          }
          if (this.pathQueue.length > 0 && dist > 0.01) {
            vx = (dx / dist) * WALK_SPEED_PX;
            vy = (dy / dist) * WALK_SPEED_PX;
          }
        }
      }

      const moving = Math.hypot(vx, vy) > 1;
      if (moving) {
        if (this.sittingSpot) {
          this.standUp(self, false);
        } else if (this.isSitting) {
          this.isSitting = false;
          self.avatar.setSitting(false);
        }

        const moved = moveWithCollision(self.renderX, self.renderY, vx * dt, vy * dt);
        const actualDx = moved.x - self.renderX;
        const actualDy = moved.y - self.renderY;
        self.renderX = moved.x;
        self.renderY = moved.y;
        self.targetX = moved.x;
        self.targetY = moved.y;
        self.data.x = moved.x;
        self.data.y = moved.y;
        self.dir = vectorToDirection(vx, vy);
        self.facingYaw = Math.atan2(vx, vy);
        self.moving = Math.hypot(actualDx, actualDy) > 0.05;

        if (self.moving) {
          this.footstepTimer += dt;
          if (this.footstepTimer >= 0.25) {
            this.footstepTimer = 0;
            this.juice?.spawnFootstepDust(mapToWorldX(self.renderX), mapToWorldZ(self.renderY));
          }
        }

        if (moved.blockedX && moved.blockedY && this.pathQueue.length > 0) {
          this.pathQueue = [];
          this.juice?.hideDestination();
        }

        const zone = getZoneAt(self.renderX, self.renderY);
        self.zone = zone.id;
        self.data.zone = zone.id;
        if (zone.id !== this.currentZoneId) {
          this.currentZoneId = zone.id;
          this.callbacks?.onZoneChange(zone.id, zone.label);
        }
      } else {
        this.footstepTimer = 0.2;
        self.moving = false;
      }

      this.updateInteractable(self.renderX, self.renderY);

      // Throttled WS broadcast
      this.moveSendTimer += dt;
      if (self.moving && this.moveSendTimer >= MOVE_SEND_INTERVAL) {
        this.moveSendTimer = 0;
        this.callbacks?.onMove(
          Math.round(self.renderX),
          Math.round(self.renderY),
          self.dir,
          true,
          self.zone
        );
      } else if (!self.moving && this.wasMoving) {
        this.moveSendTimer = 0;
        this.callbacks?.onMove(
          Math.round(self.renderX),
          Math.round(self.renderY),
          self.dir,
          false,
          self.zone
        );
      }
      this.wasMoving = self.moving;
    }

    // 3. Interpolate & animate all avatars
    const interpFactor = 1 - Math.exp(-12 * dt);
    for (const [uid, tracked] of this.players) {
      if (uid !== this.selfId) {
        const dx = tracked.targetX - tracked.renderX;
        const dy = tracked.targetY - tracked.renderY;
        if (Math.hypot(dx, dy) > 260) {
          tracked.renderX = tracked.targetX;
          tracked.renderY = tracked.targetY;
        } else {
          tracked.renderX += dx * interpFactor;
          tracked.renderY += dy * interpFactor;
        }
      }
      tracked.avatar.root.position.set(
        mapToWorldX(tracked.renderX),
        0,
        mapToWorldZ(tracked.renderY)
      );
      tracked.avatar.setFacingAngle(tracked.facingYaw, dt);
      tracked.avatar.animate(
        dt,
        tracked.moving,
        this.reducedMotion,
        tracked.data.mic_on,
        this.elapsed
      );
    }

    // 4. Update proximity, camera, shadow light, and FX
    this.updateProximity();
    this.updateCameraTransform(dt);
    this.updateKeyLightFollow();
    this.juice?.update(dt);
  }

  private updateCameraTransform(dt: number): void {
    if (!this.camera) return;

    const smooth = this.reducedMotion ? 1 : 1 - Math.exp(-8.5 * dt);
    this.cameraYaw += (this.targetCameraYaw - this.cameraYaw) * smooth;
    this.cameraDist += (this.targetCameraDist - this.cameraDist) * smooth;

    let desiredTarget = this.camFocusPos;
    if (this.overrideFocusTarget) {
      this.overrideFocusTimer -= dt;
      if (this.overrideFocusTimer <= 0) {
        this.overrideFocusTarget = null;
      } else {
        desiredTarget = this.overrideFocusTarget;
      }
    }

    const self = this.players.get(this.selfId);
    if (!this.overrideFocusTarget && self) {
      desiredTarget = new THREE.Vector3(
        mapToWorldX(self.renderX),
        0.75,
        mapToWorldZ(self.renderY)
      );
    }

    this.camFocusPos.lerp(desiredTarget, this.reducedMotion ? 1 : 1 - Math.exp(-7 * dt));

    // Pitch ~46 deg isometric/3rd-person feel
    const pitch = 0.82;
    const horiz = Math.cos(pitch) * this.cameraDist;
    const vert = Math.sin(pitch) * this.cameraDist;

    let shakeX = 0;
    let shakeY = 0;
    if (this.cameraTrauma > 0 && !this.reducedMotion) {
      this.cameraTrauma = Math.max(0, this.cameraTrauma - 1.8 * dt);
      const s = this.cameraTrauma * this.cameraTrauma * 0.28;
      shakeX = Math.sin(this.elapsed * 42) * s;
      shakeY = Math.cos(this.elapsed * 37) * s;
    }

    this.camera.position.set(
      this.camFocusPos.x + Math.sin(this.cameraYaw) * horiz + shakeX,
      this.camFocusPos.y + vert + shakeY,
      this.camFocusPos.z + Math.cos(this.cameraYaw) * horiz
    );
    this.camera.lookAt(this.camFocusPos);
  }

  private updateKeyLightFollow(): void {
    if (!this.keyLight) return;
    this.keyLight.target.position.set(this.camFocusPos.x, 0, this.camFocusPos.z);
    this.keyLight.position.set(this.camFocusPos.x + 12, 22, this.camFocusPos.z + 10);
  }

  private updateProximity(): void {
    const self = this.players.get(this.selfId);
    if (!self || !this.callbacks) return;

    const nearby: string[] = [];
    for (const [uid, other] of this.players) {
      if (uid === this.selfId) continue;
      const d = Math.hypot(other.renderX - self.renderX, other.renderY - self.renderY);
      if (d <= PROXIMITY_RADIUS) {
        nearby.push(uid);
      }
    }
    nearby.sort();
    const key = nearby.join(",");
    if (key !== this.lastNearbyKey) {
      this.lastNearbyKey = key;
      this.callbacks.onProximityChange(nearby);
    }
  }

  // --- DOM Event Handlers ---

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.inputEnabled) return;
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        (active as HTMLElement).isContentEditable)
    ) {
      return;
    }
    this.keys.add(e.code);
    if (e.code === "KeyF" && !e.repeat) {
      this.triggerInteract();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onWindowBlur = (): void => {
    this.keys.clear();
    this.virtualVx = 0;
    this.virtualVy = 0;
    this.isRightDragging = false;
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.renderer || !this.camera || !this.officeHandle) return;
    if (e.button === 2) {
      this.isRightDragging = true;
      this.lastPointerX = e.clientX;
      return;
    }
    if (e.button !== 0 || !this.inputEnabled) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // 1. Check avatar hits first
    const hitTargets: THREE.Object3D[] = [];
    for (const tracked of this.players.values()) {
      hitTargets.push(tracked.avatar.hitMesh);
    }
    const avatarHits = this.raycaster.intersectObjects(hitTargets, false);
    if (avatarHits.length > 0) {
      const uid = avatarHits[0].object.userData.userId as string | undefined;
      if (uid) {
        this.callbacks?.onPlayerClick(uid);
        return;
      }
    }

    // 2. Raycast onto office floor & furniture (click directly on chairs/sofas to walk & sit!)
    const allHits = this.raycaster.intersectObject(this.officeHandle.root, true);
    const meshHit = allHits.find((h) => h.object instanceof THREE.Mesh);
    if (meshHit) {
      const self = this.players.get(this.selfId);
      if (!self) return;
      const pt = meshHit.point;
      const mapX = worldToMapX(pt.x);
      const mapY = worldToMapY(pt.z);

      const clickedSpot = findInteractableAtPoint(mapX, mapY, 44);
      if (clickedSpot) {
        this.pendingInteractSpot = clickedSpot;
        const startX = this.sittingSpot ? this.sittingSpot.approachX : self.renderX;
        const startY = this.sittingSpot ? this.sittingSpot.approachY : self.renderY;
        if (Math.hypot(clickedSpot.approachX - startX, clickedSpot.approachY - startY) <= 14) {
          this.interactWithSpot(clickedSpot);
          return;
        }
        const path = findOfficePath(startX, startY, clickedSpot.approachX, clickedSpot.approachY);
        if (path.length === 0) {
          this.interactWithSpot(clickedSpot);
          return;
        }
        this.pathQueue = path;
        this.lastWaypointDist = Infinity;
        this.pathStalledTime = 0;
        this.overrideFocusTarget = null;
        this.juice?.showDestination(mapToWorldX(clickedSpot.approachX), mapToWorldZ(clickedSpot.approachY));
        this.juice?.showPath(
          mapToWorldX(startX),
          mapToWorldZ(startY),
          path.map((p) => ({ x: mapToWorldX(p.x), z: mapToWorldZ(p.y) }))
        );
        return;
      }

      this.pendingInteractSpot = null;
      const startX = this.sittingSpot ? this.sittingSpot.approachX : self.renderX;
      const startY = this.sittingSpot ? this.sittingSpot.approachY : self.renderY;
      const path = findOfficePath(startX, startY, mapX, mapY);
      if (path.length === 0) return;
      this.pathQueue = path;
      this.lastWaypointDist = Infinity;
      this.pathStalledTime = 0;
      this.overrideFocusTarget = null;
      const dest = path[path.length - 1];
      this.juice?.showDestination(mapToWorldX(dest.x), mapToWorldZ(dest.y));
      this.juice?.showPath(
        mapToWorldX(startX),
        mapToWorldZ(startY),
        path.map((p) => ({ x: mapToWorldX(p.x), z: mapToWorldZ(p.y) }))
      );
    }
  };

  private updateInteractable(x: number, y: number): void {
    const nearest = findNearestInteractable(x, y, 104);
    const prevId = this.activeInteractable?.id ?? null;
    const nextId = nearest?.id ?? null;

    if (nearest) {
      this.juice?.showInteractRing(mapToWorldX(nearest.seatX), mapToWorldZ(nearest.seatY));
    } else {
      this.juice?.hideInteractRing();
    }

    if (prevId !== nextId) {
      this.activeInteractable = nearest;
      this.callbacks?.onInteractableChange?.(nearest);
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isRightDragging) return;
    const dx = e.clientX - this.lastPointerX;
    this.lastPointerX = e.clientX;
    this.targetCameraYaw -= dx * 0.0065;
  };

  private onPointerUp = (): void => {
    this.isRightDragging = false;
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.inputEnabled) return;
    e.preventDefault();
    const delta = Math.sign(e.deltaY) * 1.4;
    this.targetCameraDist = Math.max(8, Math.min(24, this.targetCameraDist + delta));
  };

  private onResize = (): void => {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = Math.max(this.container.clientWidth, 320);
    const h = Math.max(this.container.clientHeight, 240);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private attachEvents(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("resize", this.onResize);

    const canvas = this.renderer?.domElement;
    if (canvas) {
      canvas.addEventListener("pointerdown", this.onPointerDown);
      canvas.addEventListener("contextmenu", this.onContextMenu);
      canvas.addEventListener("wheel", this.onWheel, { passive: false });
    }
    if (this.container && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(this.container);
    }
  }

  private detachEvents(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onWindowBlur);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("resize", this.onResize);

    const canvas = this.renderer?.domElement;
    if (canvas) {
      canvas.removeEventListener("pointerdown", this.onPointerDown);
      canvas.removeEventListener("contextmenu", this.onContextMenu);
      canvas.removeEventListener("wheel", this.onWheel);
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }
}
