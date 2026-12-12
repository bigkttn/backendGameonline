import type { WsConnectionState } from "../services/wsClient";
import type {
  AttendanceEventType,
  DailySummary,
  User,
  WorkStatus,
} from "../types/protocol";
import { Icons, makeIcon } from "./icons";

export interface RoomBadgeState {
  code: string;
  name: string;
  hasPasscode: boolean;
}

export interface AttendanceBarActions {
  onAttendanceAction(eventType: AttendanceEventType): Promise<void>;
  onStatusChange(status: WorkStatus): void;
  onOpenHistory(): void;
  onOpenRooms(): void;
  onCopyInvite(): void;
  onLogout(): void;
}

const STATUS_META: Record<
  WorkStatus,
  { label: string; dotClass: string; badgeClass: string }
> = {
  working: {
    label: "กำลังทำงาน",
    dotClass: "bg-emerald-400",
    badgeClass: "bg-emerald-950/90 border-emerald-500/50 text-emerald-100",
  },
  lunch: {
    label: "พักเที่ยง",
    dotClass: "bg-amber-400",
    badgeClass: "bg-amber-950/90 border-amber-500/50 text-amber-100",
  },
  meeting: {
    label: "ประชุม",
    dotClass: "bg-purple-400",
    badgeClass: "bg-purple-950/90 border-purple-500/50 text-purple-100",
  },
  away: {
    label: "พักสายตา",
    dotClass: "bg-slate-400",
    badgeClass: "bg-slate-800/90 border-slate-600 text-slate-200",
  },
  clocked_out: {
    label: "ออกงานแล้ว",
    dotClass: "bg-red-400",
    badgeClass: "bg-red-950/90 border-red-500/50 text-red-100",
  },
  offline: {
    label: "ออฟไลน์",
    dotClass: "bg-slate-500",
    badgeClass: "bg-slate-900 border-slate-700 text-slate-300",
  },
};

const ACTION_CONFIG: Record<
  AttendanceEventType,
  { label: string; btnClass: string; icon: typeof Icons.LogIn }
> = {
  clock_in: {
    label: "เข้างาน",
    btnClass: "bg-emerald-600 hover:bg-emerald-500 text-white",
    icon: Icons.LogIn,
  },
  lunch_start: {
    label: "พักเที่ยง",
    btnClass: "bg-amber-600 hover:bg-amber-500 text-white",
    icon: Icons.Coffee,
  },
  lunch_end: {
    label: "เข้างานรอบบ่าย",
    btnClass: "bg-indigo-600 hover:bg-indigo-500 text-white",
    icon: Icons.LogIn,
  },
  clock_out: {
    label: "ออกงาน",
    btnClass: "bg-red-600 hover:bg-red-500 text-white",
    icon: Icons.LogOut,
  },
};

export class AttendanceBar {
  private root: HTMLElement;
  private actions: AttendanceBarActions;
  private user: User | null = null;
  private summary: DailySummary | null = null;
  private currentStatus: WorkStatus = "away";
  private wsState: WsConnectionState = "disconnected";
  private room: RoomBadgeState = {
    code: "MAIN",
    name: "ออฟฟิศหลัก (Main Office)",
    hasPasscode: false,
  };
  private pendingAction = false;
  private timerEl: HTMLElement | null = null;
  private timerId: number | null = null;

  constructor(root: HTMLElement, actions: AttendanceBarActions) {
    this.root = root;
    this.actions = actions;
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
    this.currentStatus = status;
    this.render();
  }

  setWsState(state: WsConnectionState): void {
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
  }

  private render(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }

    if (!this.user) {
      this.root.replaceChildren();
      return;
    }

    const bar = document.createElement("div");
    bar.className =
      "pointer-events-auto ws-panel rounded-2xl px-2.5 sm:px-3.5 py-2 flex flex-wrap items-center justify-between gap-2";

    // Left: Brand + User Pill + Status Badge
    const leftGroup = document.createElement("div");
    leftGroup.className = "flex items-center gap-2 flex-wrap";

    const brand = document.createElement("div");
    brand.className = "hidden sm:flex items-center gap-2 pr-2.5 border-r border-slate-700/80";
    const brandIcon = document.createElement("span");
    brandIcon.className =
      "w-8 h-8 rounded-lg bg-indigo-600/25 border border-indigo-400/40 flex items-center justify-center text-indigo-300";
    brandIcon.appendChild(makeIcon(Icons.Building2, "w-4 h-4"));
    const brandText = document.createElement("h1");
    brandText.className = "font-display font-bold text-sm tracking-tight text-white";
    brandText.textContent = "WorkSpace Town";
    brand.append(brandIcon, brandText);

