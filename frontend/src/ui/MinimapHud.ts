import { MAP_HEIGHT, MAP_WIDTH, OFFICE_ZONES } from "../game/officeMap";
import type { PlayerPresence, ZoneId } from "../types/protocol";
import { Icons, makeIcon } from "./icons";

const SVG_NS = "http://www.w3.org/2000/svg";

const ZONE_MINI_LABELS: Record<string, string> = {
  reception: "ต้อนรับ",
  work_zone: "โต๊ะงาน",
  meeting_a: "ประชุม A",
  meeting_b: "ประชุม B",
  lounge: "คาเฟ่",
};

function zoneColorCss(accentColor: number, active: boolean): string {
  const hex = `#${accentColor.toString(16).padStart(6, "0")}`;
  return active ? `${hex}44` : `${hex}22`;
}

export class MinimapHud {
  private root: HTMLElement;
  private onJumpZone: (zoneId: ZoneId) => void;

  private selfUserId = "";
  private currentZone = "reception";
  private players: PlayerPresence[] = [];
  private collapsed =
    typeof window !== "undefined" ? window.innerWidth < 768 : false;
  private userToggled = false;

  private lastRenderMs = 0;
  private throttleTimer: number | null = null;

  private panelEl: HTMLElement | null = null;
  private toggleBtn: HTMLButtonElement | null = null;
  private dotsLayer: SVGGElement | null = null;
  private zoneRects = new Map<string, SVGRectElement>();

  constructor(root: HTMLElement, onJumpZone: (zoneId: ZoneId) => void) {
    this.root = root;
    this.onJumpZone = onJumpZone;
    this.buildShell();

    window.addEventListener("resize", () => {
      if (this.userToggled) return;
      const shouldCollapse = window.innerWidth < 768;
      if (shouldCollapse !== this.collapsed) {
        this.collapsed = shouldCollapse;
        this.syncCollapsed();
      }
    });
  }

  setSelfUserId(userId: string): void {
    this.selfUserId = userId;
    this.scheduleRender();
  }

  setCurrentZone(zoneId: string): void {
    this.currentZone = zoneId;
    this.syncZoneHighlights();
  }

  setPlayers(players: PlayerPresence[]): void {
    this.players = players;
    this.scheduleRender();
  }

  destroy(): void {
    if (this.throttleTimer !== null) {
      window.clearTimeout(this.throttleTimer);
      this.throttleTimer = null;
    }
  }

  private scheduleRender(): void {
    const now = performance.now();
    const elapsed = now - this.lastRenderMs;
    if (elapsed >= 110) {
      this.lastRenderMs = now;
      this.renderDots();
      return;
    }
    if (this.throttleTimer !== null) return;
    this.throttleTimer = window.setTimeout(() => {
      this.throttleTimer = null;
      this.lastRenderMs = performance.now();
      this.renderDots();
    }, 110 - elapsed);
  }

  private buildShell(): void {
    const wrap = document.createElement("div");
    wrap.className = "flex flex-col items-start gap-1.5";

    const panel = document.createElement("div");
    panel.className =
      "pointer-events-auto ws-panel rounded-2xl p-2 flex flex-col gap-1.5 w-[216px]";
    this.panelEl = panel;

    const header = document.createElement("div");
    header.className = "flex items-center justify-between px-1";
    const title = document.createElement("span");
    title.className =
      "text-[11px] font-bold text-slate-200 flex items-center gap-1.5";
    title.append(
      makeIcon(Icons.Compass, "w-3.5 h-3.5 text-indigo-300"),
      document.createTextNode("แผนที่ออฟฟิศ")
    );
    const hint = document.createElement("span");
    hint.className = "text-[10px] text-slate-400";
    hint.textContent = "คลิกเพื่อวาร์ป";
    header.append(title, hint);

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "แผนที่ย่อออฟฟิศ WorkSpace Town");
    svg.classList.add(
      "w-full",
      "h-auto",
      "rounded-xl",
      "bg-slate-950/90",
      "border",
      "border-slate-800",
      "block"
    );

