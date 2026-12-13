import { Application, Container } from 'pixi.js';
import type {
  Direction,
  IOfficeEngine,
  OfficeCallbacks,
  PlayerPresence,
} from '../types/protocol';
import { AvatarVisual, renderOfficeMap } from './assets';
import { CameraController } from './camera';
import { InputController } from './input';
import { JuiceManager } from './juice';
import {
  getZoneAt,
  getZoneById,
  moveWithCollision,
  PLAYER_RADIUS,
  PROXIMITY_RADIUS,
} from './officeMap';
import {
  findInteractableAtPoint,
  findNearestInteractable,
  findOfficePath,
  type OfficeInteractableSpot,
} from './pathfinding';

interface TrackedPlayer {
  data: PlayerPresence;
  visual: AvatarVisual;
  renderX: number;
  renderY: number;
  targetX: number;
  targetY: number;
  dir: Direction;
  moving: boolean;
  zone: string;
}

const MOVE_SPEED = 235;
const MOVE_EMIT_INTERVAL_MS = 66; // ~15 Hz

export class OfficeEngine implements IOfficeEngine {
  private app: Application | null = null;
  private container: HTMLElement | null = null;
  private callbacks: OfficeCallbacks | null = null;

  private worldLayer = new Container();
  private floorLayer = new Container();
  private furnitureLayer = new Container();
  private zoneOverlayLayer = new Container();
  private avatarLayer = new Container();
  private fxLayer = new Container();
  private hudOverlayLayer = new Container();

  private camera = new CameraController();
  private input = new InputController();
  private juice: JuiceManager | null = null;

  private players = new Map<string, TrackedPlayer>();
  private pendingSetPlayers: PlayerPresence[] | null = null;
  private pendingUpserts = new Map<string, PlayerPresence>();
  private pendingRemovals = new Set<string>();
  private pendingPositions = new Map<
    string,
    { x: number; y: number; dir: Direction; moving: boolean; zone: string }
  >();
  private selfId = '';
  private currentZoneId = '';
  private nearbyIds: string[] = [];
  private activeInteractable: OfficeInteractableSpot | null = null;
  private pendingInteractSpot: OfficeInteractableSpot | null = null;
  private sittingSpot: OfficeInteractableSpot | null = null;
  private isSitting = false;

  private elapsed = 0;
  private footstepTimer = 0;
  private lastMoveSentAt = 0;
  private wasMovingLastFrame = false;
  private reducedMotion = false;
  private initialized = false;
  private destroyed = false;

