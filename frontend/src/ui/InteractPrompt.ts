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
      "ws-popover ws-touch-target pl-2.5 pr-4 rounded-full border-indigo-400/65 hover:border-indigo-300 active:scale-95 text-white text-xs font-bold flex items-center gap-2.5 shadow-xl shadow-indigo-950/60 transition cursor-pointer";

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
      "w-7 h-7 rounded-full bg-white text-slate-950 text-xs font-extrabold flex items-center justify-center shadow-sm shrink-0";
    kbd.textContent = "F";

    const label = document.createElement("span");
    label.textContent = spot.actionLabel;

    const sub = document.createElement("span");
    sub.className = "hidden sm:inline text-[11px] font-medium text-indigo-200/85";
    sub.textContent = `• ${spot.label}`;

    btn.append(kbd, makeIcon(iconNode, "w-4 h-4 text-indigo-300"), label, sub);
    btn.addEventListener("click", () => this.onInteract());

    this.root.replaceChildren(btn);
  }
}