    for (const zone of OFFICE_ZONES) {
      const group = document.createElementNS(SVG_NS, "g");
      group.classList.add("cursor-pointer");
      group.setAttribute("role", "button");
      group.setAttribute("tabindex", "0");
      group.setAttribute("aria-label", `ไปที่ ${zone.shortLabel}`);

      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", String(zone.bounds.x));
      rect.setAttribute("y", String(zone.bounds.y));
      rect.setAttribute("width", String(zone.bounds.width));
      rect.setAttribute("height", String(zone.bounds.height));
      rect.setAttribute("rx", "20");
      rect.setAttribute(
        "fill",
        zoneColorCss(zone.accentColor, this.currentZone === zone.id)
      );
      rect.setAttribute("stroke", "#475569");
      rect.setAttribute("stroke-width", "10");
      this.zoneRects.set(zone.id, rect);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", String(zone.bounds.x + zone.bounds.width / 2));
      label.setAttribute("y", String(zone.bounds.y + zone.bounds.height / 2 + 12));
      label.setAttribute("text-anchor", "middle");
      label.setAttribute("fill", "#CBD5E1");
      label.setAttribute("font-size", "52");
      label.setAttribute("font-weight", "600");
      label.setAttribute("pointer-events", "none");
      label.textContent = ZONE_MINI_LABELS[zone.id] ?? zone.shortLabel;

      const triggerJump = () => this.onJumpZone(zone.id as ZoneId);
      group.addEventListener("click", triggerJump);
      group.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          triggerJump();
        }
      });

      group.append(rect, label);
      svg.appendChild(group);
    }

    const dotsGroup = document.createElementNS(SVG_NS, "g");
    this.dotsLayer = dotsGroup;
    svg.appendChild(dotsGroup);

    const legend = document.createElement("div");
    legend.className =
      "flex items-center justify-between px-1 text-[10px] text-slate-300";
    legend.append(
      this.legendDot("bg-white ring-1 ring-indigo-400", "คุณ"),
      this.legendDot("bg-emerald-400", "ทีม"),
      this.legendDot("bg-sky-400", "AI")
    );

    panel.append(header, svg, legend);

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.ariaLabel = "เปิดหรือซ่อนแผนที่ออฟฟิศ";
    toggleBtn.className =
      "pointer-events-auto ws-panel ws-touch-target px-2.5 rounded-xl text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/90 flex items-center gap-1.5 transition cursor-pointer";
    toggleBtn.append(
      makeIcon(Icons.Compass, "w-4 h-4 text-indigo-300"),
      document.createTextNode("แผนที่")
    );
    toggleBtn.addEventListener("click", () => {
      this.userToggled = true;
      this.collapsed = !this.collapsed;
      this.syncCollapsed();
    });
    this.toggleBtn = toggleBtn;

    wrap.append(panel, toggleBtn);
    this.root.replaceChildren(wrap);
    this.syncCollapsed();
    this.syncZoneHighlights();
  }

  private legendDot(dotClass: string, text: string): HTMLElement {
    const el = document.createElement("span");
    el.className = "inline-flex items-center gap-1";
    const dot = document.createElement("span");
    dot.className = `w-2 h-2 rounded-full ${dotClass}`;
    el.append(dot, document.createTextNode(text));
    return el;
  }

  private syncCollapsed(): void {
    if (!this.panelEl || !this.toggleBtn) return;
    this.toggleBtn.setAttribute("aria-expanded", String(!this.collapsed));
    if (this.collapsed) {
      this.panelEl.classList.add("hidden");
    } else {
      this.panelEl.classList.remove("hidden");
    }
  }

  private syncZoneHighlights(): void {
    for (const zone of OFFICE_ZONES) {
      const rect = this.zoneRects.get(zone.id);
      if (!rect) continue;
      const active = this.currentZone === zone.id;
      rect.setAttribute("fill", zoneColorCss(zone.accentColor, active));
      rect.setAttribute("stroke", active ? "#818CF8" : "#475569");
      rect.setAttribute("stroke-width", active ? "16" : "10");
    }
  }

  private renderDots(): void {
    if (!this.dotsLayer) return;
    const frag = document.createDocumentFragment();

    // Render non-self first, self on top
    const ordered = [...this.players].sort((a, b) => {
      if (a.user_id === this.selfUserId) return 1;
      if (b.user_id === this.selfUserId) return -1;
      return 0;
    });

    for (const p of ordered) {
      const isSelf = p.user_id === this.selfUserId;
      const isBot = p.username.startsWith("bot_");

      if (isSelf) {
        const halo = document.createElementNS(SVG_NS, "circle");
        halo.setAttribute("cx", String(p.x));
        halo.setAttribute("cy", String(p.y));
        halo.setAttribute("r", "34");
        halo.setAttribute("fill", "#6366F1");
        halo.setAttribute("fill-opacity", "0.35");
        frag.appendChild(halo);
      }

      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", String(p.x));
      dot.setAttribute("cy", String(p.y));
      dot.setAttribute("r", isSelf ? "22" : "17");
      dot.setAttribute(
        "fill",
        isSelf ? "#FFFFFF" : isBot ? "#38BDF8" : "#10B981"
      );
      dot.setAttribute(
        "stroke",
        isSelf ? "#6366F1" : isBot ? "#0284C7" : "#064E3B"
      );
      dot.setAttribute("stroke-width", "6");

      const title = document.createElementNS(SVG_NS, "title");
      title.textContent = p.display_name;
      dot.appendChild(title);
      frag.appendChild(dot);
    }

    this.dotsLayer.replaceChildren(frag);
  }
}
