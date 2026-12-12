import { Icons, makeIcon } from "./icons";

export type ToastTone = "info" | "success" | "warning" | "error";

export class ToastManager {
  private root: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  show(message: string, tone: ToastTone = "info", durationMs = 3800): void {
    const item = document.createElement("div");
    item.role = tone === "error" ? "alert" : "status";
    item.className = [
      "pointer-events-auto flex items-center gap-2.5 w-full rounded-xl px-3.5 py-2.5 text-sm font-medium shadow-lg border transition-all duration-200",
      this.toneClasses(tone),
    ].join(" ");

    const iconNode =
      tone === "success"
        ? Icons.CheckCircle2
        : tone === "warning" || tone === "error"
          ? Icons.AlertCircle
          : Icons.Info;

    const iconWrap = document.createElement("span");
    iconWrap.className = "shrink-0";
    iconWrap.appendChild(makeIcon(iconNode, "w-4 h-4"));

    const text = document.createElement("span");
    text.className = "flex-1 leading-snug";
    text.textContent = message;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "ปิดการแจ้งเตือน";
    closeBtn.className =
      "ws-touch-target -mr-1.5 rounded-lg opacity-85 hover:opacity-100 hover:bg-white/10 active:scale-95 flex items-center justify-center transition cursor-pointer shrink-0";
    closeBtn.appendChild(makeIcon(Icons.X, "w-4 h-4"));

    const dismiss = () => {
      item.classList.add("opacity-0", "-translate-y-1");
      window.setTimeout(() => item.remove(), 180);
    };
    closeBtn.addEventListener("click", dismiss);

    item.append(iconWrap, text, closeBtn);
    while (this.root.children.length >= 2 && this.root.firstElementChild) {
      this.root.firstElementChild.remove();
    }
    this.root.appendChild(item);

    if (durationMs > 0) {
      window.setTimeout(dismiss, durationMs);
    }
  }

  private toneClasses(tone: ToastTone): string {
    switch (tone) {
      case "success":
        return "bg-emerald-950/95 border-emerald-500/50 text-emerald-50";
      case "warning":
        return "bg-amber-950/95 border-amber-500/50 text-amber-50";
      case "error":
        return "bg-red-950/95 border-red-500/60 text-red-50";
      default:
        return "bg-slate-900/95 border-indigo-500/50 text-slate-50";
    }
  }
}
