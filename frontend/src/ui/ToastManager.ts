import { Icons, makeIcon } from "./icons";

export type ToastTone = "info" | "success" | "warning" | "error";

export class ToastManager {
  private root: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  show(message: string, tone: ToastTone = "info", durationMs = 2600): void {
    const item = document.createElement("div");
    item.role = tone === "error" ? "alert" : "status";
    item.className = [
      "pointer-events-auto inline-flex items-center gap-2 max-w-full rounded-full pl-3.5 pr-2 py-1.5 text-xs font-semibold shadow-xl border backdrop-blur-md transition-all duration-200",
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
    iconWrap.appendChild(makeIcon(iconNode, "w-3.5 h-3.5"));

    const text = document.createElement("span");
    text.className = "leading-snug truncate";
    text.textContent = message;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "ปิดการแจ้งเตือน";
    closeBtn.className =
      "w-6 h-6 rounded-full opacity-75 hover:opacity-100 hover:bg-white/15 flex items-center justify-center transition cursor-pointer shrink-0";
    closeBtn.appendChild(makeIcon(Icons.X, "w-3.5 h-3.5"));

    const dismiss = () => {
      item.classList.add("opacity-0", "-translate-y-1", "scale-95");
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
        return "bg-emerald-950/90 border-emerald-400/50 text-emerald-100";
      case "warning":
        return "bg-amber-950/90 border-amber-400/50 text-amber-100";
      case "error":
        return "bg-rose-950/90 border-rose-400/55 text-rose-100";
      default:
        return "bg-slate-900/90 border-indigo-400/45 text-slate-100";
    }
  }
}
