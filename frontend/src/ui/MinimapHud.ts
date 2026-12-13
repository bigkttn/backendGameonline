import { MAP_HEIGHT, MAP_WIDTH, OFFICE_ZONES } from "../game/officeMap";
import type { PlayerPresence, ZoneId } from "../types/protocol";
import { Icons, makeIcon } from "./icons";

const SVG_NS = "http://www.w3.org/2000/svg";

const NUMBERED_ZONES: { id: ZoneId; num: string; label: string }[] = [
  { id: "reception", num: "1", label: "ต้อนรับ" },
  { id: "work_zone", num: "2", label: "โต๊ะงาน" },
  { id: "meeting_a", num: "3", label: "ประชุม A" },
  { id: "meeting_b", num: "4", label: "ประชุม B" },
  { id: "lounge", num: "5", label: "คาเฟ่" },
];

const ZONE_MINI_LABELS: Record<string, string> = {
  reception: "1 ต้อนรับ",
  work_zone: "2 โต๊ะงาน",
  meeting_a: "3 ประชุม A",
  meeting_b: "4 ประชุม B",
  lounge: "5 คาเฟ่",
};

function zoneColorCss(accentColor: number, active: boolean): string {
  const hex = `#${accentColor.toString(16).padStart(6, "0")}`;
  return active ? `${hex}4D` : `${hex}24`;
}

export class MinimapHud {
  private root: HTMLElement;
  private onJumpZone: (zoneId: ZoneId) => void;
  private onOpenChange?: (open: boolean) => void;

  private selfUserId = "";
  private currentZone = "reception";
  private players: PlayerPresence[] = [];
  // Start tucked away cleanly across all viewports so 85%+ of the game world is unobstructed; 1 click on แผนที่ opens Map + Zones 1-5!
  private collapsed = true;
  private visible = false;

  private lastRenderMs = 0;
  private throttleTimer: number | null = null;

  private panelEl: HTMLElement | null = null;
  private dotsLayer: SVGGElement | null = null;
  private zoneRects = new Map<string, SVGRectElement>();
  private zoneButtons = new Map<ZoneId, HTMLButtonElement>();

  constructor(
    root: HTMLElement,
    onJumpZone: (zoneId: ZoneId) => void,
    onOpenChange?: (open: boolean) => void
  ) {
    this.root = root;
    this.onJumpZone = onJumpZone;
    this.onOpenChange = onOpenChange;
    this.buildShell();
  }

  isOpen(): boolean {
    return !this.collapsed;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.syncCollapsed();
  }

  toggle(): boolean {
    this.collapsed = !this.collapsed;
    this.syncCollapsed();
    this.onOpenChange?.(!this.collapsed);
    return !this.collapsed;
  }