    // User pill
    const userPill = document.createElement("div");
    userPill.className =
      "flex items-center gap-2 rounded-xl bg-slate-900/90 border border-slate-700/80 px-2.5 py-1.5";
    const avatarDot = document.createElement("span");
    avatarDot.className = "w-3.5 h-3.5 rounded-full border border-white/60 shrink-0";
    avatarDot.style.backgroundColor = this.user.avatar_color || "#6366F1";

    const userText = document.createElement("div");
    userText.className = "leading-tight";
    const nameEl = document.createElement("div");
    nameEl.className = "text-xs font-semibold text-white";
    nameEl.textContent = this.user.display_name;
    const deptEl = document.createElement("div");
    deptEl.className = "text-[11px] text-slate-300 flex items-center gap-1.5";
    deptEl.textContent = this.user.department || "General";

    const wsStatusWrap = document.createElement("span");
    wsStatusWrap.setAttribute("role", "status");
    const wsLabel =
      this.wsState === "connected"
        ? "เชื่อมต่อเซิร์ฟเวอร์แล้ว"
        : "กำลังเชื่อมต่อใหม่...";
    wsStatusWrap.title = wsLabel;
    wsStatusWrap.className = "inline-flex items-center";
    const wsDot = document.createElement("span");
    wsDot.setAttribute("aria-hidden", "true");
    wsDot.className =
      this.wsState === "connected"
        ? "inline-block w-1.5 h-1.5 rounded-full bg-emerald-400"
        : "inline-block w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse";
    const wsSr = document.createElement("span");
    wsSr.className = "sr-only";
    wsSr.textContent = wsLabel;
    wsStatusWrap.append(wsDot, wsSr);
    deptEl.appendChild(wsStatusWrap);

    userText.append(nameEl, deptEl);
    userPill.append(avatarDot, userText);

    // Room switcher pill + invite copy button
    const roomControls = document.createElement("div");
    roomControls.className = "flex items-center gap-1.5";

    const roomBtn = document.createElement("button");
    roomBtn.type = "button";
    roomBtn.dataset.roomTrigger = "true";
    roomBtn.ariaLabel = `ห้อง ${this.room.code} — คลิกเพื่อเปลี่ยนหรือสร้างห้องออฟฟิศ`;
    roomBtn.title = `ห้อง ${this.room.name} (${this.room.code}) — คลิกเพื่อเปลี่ยนหรือสร้างห้อง`;
    roomBtn.className =
      "ws-touch-target px-2.5 sm:px-3 rounded-xl bg-indigo-950/90 hover:bg-indigo-900/90 active:scale-[0.98] border border-indigo-400/50 text-indigo-100 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer";
    roomBtn.appendChild(
      makeIcon(
        this.room.hasPasscode ? Icons.Lock : Icons.DoorOpen,
        "w-4 h-4 text-indigo-300 shrink-0"
      )
    );
    const roomCodeSpan = document.createElement("span");
    roomCodeSpan.className = "font-mono tracking-wider text-white";
    roomCodeSpan.textContent = this.room.code;
    const roomNameSpan = document.createElement("span");
    roomNameSpan.className =
      "hidden xl:inline text-indigo-200 font-normal max-w-[140px] truncate";
    roomNameSpan.textContent = this.room.name;
    roomBtn.append(roomCodeSpan, roomNameSpan);
    roomBtn.addEventListener("click", () => this.actions.onOpenRooms());

    const copyInviteBtn = document.createElement("button");
    copyInviteBtn.type = "button";
    copyInviteBtn.dataset.copyInvite = "true";
    copyInviteBtn.ariaLabel = "คัดลอกลิงก์เชิญเข้าห้อง";
    copyInviteBtn.title = `คัดลอกลิงก์เชิญเข้าห้อง ${this.room.code}`;
    copyInviteBtn.className =
      "ws-touch-target px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.98] border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center transition cursor-pointer";
    copyInviteBtn.appendChild(makeIcon(Icons.Copy, "w-4 h-4"));
    copyInviteBtn.addEventListener("click", () => this.actions.onCopyInvite());

    roomControls.append(roomBtn, copyInviteBtn);

    // Current Status Badge + quick manual status switch (meeting / away / working)
    const meta = STATUS_META[this.currentStatus] ?? STATUS_META.away;
    const statusBadge = document.createElement("div");
    statusBadge.className = `flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold ${meta.badgeClass}`;
    const sDot = document.createElement("span");
    sDot.className = `w-2 h-2 rounded-full ${meta.dotClass}`;
    statusBadge.append(sDot, document.createTextNode(meta.label));