  public async init(
    container: HTMLElement,
    selfPlayer: PlayerPresence,
    callbacks: OfficeCallbacks
  ): Promise<void> {
    if (this.initialized || this.destroyed) return;

    this.container = container;
    this.callbacks = callbacks;
    this.selfId = selfPlayer.user_id;

    const app = new Application();
    await app.init({
      background: '#0F172A',
      resizeTo: container,
      antialias: true,
      preference: 'webgl',
    });

    if (this.destroyed) {
      app.destroy(true, { children: true });
      return;
    }

    this.app = app;
    this.initialized = true;

    app.canvas.style.display = 'block';
    app.canvas.style.width = '100%';
    app.canvas.style.height = '100%';
    app.canvas.style.touchAction = 'none';
    app.canvas.style.userSelect = 'none';
    const canvasStyle = app.canvas.style as CSSStyleDeclaration & {
      webkitUserSelect?: string;
      webkitTouchCallout?: string;
    };
    canvasStyle.webkitUserSelect = 'none';
    canvasStyle.webkitTouchCallout = 'none';
    container.appendChild(app.canvas);

    // Expose Pixi Application for E2E & smoke verification
    Object.assign(window, { officeApp: app });

    // Assemble layer hierarchy
    this.avatarLayer.sortableChildren = true;
    this.worldLayer.addChild(
      this.floorLayer,
      this.furnitureLayer,
      this.zoneOverlayLayer,
      this.avatarLayer,
      this.fxLayer
    );
    app.stage.addChild(this.worldLayer, this.hudOverlayLayer);

    // Render office map & zones
    renderOfficeMap(this.floorLayer, this.furnitureLayer, this.zoneOverlayLayer);
    this.juice = new JuiceManager(this.fxLayer);
    this.juice.setReducedMotion(this.reducedMotion);
    this.camera.setReducedMotion(this.reducedMotion);

    // Stage click-to-walk listener
    app.stage.eventMode = 'static';
    app.stage.hitArea = app.screen;
    app.stage.on('pointerdown', this.handleStagePointerDown);

    // Canvas wheel zoom & iOS long-press menu guard
    app.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    app.canvas.addEventListener('contextmenu', this.handleContextMenu);
    this.input.setOnInteract(() => this.triggerInteract());
    this.input.attach();

    // Initialize self player
    const initialX = Number.isFinite(selfPlayer.x) ? selfPlayer.x : 240;
    const initialY = Number.isFinite(selfPlayer.y) ? selfPlayer.y : 840;
    const clampedSelf: PlayerPresence = {
      ...selfPlayer,
      x: initialX,
      y: initialY,
    };
    this.createOrUpdateTrackedPlayer(clampedSelf, true);

    const startZone = getZoneAt(initialX, initialY);
    this.currentZoneId = startZone.id;
    this.callbacks.onZoneChange(startZone.id, startZone.label);

    this.camera.setViewport(app.screen.width, app.screen.height);
    this.camera.snapTo(initialX, initialY);
    this.updateInteractable(initialX, initialY);

    // Flush any player updates queued while async app.init() was running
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

    app.ticker.add(this.onTick);
  }

