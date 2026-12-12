import type { Direction, Point } from './officeMap';

const MOVEMENT_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export class InputController {
  private heldKeys = new Set<string>();
  private enabled = true;
  private pathQueue: Point[] = [];
  private lastWaypointDist = Infinity;
  private stalledTime = 0;
  private virtualVx = 0;
  private virtualVy = 0;
  private attached = false;
  private onInteractCallback: (() => void) | null = null;

  public setOnInteract(cb: (() => void) | null): void {
    this.onInteractCallback = cb;
  }

  public attach(): void {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
  }

  public detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.heldKeys.clear();
    this.pathQueue = [];
    this.virtualVx = 0;
    this.virtualVy = 0;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      // Immediately release all held keys so avatar never stays stuck walking
      this.heldKeys.clear();
      this.pathQueue = [];
      this.virtualVx = 0;
      this.virtualVy = 0;
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setVirtualMoveVector(vx: number, vy: number): void {
    const mag = Math.hypot(vx, vy);
    if (mag > 1) {
      this.virtualVx = vx / mag;
      this.virtualVy = vy / mag;
    } else {
      this.virtualVx = vx;
      this.virtualVy = vy;
    }
    if (Math.hypot(this.virtualVx, this.virtualVy) > 0.05) {
      this.clearClickTarget();
    }
  }

  public setPath(points: Point[]): void {
    if (!this.enabled) return;
    this.pathQueue = points.map((p) => ({ x: p.x, y: p.y }));
    this.lastWaypointDist = Infinity;
    this.stalledTime = 0;
  }

  public setClickTarget(target: Point): void {
    this.setPath([target]);
  }

  public clearClickTarget(): void {
    this.pathQueue = [];
    this.lastWaypointDist = Infinity;
    this.stalledTime = 0;
  }

  public getClickTarget(): Point | null {
    return this.pathQueue.length > 0 ? this.pathQueue[this.pathQueue.length - 1] : null;
  }

  public getPathQueue(): Point[] {
    return this.pathQueue;
  }

  public getMoveVector(
    currentX: number,
    currentY: number,
    dt: number,
    fallbackDir: Direction
  ): {
    vx: number;
    vy: number;
    moving: boolean;
    dir: Direction;
    arrivedOrCancelled: boolean;
    waypointAdvanced: boolean;
  } {
    if (!this.enabled) {
      return {
        vx: 0,
        vy: 0,
        moving: false,
        dir: fallbackDir,
        arrivedOrCancelled: false,
        waypointAdvanced: false,
      };
    }

    let kx = 0;
    let ky = 0;
    if (this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft')) kx -= 1;
    if (this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight')) kx += 1;
    if (this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp')) ky -= 1;
    if (this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown')) ky += 1;

    if (kx !== 0 || ky !== 0) {
      // Keyboard overrides click-to-walk
      if (this.pathQueue.length > 0) {
        this.clearClickTarget();
      }
      const len = Math.hypot(kx, ky);
      const vx = kx / len;
      const vy = ky / len;
      return {
        vx,
        vy,
        moving: true,
        dir: vectorToDirection(vx, vy, fallbackDir),
        arrivedOrCancelled: false,
        waypointAdvanced: false,
      };
    }

    const vMag = Math.hypot(this.virtualVx, this.virtualVy);
    if (vMag > 0.05) {
      if (this.pathQueue.length > 0) {
        this.clearClickTarget();
      }
      return {
        vx: this.virtualVx,
        vy: this.virtualVy,
        moving: true,
        dir: vectorToDirection(this.virtualVx, this.virtualVy, fallbackDir),
        arrivedOrCancelled: false,
        waypointAdvanced: false,
      };
    }

    if (this.pathQueue.length > 0) {
      let waypointAdvanced = false;
      while (this.pathQueue.length > 0) {
        const wp = this.pathQueue[0];
        const dist = Math.hypot(wp.x - currentX, wp.y - currentY);
        if (dist <= 7) {
          this.pathQueue.shift();
          this.lastWaypointDist = Infinity;
          this.stalledTime = 0;
          waypointAdvanced = true;
        } else {
          break;
        }
      }

      if (this.pathQueue.length === 0) {
        return {
          vx: 0,
          vy: 0,
          moving: false,
          dir: fallbackDir,
          arrivedOrCancelled: true,
          waypointAdvanced,
        };
      }

      const target = this.pathQueue[0];
      const dx = target.x - currentX;
      const dy = target.y - currentY;
      const dist = Math.hypot(dx, dy);

      if (dist < this.lastWaypointDist - 1.2) {
        this.lastWaypointDist = dist;
        this.stalledTime = 0;
      } else {
        this.stalledTime += dt;
        if (this.stalledTime > 0.55) {
          this.clearClickTarget();
          return {
            vx: 0,
            vy: 0,
            moving: false,
            dir: fallbackDir,
            arrivedOrCancelled: true,
            waypointAdvanced,
          };
        }
      }

      const vx = dx / dist;
      const vy = dy / dist;
      return {
        vx,
        vy,
        moving: true,
        dir: vectorToDirection(vx, vy, fallbackDir),
        arrivedOrCancelled: false,
        waypointAdvanced,
      };
    }

    return {
      vx: 0,
      vy: 0,
      moving: false,
      dir: fallbackDir,
      arrivedOrCancelled: false,
      waypointAdvanced: false,
    };
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT' ||
        (active as HTMLElement).isContentEditable)
    ) {
      return;
    }
    if (MOVEMENT_CODES.has(e.code)) {
      this.heldKeys.add(e.code);
    } else if (e.code === 'KeyF' && !e.repeat) {
      this.onInteractCallback?.();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (MOVEMENT_CODES.has(e.code)) {
      this.heldKeys.delete(e.code);
    }
  };

  private handleWindowBlur = (): void => {
    this.heldKeys.clear();
    this.virtualVx = 0;
    this.virtualVy = 0;
  };
}

function vectorToDirection(vx: number, vy: number, fallback: Direction): Direction {
  if (Math.abs(vx) < 0.01 && Math.abs(vy) < 0.01) return fallback;
  if (Math.abs(vx) > Math.abs(vy)) {
    return vx > 0 ? 'right' : 'left';
  }
  return vy > 0 ? 'down' : 'up';
}