  setOpen(open: boolean): void {
    this.collapsed = !open;
    this.syncCollapsed();
    this.onOpenChange?.(!this.collapsed);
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
    const panel = document.createElement("div");
    panel.dataset.mapPanel = "true";
    panel.className =
      "pointer-events-auto ws-popover rounded-2xl p-2.5 flex flex-col gap-2 w-[252px] max-w-[calc(100vw-24px)]";
    this.panelEl = panel;

    // Header
    const header = document.createElement("div");
    header.className = "flex items-center justify-between gap-2 px-0.5";
    const title = document.createElement("span");
    title.className =
      "text-xs font-bold text-slate-100 flex items-center gap-1.5";
    title.append(
      makeIcon(Icons.Compass, "w-4 h-4 text-indigo-300"),
      document.createTextNode("แผนที่ & วาร์ปโซน")
    );

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "ซ่อนแผนที่และปุ่มวาร์ปโซน";
    closeBtn.title = "ซ่อนแผนที่";
    closeBtn.className =
      "min-w-[36px] min-h-[36px] rounded-xl text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition cursor-pointer";
    closeBtn.appendChild(makeIcon(Icons.X, "w-4 h-4"));
    closeBtn.addEventListener("click", () => {
      this.setOpen(false);
    });
    header.append(title, closeBtn);

    // Interactive SVG Floorplan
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
      "border-slate-800/90",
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
      rect.setAttribute("rx", "24");
      rect.setAttribute(
        "fill",
        zoneColorCss(zone.accentColor, this.currentZone === zone.id)
      );
      rect.setAttribute("stroke", "#475569");
      rect.setAttribute("stroke-width", "10");
      this.zoneRects.set(zone.id, rect);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", String(zone.bounds.x + zone.bounds.width / 2));
      label.setAttribute(
        "y",
        String(zone.bounds.y + zone.bounds.height / 2 + 14)
      );
      label.setAttribute("text-anchor", "middle");
      label.setAttribute("fill", "#E2E8F0");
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

    // Compact Numbered Fast-Travel Chips (1..5) right inside the collapsible top map card!
    const zoneGrid = document.createElement("div");
    zoneGrid.dataset.topZonesBar = "true";
    zoneGrid.className = "grid grid-cols-2 gap-1.5";
    for (const z of NUMBERED_ZONES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.zoneJump = z.id;
      btn.className = this.zoneChipClass(this.currentZone === z.id, z.id === "lounge");

      const numBadge = document.createElement("span");
      numBadge.dataset.numBadge = "true";
      numBadge.className =
        "w-5 h-5 rounded-md text-[10px] font-bold flex items-center justify-center shrink-0";
      numBadge.textContent = z.num;

      const lbl = document.createElement("span");
      lbl.className = "truncate";
      lbl.textContent = z.label;

      btn.append(numBadge, lbl);
      btn.addEventListener("click", () => {
        this.onJumpZone(z.id);
        if (window.innerWidth < 768) {
          this.setOpen(false);
        }
      });
      this.zoneButtons.set(z.id, btn);
      zoneGrid.appendChild(btn);
    }

    // Legend
    const legend = document.createElement("div");
    legend.className =
      "flex items-center justify-between px-1 pt-0.5 text-[10px] text-slate-300";
    legend.append(
      this.legendDot("bg-white ring-1 ring-indigo-400", "คุณ"),
      this.legendDot("bg-emerald-400", "ทีม"),
      this.legendDot("bg-sky-400", "AI")
    );

    panel.append(header, svg, zoneGrid, legend);
    this.root.replaceChildren(panel);
    this.syncCollapsed();
    this.syncZoneHighlights();
  }

  private zoneChipClass(active: boolean, spanTwo: boolean): string {
    return [
      "min-h-[38px] px-2 rounded-xl text-[11px] font-semibold flex items-center gap-1.5 border transition cursor-pointer",
      spanTwo ? "col-span-2 justify-center" : "",
      active
        ? "bg-indigo-600/35 border-indigo-400 text-white shadow-sm"
        : "bg-slate-900/80 hover:bg-slate-800 border-slate-700/80 text-slate-200",
    ].join(" ");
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
    if (!this.panelEl) return;
    if (!this.visible || this.collapsed) {
      this.panelEl.classList.add("hidden");
    } else {
      this.panelEl.classList.remove("hidden");
    }
  }

  private syncZoneHighlights(): void {
    for (const zone of OFFICE_ZONES) {
      const rect = this.zoneRects.get(zone.id);
      if (rect) {
        const active = this.currentZone === zone.id;
        rect.setAttribute("fill", zoneColorCss(zone.accentColor, active));
        rect.setAttribute("stroke", active ? "#818CF8" : "#475569");
        rect.setAttribute("stroke-width", active ? "16" : "10");
      }
    }
    for (const z of NUMBERED_ZONES) {
      const btn = this.zoneButtons.get(z.id);
      if (!btn) continue;
      const active = this.currentZone === z.id;
      btn.className = this.zoneChipClass(active, z.id === "lounge");
      const badge = btn.querySelector<HTMLElement>("[data-num-badge]");
      if (badge) {
        badge.className = [
          "w-5 h-5 rounded-md text-[10px] font-bold flex items-center justify-center shrink-0",
          active ? "bg-indigo-500 text-white" : "bg-slate-800 text-indigo-300",
        ].join(" ");
      }
    }
  }

  private renderDots(): void {
    if (!this.dotsLayer) return;
    const frag = document.createDocumentFragment();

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
        halo.setAttribute("r", "36");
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
