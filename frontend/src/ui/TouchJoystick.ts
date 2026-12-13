const BASE_RADIUS = 56;
const KNOB_MAX_OFFSET = 34;
const DEADZONE = 0.15;

export class TouchJoystick {
  private root: HTMLElement;
  private onMoveVector: (vx: number, vy: number) => void;

  private enabled: boolean;
  private activePointerId: number | null = null;
  private baseEl: HTMLElement | null = null;
  private knobEl: HTMLElement | null = null;

  constructor(
    root: HTMLElement,
    onMoveVector: (vx: number, vy: number) => void
  ) {
    this.root = root;
    this.onMoveVector = onMoveVector;

    const hasCoarsePointer =
      typeof window !== "undefined" &&
      (window.matchMedia("(pointer: coarse)").matches ||
        window.innerWidth < 1024);
    this.enabled = hasCoarsePointer;
    this.render();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.resetStick();
    }
    this.render();
  }

  private render(): void {
    if (!this.enabled) {
      this.baseEl = null;
      this.knobEl = null;
      this.root.className = "hidden";
      this.root.replaceChildren();
      return;
    }

    this.root.className = "pointer-events-auto select-none touch-none";

    const base = document.createElement("div");
    base.role = "application";
    base.ariaLabel = "จอยสติ๊กควบคุมการเดิน";
    base.className =
      "relative w-28 h-28 rounded-full ws-panel border-indigo-400/40 bg-slate-900/75 flex items-center justify-center touch-none select-none cursor-grab active:cursor-grabbing";
    this.baseEl = base;

    const ring = document.createElement("div");
    ring.className =
      "w-16 h-16 rounded-full border border-dashed border-indigo-400/35 pointer-events-none";

    const knob = document.createElement("div");
    knob.className =
      "absolute w-11 h-11 rounded-full bg-indigo-500/90 border-2 border-white/80 shadow-lg pointer-events-none transition-transform duration-75";
    knob.style.transform = "translate(0px, 0px)";
    this.knobEl = knob;

    base.append(ring, knob);
    this.bindPointerEvents(base);
    this.root.replaceChildren(base);
  }

  private bindPointerEvents(base: HTMLElement): void {
    base.addEventListener("pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      if (this.activePointerId !== null) return;
      this.activePointerId = e.pointerId;
      base.setPointerCapture(e.pointerId);
      if (this.knobEl) {
        this.knobEl.classList.remove("transition-transform", "duration-75");
      }
      this.updateFromPointer(e.clientX, e.clientY);
    });

    base.addEventListener("pointermove", (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      e.preventDefault();
      this.updateFromPointer(e.clientX, e.clientY);
    });

    const endHandler = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      if (base.hasPointerCapture(e.pointerId)) {
        base.releasePointerCapture(e.pointerId);
      }
      this.resetStick();
    };

    base.addEventListener("pointerup", endHandler);
    base.addEventListener("pointercancel", endHandler);
    base.addEventListener("contextmenu", (e) => e.preventDefault());
    base.addEventListener("selectstart", (e) => e.preventDefault());
  }

  private updateFromPointer(clientX: number, clientY: number): void {
    if (!this.baseEl || !this.knobEl) return;
    const rect = this.baseEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);

    const clampedDist = Math.min(dist, KNOB_MAX_OFFSET);
    const angle = Math.atan2(dy, dx);
    const offsetX = dist > 0.001 ? Math.cos(angle) * clampedDist : 0;
    const offsetY = dist > 0.001 ? Math.sin(angle) * clampedDist : 0;

    this.knobEl.style.transform = `translate(${offsetX.toFixed(1)}px, ${offsetY.toFixed(1)}px)`;

    const normMag = Math.min(1, dist / BASE_RADIUS);
    if (normMag < DEADZONE) {
      this.onMoveVector(0, 0);
      return;
    }

    const scaled = (normMag - DEADZONE) / (1 - DEADZONE);
    const vx = Math.cos(angle) * scaled;
    const vy = Math.sin(angle) * scaled;
    this.onMoveVector(vx, vy);
  }

  private resetStick(): void {
    this.activePointerId = null;
    if (this.knobEl) {
      this.knobEl.classList.add("transition-transform", "duration-75");
      this.knobEl.style.transform = "translate(0px, 0px)";
    }
    this.onMoveVector(0, 0);
  }
}
