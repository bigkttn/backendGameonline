import type { InteractableSpot } from "../types/protocol";
import { Icons, makeIcon } from "./icons";

export class InteractPrompt {
  private root: HTMLElement;
  private onInteract: () => void;
  private currentSpotId: string | null = null;

  constructor(root: HTMLElement, onInteract: () => void) {
    this.root = root;
    this.onInteract = onInteract;
    this.setSpot(null);
  }

  setSpot(spot: InteractableSpot | null): void {
    const nextId = spot?.id ?? null;
    if (nextId === this.currentSpotId && spot !== null) return;
    this.currentSpotId = nextId;

    if (!spot) {
      this.root.className = "hidden";
      this.root.replaceChildren();
      return;
    }

    this.root.className = "pointer-events-auto flex justify-center";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.interactSpot = spot.id;
    btn.className =
      "ws-panel ws-touch-target px-4 rounded-2xl border-indigo-400/60 bg-indigo-950/90 hover:bg-indigo-900/95 active:scale-[0.98] text-slate-50 text-xs font-semibold flex items-center gap-2.5 shadow-xl transition cursor-pointer";

    const iconNode =
      spot.kind === "coffee"
        ? Icons.Coffee
        : spot.kind === "kiosk"
          ? Icons.Clock
          : spot.kind === "meeting"
            ? Icons.Users
            : spot.kind === "pingpong"
              ? Icons.Gamepad2
              : Icons.Armchair;

    const kbd = document.createElement("kbd");
    kbd.className =
      "px-1.5 py-0.5 rounded-md bg-indigo-600 text-white text-[11px] font-bold tracking-wide shadow-sm";
    kbd.textContent = "F";

    const label = document.createElement("span");
    label.textContent = spot.actionLabel;

    const sub = document.createElement("span");
    sub.className = "hidden sm:inline text-[11px] text-indigo-200/80";
    sub.textContent = `• ${spot.label}`;

    btn.append(makeIcon(iconNode, "w-4 h-4 text-indigo-300"), kbd, label, sub);
    btn.addEventListener("click", () => this.onInteract());

    this.root.replaceChildren(btn);
  }
}
