import { MAP_HEIGHT, MAP_WIDTH } from './officeMap';

export class CameraController {
  public x = 240;
  public y = 840;
  public zoom = 1;
  private targetZoom = 1;
  private viewWidth = 1280;
  private viewHeight = 720;

  private focusTarget: { x: number; y: number; remaining: number } | null = null;
  private shakeIntensity = 0;
  private shakeRemaining = 0;
  private shakeDuration = 0;
  private shakeOffsetX = 0;
  private shakeOffsetY = 0;
  private reducedMotion = false;

  public readonly minZoom = 0.7;
  public readonly maxZoom = 1.5;

  public setViewport(width: number, height: number): void {
    this.viewWidth = Math.max(1, width);
    this.viewHeight = Math.max(1, height);
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      this.shakeRemaining = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }
  }

  public snapTo(x: number, y: number): void {
    const clamped = this.clampCenter(x, y, this.zoom);
    this.x = clamped.x;
    this.y = clamped.y;
  }

  public focusOn(x: number, y: number, durationSec = 1.6): void {
    this.focusTarget = { x, y, remaining: durationSec };
  }

  public clearFocus(): void {
    this.focusTarget = null;
  }

  public adjustZoom(deltaY: number): void {
    const factor = deltaY > 0 ? -0.1 : 0.1;
    this.targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.targetZoom + factor));
  }

  public setZoom(zoom: number): void {
    this.targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
  }

  public addShake(intensity: number, durationSec: number): void {
    if (this.reducedMotion) return;
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeDuration = Math.max(durationSec, 0.01);
    this.shakeRemaining = Math.max(this.shakeRemaining, durationSec);
  }

  public update(followX: number, followY: number, dt: number): {
    worldX: number;
    worldY: number;
    scale: number;
  } {
    const safeDt = Math.min(dt, 0.1);

    // Smooth zoom
    if (this.reducedMotion) {
      this.zoom = this.targetZoom;
    } else {
      const zoomAlpha = 1 - Math.exp(-12 * safeDt);
      this.zoom += (this.targetZoom - this.zoom) * zoomAlpha;
    }

    let desiredX = followX;
    let desiredY = followY;

    if (this.focusTarget) {
      this.focusTarget.remaining -= safeDt;
      if (this.focusTarget.remaining <= 0) {
        this.focusTarget = null;
      } else {
        desiredX = this.focusTarget.x;
        desiredY = this.focusTarget.y;
      }
    }

    const clamped = this.clampCenter(desiredX, desiredY, this.zoom);
    if (this.reducedMotion) {
      this.x = clamped.x;
      this.y = clamped.y;
    } else {
      const followAlpha = 1 - Math.exp(-8.5 * safeDt);
      this.x += (clamped.x - this.x) * followAlpha;
      this.y += (clamped.y - this.y) * followAlpha;
    }

    // Subtle damped micro-shake
    if (this.shakeRemaining > 0 && !this.reducedMotion) {
      this.shakeRemaining = Math.max(0, this.shakeRemaining - safeDt);
      const decay = this.shakeRemaining / this.shakeDuration;
      const amp = this.shakeIntensity * decay;
      this.shakeOffsetX = (Math.random() * 2 - 1) * amp;
      this.shakeOffsetY = (Math.random() * 2 - 1) * amp;
    } else {
      this.shakeIntensity = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }

    return {
      worldX: this.viewWidth / 2 - this.x * this.zoom + this.shakeOffsetX,
      worldY: this.viewHeight / 2 - this.y * this.zoom + this.shakeOffsetY,
      scale: this.zoom,
    };
  }

  public screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    const worldX = (screenX - this.viewWidth / 2) / this.zoom + this.x;
    const worldY = (screenY - this.viewHeight / 2) / this.zoom + this.y;
    return { x: worldX, y: worldY };
  }

  private clampCenter(cx: number, cy: number, zoom: number): { x: number; y: number } {
    const halfViewW = this.viewWidth / (2 * zoom);
    const halfViewH = this.viewHeight / (2 * zoom);

    let x = cx;
    let y = cy;

    if (halfViewW * 2 >= MAP_WIDTH) {
      x = MAP_WIDTH / 2;
    } else {
      x = Math.max(halfViewW, Math.min(MAP_WIDTH - halfViewW, cx));
    }

    if (halfViewH * 2 >= MAP_HEIGHT) {
      y = MAP_HEIGHT / 2;
    } else {
      y = Math.max(halfViewH, Math.min(MAP_HEIGHT - halfViewH, cy));
    }

    return { x, y };
  }
}
