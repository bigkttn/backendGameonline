import type { AvatarAccessory } from "../types/protocol";
import { Icons, makeIcon } from "./icons";
import { AVATAR_ACCESSORIES, AVATAR_COLORS } from "./workTypeMeta";

export interface PreviewController {
  update(opts: {
    color?: string;
    accessory?: string;
    displayName?: string;
  }): void;
  destroy(): void;
}

export function mountLiveAvatarPreview(
  container: HTMLElement,
  initial: { color: string; accessory: string; displayName?: string }
): PreviewController {
  let destroyed = false;
  let instance: {
    update(opts: {
      color?: string;
      accessory?: string;
      displayName?: string;
    }): void;
    destroy(): void;
  } | null = null;
  let latest = { ...initial };

  const hint = document.createElement("div");
  hint.className =
    "pointer-events-none absolute bottom-1.5 right-2 px-2 py-0.5 rounded-md bg-slate-950/75 border border-slate-700/80 text-[10px] text-slate-300 flex items-center gap-1";
  hint.append(
    makeIcon(Icons.RotateCcw, "w-3 h-3 text-indigo-300"),
    document.createTextNode("ลากเพื่อหมุน 3D")
  );

  const loadingEl = document.createElement("div");
  loadingEl.className =
    "absolute inset-0 flex items-center justify-center text-xs text-slate-400 pointer-events-none";
  loadingEl.textContent = "กำลังโหลดพรีวิว 3D...";
  container.append(loadingEl, hint);

  void import("../game3d/AvatarPreview3D")
    .then(({ AvatarPreview3D }) => {
      if (destroyed) return;
      loadingEl.remove();
      instance = new AvatarPreview3D(container, latest);
    })
    .catch(() => {
      if (destroyed) return;
      loadingEl.textContent = "พรีวิว 3D พร้อมใช้งานในออฟฟิศ";
    });

  return {
    update(opts) {
      latest = { ...latest, ...opts };
      instance?.update(opts);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      instance?.destroy();
      instance = null;
    },
  };
}

export function buildColorAndAccessoryPicker(opts: {
  selectedColor: string;
  selectedAccessory: AvatarAccessory;
  onColorChange: (color: string) => void;
  onAccessoryChange: (accessory: AvatarAccessory) => void;
}): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "space-y-3";

  // Color swatches
  const colorGroup = document.createElement("div");
  const colorTitle = document.createElement("div");
  colorTitle.className = "text-xs font-medium text-slate-200 mb-1.5";
  colorTitle.textContent = "สีตัวละคร";

  const swatchRow = document.createElement("div");
  swatchRow.className = "flex flex-wrap items-center gap-1";

  for (const c of AVATAR_COLORS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.ariaLabel = `เลือกสี ${c.label}`;
    btn.setAttribute("aria-pressed", String(opts.selectedColor === c.id));
    btn.className =
      "ws-touch-target rounded-full flex items-center justify-center transition cursor-pointer";
    const dot = document.createElement("span");
    dot.style.backgroundColor = c.id;
    dot.className = [
      "w-8 h-8 rounded-full border-2 transition pointer-events-none",
      opts.selectedColor === c.id
        ? "border-white scale-110 ring-2 ring-indigo-400"
        : "border-slate-700 opacity-85",
    ].join(" ");
    btn.appendChild(dot);
    btn.addEventListener("click", () => {
      opts.onColorChange(c.id);
      for (const child of Array.from(swatchRow.children)) {
        const el = child as HTMLButtonElement;
        const dotEl = el.firstElementChild as HTMLElement | null;
        const active = el === btn;
        el.setAttribute("aria-pressed", String(active));
        if (dotEl) {
          dotEl.className = [
            "w-8 h-8 rounded-full border-2 transition pointer-events-none",
            active
              ? "border-white scale-110 ring-2 ring-indigo-400"
              : "border-slate-700 opacity-85",
          ].join(" ");
        }
      }
    });
    swatchRow.appendChild(btn);
  }
  colorGroup.append(colorTitle, swatchRow);

  // 12 Accessories chip grid
  const accGroup = document.createElement("div");
  const accTitle = document.createElement("div");
  accTitle.className = "text-xs font-medium text-slate-200 mb-1.5";
  accTitle.textContent = "ไอเทมแต่งตัว (12 แบบ)";

  const chipGrid = document.createElement("div");
  chipGrid.className = "grid grid-cols-3 sm:grid-cols-4 gap-1.5";

  for (const acc of AVATAR_ACCESSORIES) {
    const active = acc.id === opts.selectedAccessory;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.dataset.accessory = acc.id;
    chip.setAttribute("aria-pressed", String(active));
    chip.className = [
      "min-h-11 px-2 rounded-xl border text-[11px] font-semibold transition cursor-pointer text-center leading-tight",
      active
        ? "bg-indigo-600/35 border-indigo-400 text-white shadow-sm"
        : "bg-slate-950/80 hover:bg-slate-800 border-slate-700 text-slate-300",
    ].join(" ");
    chip.textContent = acc.label;
    chip.addEventListener("click", () => {
      opts.onAccessoryChange(acc.id);
      for (const child of Array.from(chipGrid.children)) {
        const el = child as HTMLButtonElement;
        const isSel = el === chip;
        el.setAttribute("aria-pressed", String(isSel));
        el.className = [
          "min-h-11 px-2 rounded-xl border text-[11px] font-semibold transition cursor-pointer text-center leading-tight",
          isSel
            ? "bg-indigo-600/35 border-indigo-400 text-white shadow-sm"
            : "bg-slate-950/80 hover:bg-slate-800 border-slate-700 text-slate-300",
        ].join(" ");
      }
    });
    chipGrid.appendChild(chip);
  }
  accGroup.append(accTitle, chipGrid);

  wrap.append(colorGroup, accGroup);
  return wrap;
}
