import type { WsConnectionState } from "../services/wsClient";
import type {
  AttendanceEventType,
  DailySummary,
  User,
  WorkStatus,
  WorkType,
} from "../types/protocol";
import { Icons, makeIcon } from "./icons";
import { getWorkTypeMeta, WORK_TYPE_OPTIONS } from "./workTypeMeta";

export interface RoomBadgeState {
  code: string;
  name: string;
  hasPasscode: boolean;
  workType?: string;
}

export interface AttendanceBarActions {
  onAttendanceAction(eventType: AttendanceEventType): Promise<void>;
  onStatusChange(status: WorkStatus): void;
  onWorkTypeChange(workType: WorkType): void;
  onToggleMinimap(): boolean;
  onToggleSidebar(): boolean;
  onOpenCustomize(): void;
  onOpenHistory(): void;
  onOpenRooms(): void;
  onCopyInvite(): void;
  onLogout(): void;
}

const STATUS_META: Record<
  WorkStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  working: {
    label: "กำลังทำงาน",
    dotClass: "bg-emerald-400",
    textClass: "text-emerald-300",
  },
  lunch: {
    label: "พักเที่ยง",
    dotClass: "bg-amber-400",
    textClass: "text-amber-300",
  },
  meeting: {
    label: "ประชุม",
    dotClass: "bg-purple-400",
    textClass: "text-purple-300",
  },
  away: {
    label: "พักสายตา",
    dotClass: "bg-slate-400",
    textClass: "text-slate-300",
  },
  clocked_out: {
    label: "ออกงานแล้ว",
    dotClass: "bg-red-400",
    textClass: "text-red-300",
  },
  offline: {
    label: "ออฟไลน์",
    dotClass: "bg-slate-500",
    textClass: "text-slate-400",
  },
};

const ACTION_CONFIG: Record<
  AttendanceEventType,
  { label: string; shortLabel: string; btnClass: string; icon: typeof Icons.LogIn }
> = {
  clock_in: {
    label: "เข้างาน",
    shortLabel: "เข้างาน",
    btnClass:
      "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/25 border border-emerald-300/40",
    icon: Icons.LogIn,
  },
  lunch_start: {
    label: "พักเที่ยง",
    shortLabel: "พักเที่ยง",
    btnClass:
      "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/25 border border-amber-300/40",
    icon: Icons.Coffee,
  },
  lunch_end: {
    label: "เข้างานรอบบ่าย",
    shortLabel: "รอบบ่าย",
    btnClass:
      "bg-indigo-500 hover:bg-indigo-400 text-white shadow-lg shadow-indigo-500/30 border border-indigo-300/40",
    icon: Icons.LogIn,
  },
  clock_out: {
    label: "ออกงาน",
    shortLabel: "ออก",
    btnClass:
      "bg-rose-600/90 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/25 border border-rose-400/40",
    icon: Icons.LogOut,
  },
};