  public setPlayers(players: PlayerPresence[]): void {
    if (this.destroyed) return;
    if (!this.initialized) {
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
    for (const [id] of this.players) {
      if (id !== this.selfId && !incomingIds.has(id)) {
        this.removePlayer(id);
      }
    }
    this.updateProximity();
  }

  public upsertPlayer(player: PlayerPresence): void {
    if (this.destroyed) return;
    if (!this.initialized) {
      this.pendingRemovals.delete(player.user_id);
      this.pendingUpserts.set(player.user_id, player);
      return;
    }
    this.createOrUpdateTrackedPlayer(player, false);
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

    const dist = Math.hypot(x - tracked.renderX, y - tracked.renderY);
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

    if (dist > 320) {
      tracked.renderX = x;
      tracked.renderY = y;
    }
  }

  public removePlayer(userId: string): void {
    if (userId === this.selfId) return;
    if (!this.initialized) {
      this.pendingUpserts.delete(userId);
      this.pendingPositions.delete(userId);
      this.pendingRemovals.add(userId);
      return;
    }
    const tracked = this.players.get(userId);
    if (!tracked) return;
    tracked.visual.container.destroy({ children: true });
    this.players.delete(userId);
    this.pendingPositions.delete(userId);
    this.updateProximity();
  }

  public triggerEmote(userId: string, emote: string): void {
    const tracked = this.players.get(userId);
    if (!tracked || !this.juice) return;
    this.juice.spawnEmote(tracked.visual.emoteAnchor, emote);
    this.juice.triggerSquash(tracked.visual.squash, 0.22);
  }

  public triggerAttendanceEffect(userId: string, eventType: string): void {
    const tracked = this.players.get(userId);
    if (!tracked || !this.juice) return;
    this.juice.triggerAttendanceBurst(tracked.renderX, tracked.renderY, eventType);
    this.juice.triggerSquash(tracked.visual.squash, 0.28);

    if (userId === this.selfId && (eventType === 'clock_in' || eventType === 'clock_out')) {
      this.camera.addShake(3.2, 0.22);
    }
  }

  public focusOnPlayer(userId: string): void {
    const tracked = this.players.get(userId);
    if (!tracked) return;
    this.camera.focusOn(tracked.renderX, tracked.renderY, 1.8);
  }

  public teleportToZone(zoneId: string): void {
    const zone = getZoneById(zoneId);
    const self = this.players.get(this.selfId);
    if (!zone || !self) return;

    this.input.clearClickTarget();
    this.juice?.hideDestinationMarker();
    this.camera.clearFocus();
    if (this.isSitting || this.sittingSpot) {
      this.isSitting = false;
      this.sittingSpot = null;
      self.visual.setSitting(false);
    }

    self.renderX = zone.spawnPoint.x;
    self.renderY = zone.spawnPoint.y;
    self.targetX = zone.spawnPoint.x;
    self.targetY = zone.spawnPoint.y;
    self.moving = false;
    self.dir = 'down';
    self.zone = zone.id;
    self.data.x = zone.spawnPoint.x;
    self.data.y = zone.spawnPoint.y;
    self.data.moving = false;
    self.data.dir = 'down';
    self.data.zone = zone.id;

    this.juice?.triggerSquash(self.visual.squash, 0.22);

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
    this.input.setEnabled(enabled);
    if (!enabled) {
      this.juice?.hideDestinationMarker();
    }
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    this.camera.setReducedMotion(enabled);
    this.juice?.setReducedMotion(enabled);
  }

  public setVirtualMoveVector(vx: number, vy: number): void {
    if (!this.input.isEnabled()) return;
    this.input.setVirtualMoveVector(vx, vy);
    if (Math.hypot(vx, vy) > 0.05) {
      this.pendingInteractSpot = null;
      this.juice?.hideDestinationMarker();
    }
  }

  public triggerInteract(): void {
    const self = this.players.get(this.selfId);
    if (!self || !this.input.isEnabled()) return;
    if (this.sittingSpot && (!this.activeInteractable || this.sittingSpot.id === this.activeInteractable.id)) {
      this.standUp(self, true);
      return;
    }
    const spot = this.activeInteractable;
    if (!spot) return;
    this.interactWithSpot(spot);
  }

  private standUp(self: TrackedPlayer, emitMove: boolean): void {
    if (!this.sittingSpot) return;
    const spot = this.sittingSpot;
    this.sittingSpot = null;
    this.isSitting = false;
    self.visual.setSitting(false);

    self.renderX = spot.approachX;
    self.renderY = spot.approachY;
    self.targetX = spot.approachX;
    self.targetY = spot.approachY;
    self.moving = false;
    self.data.x = spot.approachX;
    self.data.y = spot.approachY;
    self.data.moving = false;

    const zone = getZoneAt(self.renderX, self.renderY);
    self.zone = zone.id;
    self.data.zone = zone.id;
    if (this.currentZoneId !== zone.id) {
      this.currentZoneId = zone.id;
      this.callbacks?.onZoneChange(zone.id, zone.label);
    }

    if (emitMove) {
      this.juice?.triggerSquash(self.visual.squash, 0.16);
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
    if (!self || !this.input.isEnabled()) return;

    this.pendingInteractSpot = null;
    this.input.clearClickTarget();
    this.juice?.hideDestinationMarker();
    this.camera.clearFocus();

    self.renderX = spot.seatX;
    self.renderY = spot.seatY;
    self.targetX = spot.seatX;
    self.targetY = spot.seatY;
    self.dir = spot.facing;
    self.moving = false;
    self.data.x = spot.seatX;
    self.data.y = spot.seatY;
    self.data.dir = spot.facing;
    self.data.moving = false;

    const sitKind = spot.kind === 'desk' || spot.kind === 'meeting' || spot.kind === 'sofa';
    this.isSitting = sitKind;
    this.sittingSpot = sitKind ? spot : null;
    self.visual.setSitting(sitKind);

    const zone = getZoneAt(self.renderX, self.renderY);
    self.zone = zone.id;
    self.data.zone = zone.id;
    if (this.currentZoneId !== zone.id) {
      this.currentZoneId = zone.id;
      this.callbacks?.onZoneChange(zone.id, zone.label);
    }

    this.juice?.triggerSquash(self.visual.squash, 0.25);
    this.juice?.spawnEmote(self.visual.emoteAnchor, spot.emote);
    if (spot.kind === 'coffee') {
      this.juice?.triggerAttendanceBurst(self.renderX, self.renderY, 'lunch_start');
    } else if (spot.kind === 'kiosk') {
      this.juice?.triggerAttendanceBurst(self.renderX, self.renderY, 'clock_in');
    }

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
    this.input.detach();

    if (this.app) {
      this.app.ticker.remove(this.onTick);
      this.app.stage.off('pointerdown', this.handleStagePointerDown);
      this.app.canvas.removeEventListener('wheel', this.handleWheel);
      this.app.canvas.removeEventListener('contextmenu', this.handleContextMenu);
      this.juice?.destroy();

      const globalObj = window as unknown as { officeApp?: Application };
      if (globalObj.officeApp === this.app) {
        delete globalObj.officeApp;
      }

      if (this.app.canvas.parentElement === this.container) {
        this.container?.removeChild(this.app.canvas);
      }

      this.app.destroy(true, { children: true });
      this.app = null;
    }

    this.players.clear();
    this.callbacks = null;
    this.container = null;
  }

  private createOrUpdateTrackedPlayer(player: PlayerPresence, isInitialSelf: boolean): void {
    const safeX = Number.isFinite(player.x) ? player.x : 240;
    const safeY = Number.isFinite(player.y) ? player.y : 840;
    const safePlayer: PlayerPresence = { ...player, x: safeX, y: safeY };

    const existing = this.players.get(safePlayer.user_id);
    if (existing) {
      if (existing.visual.container.parent !== this.avatarLayer) {
        this.avatarLayer.addChild(existing.visual.container);
      }
      existing.visual.container.visible = true;

      const isSelf = safePlayer.user_id === this.selfId;
      // Preserve local authoritative position for self after init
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

      if (!isSelf) {
        const dist = Math.hypot(safeX - existing.renderX, safeY - existing.renderY);
        existing.targetX = safeX;
        existing.targetY = safeY;
        existing.dir = safePlayer.dir;
        existing.moving = safePlayer.moving;
        existing.zone = safePlayer.zone;
        if (dist > 320) {
          existing.renderX = safeX;
          existing.renderY = safeY;
        }
      }

      existing.visual.updateData(existing.data);
      return;
    }

    const pendingPos = this.pendingPositions.get(safePlayer.user_id);
    this.pendingPositions.delete(safePlayer.user_id);
    const startX = pendingPos ? pendingPos.x : safeX;
    const startY = pendingPos ? pendingPos.y : safeY;
    const startDir = pendingPos ? pendingPos.dir : safePlayer.dir;
    const startMoving = isInitialSelf ? false : pendingPos ? pendingPos.moving : safePlayer.moving;
    const startZone = pendingPos ? pendingPos.zone : safePlayer.zone;

    const isSelf = safePlayer.user_id === this.selfId;
    const visual = new AvatarVisual(safePlayer, isSelf);
    visual.container.position.set(startX, startY);
    visual.container.zIndex = startY;
    visual.container.visible = true;

    visual.container.on('pointerdown', (e) => {
      e.stopPropagation();
      this.callbacks?.onPlayerClick(safePlayer.user_id);
    });

    this.avatarLayer.addChild(visual.container);
    this.players.set(safePlayer.user_id, {
      data: { ...safePlayer, x: startX, y: startY, dir: startDir, moving: startMoving, zone: startZone },
      visual,
      renderX: startX,
      renderY: startY,
      targetX: startX,
      targetY: startY,
      dir: startDir,
      moving: startMoving,
      zone: startZone,
    });
  }

  private handleStagePointerDown = (e: { global: { x: number; y: number } }): void => {
    if (!this.input.isEnabled()) return;
    const self = this.players.get(this.selfId);
    if (!self) return;
    const world = this.camera.screenToWorld(e.global.x, e.global.y);

    // Clicking directly on or right next to a chair/spot auto-walks there and sits!
    const clickedSpot = findInteractableAtPoint(world.x, world.y, 40);
    const startX = this.sittingSpot ? this.sittingSpot.approachX : self.renderX;
    const startY = this.sittingSpot ? this.sittingSpot.approachY : self.renderY;
    if (clickedSpot) {
      this.pendingInteractSpot = clickedSpot;
      if (Math.hypot(clickedSpot.approachX - startX, clickedSpot.approachY - startY) <= 14) {
        this.interactWithSpot(clickedSpot);
        return;
      }
      const path = findOfficePath(startX, startY, clickedSpot.approachX, clickedSpot.approachY);
      if (path.length === 0) {
        this.interactWithSpot(clickedSpot);
        return;
      }
      this.camera.clearFocus();
      this.input.setPath(path);
      this.juice?.showDestinationMarker(clickedSpot.approachX, clickedSpot.approachY);
      this.juice?.showPath(startX, startY, path);
      return;
    }

    this.pendingInteractSpot = null;
    const path = findOfficePath(startX, startY, world.x, world.y);
    if (path.length === 0) return;
    this.camera.clearFocus();
    this.input.setPath(path);
    const finalTarget = path[path.length - 1];
    this.juice?.showDestinationMarker(finalTarget.x, finalTarget.y);
    this.juice?.showPath(startX, startY, path);
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.camera.adjustZoom(e.deltaY);
  };

  private onTick = (ticker: { deltaMS: number }): void => {
    if (this.destroyed || !this.app) return;

    const dt = Math.min(ticker.deltaMS / 1000, 0.1);
    this.elapsed += dt;

    this.camera.setViewport(this.app.screen.width, this.app.screen.height);

    const self = this.players.get(this.selfId);
    if (self) {
      this.stepSelfPlayer(self, dt);
    }

    // Interpolate remote players & update animations
    const interpAlpha = this.reducedMotion ? 1 : 1 - Math.exp(-14 * dt);
    for (const [id, p] of this.players) {
      if (id !== this.selfId) {
        p.renderX += (p.targetX - p.renderX) * interpAlpha;
        p.renderY += (p.targetY - p.renderY) * interpAlpha;
      }

      p.visual.container.position.set(p.renderX, p.renderY);
      p.visual.container.zIndex = p.renderY;

      this.juice?.updateSquash(p.visual.squash, dt);
      p.visual.updateMotion(p.dir, p.moving, dt, this.elapsed, this.reducedMotion);
    }

    this.juice?.update(dt);

    if (self) {
      const cam = this.camera.update(self.renderX, self.renderY, dt);
      this.worldLayer.position.set(cam.worldX, cam.worldY);
      this.worldLayer.scale.set(cam.scale);
    }

    this.updateProximity();
  };

  private stepSelfPlayer(self: TrackedPlayer, dt: number): void {
    const moveOriginX = this.sittingSpot ? this.sittingSpot.approachX : self.renderX;
    const moveOriginY = this.sittingSpot ? this.sittingSpot.approachY : self.renderY;
    const move = this.input.getMoveVector(moveOriginX, moveOriginY, dt, self.dir);

    if (move.arrivedOrCancelled) {
      this.juice?.hideDestinationMarker();
      if (
        this.pendingInteractSpot &&
        Math.hypot(
          this.pendingInteractSpot.approachX - moveOriginX,
          this.pendingInteractSpot.approachY - moveOriginY
        ) <= 56
      ) {
        const spot = this.pendingInteractSpot;
        this.pendingInteractSpot = null;
        this.interactWithSpot(spot);
        this.updateInteractable(self.renderX, self.renderY);
        return;
      }
      this.pendingInteractSpot = null;
    } else if (move.waypointAdvanced) {
      this.juice?.showPath(moveOriginX, moveOriginY, this.input.getPathQueue());
    }

    if (move.moving) {
      if (!this.input.getClickTarget()) {
        this.pendingInteractSpot = null;
        this.juice?.hideDestinationMarker();
      }
      if (this.sittingSpot) {
        this.standUp(self, false);
      } else if (this.isSitting) {
        this.isSitting = false;
        self.visual.setSitting(false);
      }
      this.camera.clearFocus();

      const dx = move.vx * MOVE_SPEED * dt;
      const dy = move.vy * MOVE_SPEED * dt;
      const res = moveWithCollision(self.renderX, self.renderY, dx, dy, PLAYER_RADIUS);

      self.renderX = res.x;
      self.renderY = res.y;
      self.dir = move.dir;
      self.moving = true;

      this.footstepTimer += dt;
      if (this.footstepTimer >= 0.25) {
        this.footstepTimer = 0;
        this.juice?.spawnFootstepDust(self.renderX, self.renderY);
      }

      const zone = getZoneAt(self.renderX, self.renderY);
      self.zone = zone.id;
      self.data.x = self.renderX;
      self.data.y = self.renderY;
      self.data.dir = self.dir;
      self.data.moving = true;
      self.data.zone = zone.id;

      if (this.currentZoneId !== zone.id) {
        this.currentZoneId = zone.id;
        this.callbacks?.onZoneChange(zone.id, zone.label);
      }

      const now = performance.now();
      if (now - this.lastMoveSentAt >= MOVE_EMIT_INTERVAL_MS) {
        this.lastMoveSentAt = now;
        this.callbacks?.onMove(
          Math.round(self.renderX),
          Math.round(self.renderY),
          self.dir,
          true,
          zone.id
        );
      }
      this.wasMovingLastFrame = true;
    } else {
      this.footstepTimer = 0.2;
      self.moving = false;
      self.data.moving = false;
      if (this.wasMovingLastFrame) {
        this.wasMovingLastFrame = false;
        this.lastMoveSentAt = performance.now();
        const zone = getZoneAt(self.renderX, self.renderY);
        this.callbacks?.onMove(
          Math.round(self.renderX),
          Math.round(self.renderY),
          self.dir,
          false,
          zone.id
        );
      }
    }

    this.updateInteractable(self.renderX, self.renderY);
  }

  private updateInteractable(x: number, y: number): void {
    const nearest = findNearestInteractable(x, y, 104);
    const prevId = this.activeInteractable?.id ?? null;
    const nextId = nearest?.id ?? null;

    if (nearest) {
      this.juice?.showInteractHighlight(nearest.seatX, nearest.seatY);
    } else {
      this.juice?.hideInteractHighlight();
    }

    if (prevId !== nextId) {
      this.activeInteractable = nearest;
      this.callbacks?.onInteractableChange?.(nearest);
    }
  }

  private updateProximity(): void {
    const self = this.players.get(this.selfId);
    if (!self) return;

    const nextNearby: string[] = [];
    const rSq = PROXIMITY_RADIUS * PROXIMITY_RADIUS;

    for (const [id, other] of this.players) {
      if (id === this.selfId) continue;
      const dx = other.renderX - self.renderX;
      const dy = other.renderY - self.renderY;
      if (dx * dx + dy * dy <= rSq) {
        nextNearby.push(id);
      }
    }

    nextNearby.sort();
    if (
      nextNearby.length !== this.nearbyIds.length ||
      nextNearby.some((id, idx) => id !== this.nearbyIds[idx])
    ) {
      this.nearbyIds = nextNearby;
      this.callbacks?.onProximityChange(nextNearby);
    }
  }
}

export default OfficeEngine;