    // Quick status selector when working/meeting/away
    if (
      this.currentStatus === "working" ||
      this.currentStatus === "meeting" ||
      this.currentStatus === "away"
    ) {
      const quickSelect = document.createElement("select");
      quickSelect.ariaLabel = "สลับสถานะการทำงาน";
      quickSelect.className =
        "hidden md:block h-11 rounded-xl bg-slate-900 border border-slate-700 px-2.5 text-xs text-slate-200 cursor-pointer";
      const opts: { value: WorkStatus; label: string }[] = [
        { value: "working", label: "สถานะ: กำลังทำงาน" },
        { value: "meeting", label: "สถานะ: ประชุม" },
        { value: "away", label: "สถานะ: พักสายตา" },
      ];
      for (const opt of opts) {
        const el = document.createElement("option");
        el.value = opt.value;
        el.textContent = opt.label;
        if (opt.value === this.currentStatus) el.selected = true;
        quickSelect.appendChild(el);
      }
      quickSelect.addEventListener("change", () => {
        this.actions.onStatusChange(quickSelect.value as WorkStatus);
      });
      leftGroup.append(brand, roomControls, userPill, statusBadge, quickSelect);
    } else {
      leftGroup.append(brand, roomControls, userPill, statusBadge);
    }

    // Center/Right: Elapsed Work Timer + Next Attendance Action Buttons + History + Logout
    const rightGroup = document.createElement("div");
    rightGroup.className = "flex items-center gap-2 flex-wrap";

    // Timer
    const timerPill = document.createElement("div");
    timerPill.className =
      "hidden sm:flex items-center gap-1.5 rounded-xl bg-slate-900/90 border border-slate-700 px-3 h-11 text-xs font-mono tabular-nums text-slate-100";
    timerPill.appendChild(makeIcon(Icons.Clock, "w-4 h-4 text-indigo-300"));
    const timerValue = document.createElement("span");
    timerValue.className = "font-semibold tracking-wider tabular-nums";
    timerValue.textContent = this.computeElapsedFormatted();
    this.timerEl = timerValue;
    timerPill.appendChild(timerValue);
    rightGroup.appendChild(timerPill);

    // Allowed action buttons
    const allowed = this.summary?.allowed_actions ?? ["clock_in"];
    for (const actionType of allowed) {
      const cfg = ACTION_CONFIG[actionType];
      if (!cfg) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.disabled = this.pendingAction;
      btn.dataset.attendanceAction = actionType;
      btn.className = `ws-touch-target px-3 sm:px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition active:scale-[0.98] cursor-pointer disabled:opacity-60 shadow-sm ${cfg.btnClass}`;
      btn.append(
        makeIcon(cfg.icon, "w-4 h-4"),
        document.createTextNode(cfg.label)
      );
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
      rightGroup.appendChild(btn);
    }

    // History button
    const historyBtn = document.createElement("button");
    historyBtn.type = "button";
    historyBtn.ariaLabel = "ประวัติเข้างาน";
    historyBtn.className =
      "ws-touch-target px-3 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] border border-slate-600 text-slate-100 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer";
    const histLabel = document.createElement("span");
    histLabel.className = "hidden sm:inline";
    histLabel.textContent = "ประวัติเข้างาน";
    historyBtn.append(
      makeIcon(Icons.History, "w-4 h-4 text-indigo-300"),
      histLabel
    );
    historyBtn.addEventListener("click", () => this.actions.onOpenHistory());
    rightGroup.appendChild(historyBtn);

    // Logout button
    const logoutBtn = document.createElement("button");
    logoutBtn.type = "button";
    logoutBtn.ariaLabel = "ออกจากระบบ";
    logoutBtn.title = "ออกจากระบบ";
    logoutBtn.className =
      "ws-touch-target px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer";
    logoutBtn.appendChild(makeIcon(Icons.LogOut, "w-4 h-4"));
    logoutBtn.addEventListener("click", () => this.actions.onLogout());
    rightGroup.appendChild(logoutBtn);

    bar.append(leftGroup, rightGroup);
    this.root.replaceChildren(bar);

    this.timerId = window.setInterval(() => {
      if (this.timerEl) {
        this.timerEl.textContent = this.computeElapsedFormatted();
      }
    }, 1000);
  }

  private computeElapsedFormatted(): string {
    const s = this.summary;
    if (!s || !s.clock_in_at) {
      return "00:00:00";
    }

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