export class AttendanceBar {
  private root: HTMLElement;
  private actions: AttendanceBarActions;
  private user: User | null = null;
  private summary: DailySummary | null = null;
  private currentStatus: WorkStatus = "away";
  private minimapOpen = false;
  private sidebarOpen = false;
  private onlineCount = 1;
  private unreadChat = 0;
  private profileMenuOpen = false;
  private wsState: WsConnectionState = "disconnected";
  private room: RoomBadgeState = {
    code: "MAIN",
    name: "ออฟฟิศหลัก (Main Office)",
    hasPasscode: false,
  };
  private visible = false;
  private pendingAction = false;
  private timerEls: HTMLElement[] = [];
  private timerId: number | null = null;
  private outsideClickHandler: ((e: PointerEvent) => void) | null = null;
  private escHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(root: HTMLElement, actions: AttendanceBarActions) {
    this.root = root;
    this.actions = actions;

    this.outsideClickHandler = (e: PointerEvent) => {
      if (!this.profileMenuOpen) return;
      const target = e.target as Node | null;
      if (target && !this.root.contains(target)) {
        this.profileMenuOpen = false;
        this.render();
      }
    };
    this.escHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && this.profileMenuOpen) {
        this.profileMenuOpen = false;
        this.render();
      }
    };
    window.addEventListener("pointerdown", this.outsideClickHandler);
    window.addEventListener("keydown", this.escHandler);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) this.profileMenuOpen = false;
    this.render();
  }

  setUser(user: User | null): void {
    this.user = user;
    this.render();
  }

  setSummary(summary: DailySummary | null): void {
    this.summary = summary;
    if (summary) {
      this.currentStatus = summary.current_status;
    }
    this.render();
  }

  setStatus(status: WorkStatus): void {
    if (this.currentStatus === status) return;
    this.currentStatus = status;
    this.render();
  }

  setMinimapOpen(open: boolean): void {
    if (this.minimapOpen === open) return;
    this.minimapOpen = open;
    this.render();
  }

  setSidebarState(open: boolean, onlineCount?: number, unreadChat?: number): void {
    const nextOnline = onlineCount ?? this.onlineCount;
    const nextUnread = unreadChat ?? this.unreadChat;
    if (
      this.sidebarOpen === open &&
      this.onlineCount === nextOnline &&
      this.unreadChat === nextUnread
    ) {
      return;
    }
    this.sidebarOpen = open;
    this.onlineCount = nextOnline;
    this.unreadChat = nextUnread;
    this.render();
  }

  setWsState(state: WsConnectionState): void {
    if (this.wsState === state) return;
    this.wsState = state;
    this.render();
  }

  setRoom(room: RoomBadgeState): void {
    this.room = room;
    this.render();
  }

  destroy(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.outsideClickHandler) {
      window.removeEventListener("pointerdown", this.outsideClickHandler);
      this.outsideClickHandler = null;
    }
    if (this.escHandler) {
      window.removeEventListener("keydown", this.escHandler);
      this.escHandler = null;
    }
  }

  private render(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.timerEls = [];

    if (!this.user || !this.visible) {
      this.root.replaceChildren();
      return;
    }

    // Transparent full-width flex row holding TWO floating corner islands — center stays 100% open!
    const shell = document.createElement("div");
    shell.className =
      "pointer-events-none w-full flex items-start justify-between gap-2";

    // =========================================================================
    // TOP-LEFT ISLAND: Player Portrait Chip (with Popover) + Shift Action CTA
    // =========================================================================
    const leftAnchor = document.createElement("div");
    leftAnchor.className = "pointer-events-none relative flex items-center gap-1.5 sm:gap-2 min-w-0";

    const statusMeta = STATUS_META[this.currentStatus] ?? STATUS_META.away;
    const wtMeta = getWorkTypeMeta(this.user.work_type);

    // 1. Player Portrait Pill (opens clean Game Profile / Status / Work Type Popover)
    const profileBtn = document.createElement("button");
    profileBtn.type = "button";
    profileBtn.dataset.playerMenu = "true";
    profileBtn.ariaExpanded = String(this.profileMenuOpen);
    profileBtn.ariaLabel = `${this.user.display_name} — เปิดเมนูสถานะ ประเภทงาน และแต่งตัว 3D`;
    profileBtn.title = "คลิกเพื่อเปลี่ยนสถานะ, ประเภทงาน หรือแต่งตัว 3D";
    profileBtn.className = [
      "pointer-events-auto ws-hud-pill ws-touch-target rounded-full pl-1.5 pr-2.5 sm:pr-3 flex items-center gap-2 transition active:scale-[0.98] cursor-pointer max-w-[168px] sm:max-w-[230px]",
      this.profileMenuOpen
        ? "ring-2 ring-indigo-400/80 border-indigo-400/70"
        : "hover:border-slate-500/80",
    ].join(" ");

    const avatarBadge = document.createElement("span");
    avatarBadge.className =
      "relative w-8 h-8 rounded-full border-2 border-white/40 flex items-center justify-center text-xs font-bold text-white shrink-0 shadow-inner";
    avatarBadge.style.backgroundColor = this.user.avatar_color || "#6366F1";
    avatarBadge.textContent = (this.user.display_name || this.user.username)
      .slice(0, 1)
      .toUpperCase();

    const statusDot = document.createElement("span");
    statusDot.className = `absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${statusMeta.dotClass}`;
    avatarBadge.appendChild(statusDot);

    const identity = document.createElement("span");
    identity.className = "flex flex-col text-left leading-tight min-w-0";

    const nameRow = document.createElement("span");
    nameRow.className = "text-xs font-bold text-white truncate flex items-center gap-1";
    nameRow.textContent = this.user.display_name;

    const subRow = document.createElement("span");
    subRow.className = "text-[10px] font-medium text-slate-300 truncate flex items-center gap-1";
    const statusText = document.createElement("span");
    statusText.className = statusMeta.textClass;
    statusText.textContent = statusMeta.label;
    const sep = document.createElement("span");
    sep.className = "text-slate-500";
    sep.textContent = "•";
    const wtText = document.createElement("span");
    wtText.textContent = wtMeta.shortLabel;
    subRow.append(statusText, sep, wtText);

    identity.append(nameRow, subRow);

    const chev = makeIcon(
      this.profileMenuOpen ? Icons.ChevronUp : Icons.ChevronDown,
      "w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block"
    );
    profileBtn.append(avatarBadge, identity, chev);
    profileBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.profileMenuOpen = !this.profileMenuOpen;
      this.render();
    });
    leftAnchor.appendChild(profileBtn);

    // 2. Primary Attendance Action CTA(s) — vibrant, scannable in 0.5s
    const allowed = this.summary?.allowed_actions ?? ["clock_in"];
    const isClockedIn = Boolean(
      this.summary?.clock_in_at && !this.summary?.clock_out_at
    );

    for (const actionType of allowed) {
      const cfg = ACTION_CONFIG[actionType];
      if (!cfg) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.disabled = this.pendingAction;
      btn.dataset.attendanceAction = actionType;
      btn.className = `pointer-events-auto ws-touch-target px-3 sm:px-4 rounded-full text-xs font-bold flex items-center gap-1.5 transition active:scale-[0.97] cursor-pointer disabled:opacity-60 whitespace-nowrap ${cfg.btnClass}`;
      const labelSpan = document.createElement("span");
      labelSpan.className = "hidden sm:inline";
      labelSpan.textContent = cfg.label;
      const shortSpan = document.createElement("span");
      shortSpan.className = "sm:hidden";
      shortSpan.textContent = cfg.shortLabel;
      btn.append(makeIcon(cfg.icon, "w-4 h-4"), labelSpan, shortSpan);
      btn.addEventListener("click", async () => {
        if (this.pendingAction) return;
        this.pendingAction = true;
        this.render();
        try {
          await this.actions.onAttendanceAction(actionType);
        } finally {
          this.pendingAction = false;
          this.render();
        }
      });
      leftAnchor.appendChild(btn);
    }

    // Live work timer chip — ONLY shown on desktop once clocked in (no noisy 00:00:00 before clock-in!)
    if (isClockedIn) {
      const timerPill = document.createElement("div");
      timerPill.className =
        "pointer-events-auto hidden md:flex items-center gap-1.5 ws-hud-pill rounded-full px-3 h-11 text-xs font-mono tabular-nums text-emerald-200";
      timerPill.title = "เวลาทำงานวันนี้";
      timerPill.appendChild(makeIcon(Icons.Clock, "w-3.5 h-3.5 text-emerald-400"));
      const timerVal = document.createElement("span");
      timerVal.className = "font-semibold tracking-wider";
      timerVal.textContent = this.computeElapsedFormatted();
      this.timerEls.push(timerVal);
      timerPill.appendChild(timerVal);
      leftAnchor.appendChild(timerPill);
    }

    // Floating Profile / Status / WorkType Popover (when open)
    if (this.profileMenuOpen) {
      leftAnchor.appendChild(this.buildProfilePopover(statusMeta));
    }

    // =========================================================================
    // TOP-RIGHT ISLAND: Room Capsule + Map/Zones Toggle + Team/Chat Drawer Toggle
    // =========================================================================
    const rightAnchor = document.createElement("div");
    rightAnchor.className = "pointer-events-none flex items-center gap-1.5 shrink-0";

    // 1. Joined Room Pill + Copy Invite
    const roomGroup = document.createElement("div");
    roomGroup.className =
      "pointer-events-auto ws-hud-pill rounded-full flex items-center overflow-hidden";

    const roomBtn = document.createElement("button");
    roomBtn.type = "button";
    roomBtn.dataset.roomTrigger = "true";
    roomBtn.ariaLabel = `ห้อง ${this.room.code} — คลิกเพื่อเปลี่ยนห้องหรือกลับหน้า Lobby`;
    roomBtn.title = `ห้อง ${this.room.name} (${this.room.code}) — คลิกเพื่อเปลี่ยนห้อง`;
    roomBtn.className =
      "ws-touch-target px-3 hover:bg-white/10 active:bg-white/15 text-xs font-bold flex items-center gap-1.5 text-white transition cursor-pointer";
    roomBtn.appendChild(
      makeIcon(
        this.room.hasPasscode ? Icons.Lock : Icons.DoorOpen,
        "w-4 h-4 text-indigo-300 shrink-0"
      )
    );
    const codeEl = document.createElement("span");
    codeEl.className = "font-mono tracking-wider max-w-[68px] sm:max-w-[96px] truncate";
    codeEl.textContent = this.room.code;
    roomBtn.appendChild(codeEl);
    roomBtn.addEventListener("click", () => {
      this.profileMenuOpen = false;
      this.actions.onOpenRooms();
    });

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.dataset.copyInvite = "true";
    copyBtn.ariaLabel = "คัดลอกลิงก์เชิญเข้าห้อง";
    copyBtn.title = `คัดลอกลิงก์เชิญห้อง ${this.room.code}`;
    copyBtn.className =
      "hidden sm:flex ws-touch-target border-l border-slate-700/70 hover:bg-white/10 active:bg-white/15 text-slate-300 hover:text-white items-center justify-center transition cursor-pointer";
    copyBtn.appendChild(makeIcon(Icons.Copy, "w-4 h-4"));
    copyBtn.addEventListener("click", () => this.actions.onCopyInvite());

    roomGroup.append(roomBtn, copyBtn);

    // 2. Map & Fast-Travel 1–5 Toggle Pill
    const mapBtn = document.createElement("button");
    mapBtn.type = "button";
    mapBtn.dataset.minimapToggle = "true";
    mapBtn.ariaPressed = String(this.minimapOpen);
    mapBtn.ariaLabel = this.minimapOpen
      ? "ซ่อนแผนที่และปุ่มวาร์ปโซน 1-5"
      : "เปิดแผนที่และปุ่มวาร์ปโซน 1-5";
    mapBtn.title = "เปิด/ปิดแผนที่ออฟฟิศ และวาร์ปโซน 1-5";
    mapBtn.className = [
      "pointer-events-auto ws-hud-pill ws-touch-target rounded-full px-3 text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 cursor-pointer",
      this.minimapOpen
        ? "border-indigo-400/75 text-indigo-100 ring-1 ring-indigo-400/50 bg-indigo-950/80"
        : "text-slate-200 hover:text-white hover:border-slate-500/80",
    ].join(" ");
    const mapText = document.createElement("span");
    mapText.className = "hidden md:inline";
    mapText.textContent = "แผนที่";
    mapBtn.append(
      makeIcon(Icons.Compass, "w-4 h-4 text-indigo-300"),
      mapText
    );
    mapBtn.addEventListener("click", () => {
      this.minimapOpen = this.actions.onToggleMinimap();
      this.render();
    });

    // 3. Team & Chat Drawer Toggle Pill (with live online count + unread dot)
    const chatBtn = document.createElement("button");
    chatBtn.type = "button";
    chatBtn.dataset.sidebarToggle = "true";
    chatBtn.ariaExpanded = String(this.sidebarOpen);
    chatBtn.ariaLabel = this.sidebarOpen
      ? "ซ่อนแผงสมาชิกและแชททีม"
      : "เปิดแผงสมาชิกและแชททีม";
    chatBtn.title = "สมาชิกออนไลน์ & แชททีม";
    chatBtn.className = [
      "pointer-events-auto ws-hud-pill ws-touch-target relative rounded-full px-3 text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 cursor-pointer",
      this.sidebarOpen
        ? "border-indigo-400/75 text-indigo-100 ring-1 ring-indigo-400/50 bg-indigo-950/80"
        : "text-slate-200 hover:text-white hover:border-slate-500/80",
    ].join(" ");
    const countSpan = document.createElement("span");
    countSpan.className = "font-bold tabular-nums";
    countSpan.textContent = String(this.onlineCount);
    chatBtn.append(
      makeIcon(Icons.MessageSquare, "w-4 h-4 text-emerald-300"),
      countSpan
    );
    if (!this.sidebarOpen && this.unreadChat > 0) {
      const badge = document.createElement("span");
      badge.className =
        "absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow ring-2 ring-slate-950";
      badge.textContent = this.unreadChat > 9 ? "9+" : String(this.unreadChat);
      chatBtn.appendChild(badge);
    }
    chatBtn.addEventListener("click", () => {
      this.sidebarOpen = this.actions.onToggleSidebar();
      if (this.sidebarOpen) this.unreadChat = 0;
      this.render();
    });

    rightAnchor.append(roomGroup, mapBtn, chatBtn);
    shell.append(leftAnchor, rightAnchor);
    this.root.replaceChildren(shell);

    if (this.timerEls.length > 0) {
      this.timerId = window.setInterval(() => {
        const formatted = this.computeElapsedFormatted();
        for (const el of this.timerEls) {
          el.textContent = formatted;
        }
      }, 1000);
    }
  }

  private buildProfilePopover(statusMeta: {
    label: string;
    dotClass: string;
    textClass: string;
  }): HTMLElement {
    const user = this.user!;
    const pop = document.createElement("div");
    pop.dataset.profilePopover = "true";
    pop.className =
      "pointer-events-auto ws-popover absolute top-[52px] left-0 w-[300px] max-w-[calc(100vw-20px)] rounded-2xl p-3.5 space-y-3 text-slate-100 z-40";
    pop.addEventListener("pointerdown", (e) => e.stopPropagation());

    // Header: Name + Dept + Connection + Live Work Timer
    const head = document.createElement("div");
    head.className =
      "flex items-center justify-between gap-2 pb-2.5 border-b border-slate-700/70";

    const headLeft = document.createElement("div");
    headLeft.className = "min-w-0";
    const nameEl = document.createElement("div");
    nameEl.className = "text-sm font-bold text-white truncate";
    nameEl.textContent = user.display_name;
    const deptEl = document.createElement("div");
    deptEl.className = "text-[11px] text-slate-300 flex items-center gap-1.5";
    const connDot = document.createElement("span");
    connDot.className =
      this.wsState === "connected"
        ? "w-2 h-2 rounded-full bg-emerald-400"
        : "w-2 h-2 rounded-full bg-amber-400 animate-pulse";
    deptEl.append(
      connDot,
      document.createTextNode(
        `${user.department || "General"} • ${this.wsState === "connected" ? "ออนไลน์" : "กำลังเชื่อม..."}`
      )
    );
    headLeft.append(nameEl, deptEl);

    const timerBox = document.createElement("div");
    timerBox.className =
      "px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-700/80 text-[11px] font-mono tabular-nums text-indigo-200 flex items-center gap-1 shrink-0";
    timerBox.appendChild(makeIcon(Icons.Clock, "w-3.5 h-3.5 text-indigo-300"));
    const tVal = document.createElement("span");
    tVal.textContent = this.computeElapsedFormatted();
    this.timerEls.push(tVal);
    timerBox.appendChild(tVal);

    head.append(headLeft, timerBox);
    pop.appendChild(head);

    // Status switcher (3 tactile pills)
    const statusSec = document.createElement("div");
    statusSec.className = "space-y-1.5";
    const stTitle = document.createElement("div");
    stTitle.className = "text-[11px] font-semibold text-slate-300 flex items-center justify-between";
    stTitle.textContent = "สถานะการทำงาน";
    statusSec.appendChild(stTitle);

    const canManualSwitch =
      this.currentStatus === "working" ||
      this.currentStatus === "meeting" ||
      this.currentStatus === "away";

    if (canManualSwitch) {
      const grid = document.createElement("div");
      grid.className = "grid grid-cols-3 gap-1.5";
      const opts: { value: WorkStatus; label: string; dot: string }[] = [
        { value: "working", label: "ทำงาน", dot: "bg-emerald-400" },
        { value: "meeting", label: "ประชุม", dot: "bg-purple-400" },
        { value: "away", label: "พักสายตา", dot: "bg-slate-400" },
      ];
      for (const opt of opts) {
        const active = this.currentStatus === opt.value;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.ariaPressed = String(active);
        btn.className = [
          "min-h-[44px] px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1.5 border transition cursor-pointer",
          active
            ? "bg-indigo-600/35 border-indigo-400 text-white"
            : "bg-slate-900/80 hover:bg-slate-800 border-slate-700/80 text-slate-300",
        ].join(" ");
        const d = document.createElement("span");
        d.className = `w-2 h-2 rounded-full ${opt.dot}`;
        btn.append(d, document.createTextNode(opt.label));
        btn.addEventListener("click", () => {
          this.actions.onStatusChange(opt.value);
          this.profileMenuOpen = false;
          this.render();
        });
        grid.appendChild(btn);
      }
      statusSec.appendChild(grid);
    } else {
      const badge = document.createElement("div");
      badge.className =
        "rounded-xl bg-slate-900/80 border border-slate-700/80 px-3 py-2 text-xs text-slate-200 flex items-center gap-2";
      const d = document.createElement("span");
      d.className = `w-2 h-2 rounded-full ${statusMeta.dotClass}`;
      badge.append(d, document.createTextNode(statusMeta.label));
      statusSec.appendChild(badge);
    }
    pop.appendChild(statusSec);

    // Work Type chips
    const wtSec = document.createElement("div");
    wtSec.className = "space-y-1.5";
    const wtTitle = document.createElement("div");
    wtTitle.className = "text-[11px] font-semibold text-slate-300";
    wtTitle.textContent = "ประเภทงานตอนนี้";
    wtSec.appendChild(wtTitle);

    const wtGrid = document.createElement("div");
    wtGrid.className = "flex flex-wrap gap-1.5";
    const curWt = (user.work_type || "general").toLowerCase();
    for (const wt of WORK_TYPE_OPTIONS) {
      const active = wt.id === curWt;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.dataset.workTypeChip = wt.id;
      chip.ariaPressed = String(active);
      chip.className = [
        "min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer",
        active
          ? "bg-indigo-600 border-indigo-400 text-white shadow-sm"
          : "bg-slate-900/80 hover:bg-slate-800 border-slate-700/80 text-slate-300",
      ].join(" ");
      chip.textContent = wt.shortLabel;
      chip.addEventListener("click", () => {
        this.actions.onWorkTypeChange(wt.id);
        this.profileMenuOpen = false;
        this.render();
      });
      wtGrid.appendChild(chip);
    }
    wtSec.appendChild(wtGrid);
    pop.appendChild(wtSec);

    // Actions Footer: Dress-up 3D + Attendance History + Copy Invite (mobile) + Logout
    const actionsRow = document.createElement("div");
    actionsRow.className =
      "pt-2.5 border-t border-slate-700/70 grid grid-cols-2 gap-1.5";

    const customBtn = document.createElement("button");
    customBtn.type = "button";
    customBtn.dataset.openCustomize = "true";
    customBtn.className =
      "ws-touch-target px-3 rounded-xl bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-400/50 text-indigo-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer";
    customBtn.append(
      makeIcon(Icons.Palette, "w-4 h-4"),
      document.createTextNode("แต่งตัว 3D")
    );
    customBtn.addEventListener("click", () => {
      this.profileMenuOpen = false;
      this.render();
      this.actions.onOpenCustomize();
    });

    const histBtn = document.createElement("button");
    histBtn.type = "button";
    histBtn.dataset.openHistory = "true";
    histBtn.className =
      "ws-touch-target px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer";
    histBtn.append(
      makeIcon(Icons.History, "w-4 h-4 text-indigo-300"),
      document.createTextNode("ประวัติเข้างาน")
    );
    histBtn.addEventListener("click", () => {
      this.profileMenuOpen = false;
      this.render();
      this.actions.onOpenHistory();
    });

    const copyMobileBtn = document.createElement("button");
    copyMobileBtn.type = "button";
    copyMobileBtn.className =
      "sm:hidden ws-touch-target px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer";
    copyMobileBtn.append(
      makeIcon(Icons.Copy, "w-4 h-4"),
      document.createTextNode("คัดลอกลิงก์ห้อง")
    );
    copyMobileBtn.addEventListener("click", () => {
      this.profileMenuOpen = false;
      this.render();
      this.actions.onCopyInvite();
    });

    const logoutBtn = document.createElement("button");
    logoutBtn.type = "button";
    logoutBtn.dataset.logoutBtn = "true";
    logoutBtn.className =
      "sm:col-span-2 ws-touch-target px-3 rounded-xl bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer";
    logoutBtn.append(
      makeIcon(Icons.LogOut, "w-4 h-4"),
      document.createTextNode("ออกจากระบบ")
    );
    logoutBtn.addEventListener("click", () => {
      this.profileMenuOpen = false;
      this.actions.onLogout();
    });

    actionsRow.append(customBtn, histBtn, copyMobileBtn, logoutBtn);
    pop.appendChild(actionsRow);

    return pop;
  }

  private computeElapsedFormatted(): string {
    const s = this.summary;
    if (!s || !s.clock_in_at) return "00:00:00";

    const nowMs = Date.now();
    const clockInMs = Date.parse(s.clock_in_at);
    if (Number.isNaN(clockInMs)) return "00:00:00";

    let totalMs = 0;
    if (s.lunch_start_at) {
      const lunchStartMs = Date.parse(s.lunch_start_at);
      if (!Number.isNaN(lunchStartMs)) {
        totalMs += Math.max(0, lunchStartMs - clockInMs);
      }
      if (s.lunch_end_at) {
        const lunchEndMs = Date.parse(s.lunch_end_at);
        const endMs = s.clock_out_at ? Date.parse(s.clock_out_at) : nowMs;
        if (!Number.isNaN(lunchEndMs) && !Number.isNaN(endMs)) {
          totalMs += Math.max(0, endMs - lunchEndMs);
        }
      }
    } else {
      const endMs = s.clock_out_at ? Date.parse(s.clock_out_at) : nowMs;
      if (!Number.isNaN(endMs)) {
        totalMs += Math.max(0, endMs - clockInMs);
      }
    }

    const totalSec = Math.floor(totalMs / 1000);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return [hrs, mins, secs].map((v) => String(v).padStart(2, "0")).join(":");
  }
}
