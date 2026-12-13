import type {
  ChatMessage,
  DailySummary,
  PlayerPresence,
  WorkStatus,
} from "../types/protocol";
import { Icons, makeIcon } from "./icons";
import { getWorkTypeMeta } from "./workTypeMeta";

export interface SidebarActions {
  onFocusPlayer(userId: string): void;
  onSendChat(zone: string, content: string): void;
  onInputFocusChange(focused: boolean): void;
  onStateChange?: (open: boolean, onlineCount: number, unreadCount: number) => void;
}

const ZONE_LABELS: Record<string, string> = {
  reception: "โซนรับรอง",
  work_zone: "โซนทำงาน",
  meeting_a: "ห้องประชุม A",
  meeting_b: "ห้องประชุม B",
  lounge: "คาเฟ่",
  global: "ทั้งออฟฟิศ",
};

const STATUS_DOT: Record<WorkStatus, string> = {
  working: "bg-emerald-400",
  lunch: "bg-amber-400",
  meeting: "bg-purple-400",
  away: "bg-slate-400",
  clocked_out: "bg-red-400",
  offline: "bg-slate-600",
};

const STATUS_TEXT: Record<WorkStatus, string> = {
  working: "ทำงาน",
  lunch: "พักเที่ยง",
  meeting: "ประชุม",
  away: "พักสายตา",
  clocked_out: "ออกงานแล้ว",
  offline: "ออฟไลน์",
};

function formatTimeBkk(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const bkk = new Date(ms + 7 * 3600 * 1000);
  return bkk.toISOString().slice(11, 16);
}

export class Sidebar {
  private root: HTMLElement;
  private actions: SidebarActions;

  // Start tucked away cleanly so players see an open game world; 1-tap Top-Right button opens it!
  private collapsed = true;
  private activeTab: "chat" | "members" = "chat";
  private selfUserId = "";
  private currentZone = "reception";
  private chatScope: "global" | "zone" = "global";
  private unreadCount = 0;

  private players: PlayerPresence[] = [];
  private teamSummaries = new Map<string, DailySummary>();
  private messages: ChatMessage[] = [];
  private lastRosterKey = "";

  private panelEl: HTMLElement | null = null;
  private chatTabBtn: HTMLButtonElement | null = null;
  private membersTabBtn: HTMLButtonElement | null = null;
  private chatViewEl: HTMLElement | null = null;
  private membersViewEl: HTMLElement | null = null;
  private rosterListEl: HTMLElement | null = null;
  private chatListEl: HTMLElement | null = null;
  private globalTabBtn: HTMLButtonElement | null = null;
  private zoneTabBtn: HTMLButtonElement | null = null;

  constructor(root: HTMLElement, actions: SidebarActions) {
    this.root = root;
    this.actions = actions;
    this.buildShell();
  }

  isOpen(): boolean {
    return !this.collapsed;
  }

  toggle(): boolean {
    this.setOpen(this.collapsed);
    return !this.collapsed;
  }

  setOpen(open: boolean): void {
    this.collapsed = !open;
    if (open) {
      this.unreadCount = 0;
    }
    this.syncCollapsed();
    this.emitState();
  }

  setSelfUserId(userId: string): void {
    this.selfUserId = userId;
    this.renderRoster();
  }

  setCurrentZone(zoneId: string): void {
    this.currentZone = zoneId;
    if (this.zoneTabBtn) {
      this.zoneTabBtn.textContent = `โซน: ${ZONE_LABELS[zoneId] ?? zoneId}`;
    }
    if (this.chatScope === "zone") {
      this.renderMessages();
    }
  }

  setPlayers(players: PlayerPresence[]): void {
    this.players = players;
    this.renderRoster();
    this.emitState();
  }

  setTeamSummaries(summaries: DailySummary[]): void {
    this.teamSummaries.clear();
    for (const s of summaries) {
      this.teamSummaries.set(s.user_id, s);
    }
    this.renderRoster();
  }

  setMessages(messages: ChatMessage[]): void {
    this.messages = messages;
    this.renderMessages();
  }

  appendMessage(msg: ChatMessage): void {
    if (this.messages.some((m) => m.id === msg.id)) return;
    this.messages.push(msg);
    if (this.messages.length > 150) {
      this.messages = this.messages.slice(-150);
    }
    if (this.collapsed && msg.user_id !== this.selfUserId) {
      this.unreadCount += 1;
      this.emitState();
    }
    this.renderMessages();
  }

  private emitState(): void {
    this.actions.onStateChange?.(
      !this.collapsed,
      this.players.length,
      this.unreadCount
    );
  }

  private buildShell(): void {
    const panel = document.createElement("div");
    panel.dataset.sidebarPanel = "true";
    panel.className =
      "pointer-events-auto ws-popover w-[320px] max-w-[calc(100vw-20px)] h-full rounded-2xl flex flex-col overflow-hidden text-slate-100";
    this.panelEl = panel;

    // Header: Segmented Tab Switcher (แชททีม | สมาชิก N) + Close button
    const header = document.createElement("div");
    header.className =
      "px-2.5 py-2 border-b border-slate-700/70 flex items-center justify-between gap-2 bg-slate-900/50";

    const tabBar = document.createElement("div");
    tabBar.className =
      "flex-1 grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-950/80 border border-slate-800";

    const chatTabBtn = document.createElement("button");
    chatTabBtn.type = "button";
    chatTabBtn.dataset.sidebarTab = "chat";
    chatTabBtn.addEventListener("click", () => {
      this.activeTab = "chat";
      this.syncActiveTab();
    });
    this.chatTabBtn = chatTabBtn;

    const membersTabBtn = document.createElement("button");
    membersTabBtn.type = "button";
    membersTabBtn.dataset.sidebarTab = "members";
    membersTabBtn.addEventListener("click", () => {
      this.activeTab = "members";
      this.syncActiveTab();
    });
    this.membersTabBtn = membersTabBtn;

    tabBar.append(chatTabBtn, membersTabBtn);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "ซ่อนแผงสมาชิกและแชททีม";
    closeBtn.title = "ซ่อนแผงแชท/สมาชิก";
    closeBtn.className =
      "ws-touch-target rounded-xl text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition cursor-pointer shrink-0";
    closeBtn.appendChild(makeIcon(Icons.X, "w-4 h-4"));
    closeBtn.addEventListener("click", () => this.setOpen(false));

    header.append(tabBar, closeBtn);

    // View 1: Chat View (full height!)
    const chatView = document.createElement("div");
    chatView.className = "flex-1 flex flex-col min-h-0";
    this.chatViewEl = chatView;

    const scopeBar = document.createElement("div");
    scopeBar.className =
      "px-3 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2";

    const scopeLabel = document.createElement("span");
    scopeLabel.className = "text-[11px] font-semibold text-slate-300";
    scopeLabel.textContent = "ช่องแชท";

    const scopeTabs = document.createElement("div");
    scopeTabs.className =
      "inline-flex rounded-lg bg-slate-950/90 border border-slate-800 p-0.5";

    const globalBtn = document.createElement("button");
    globalBtn.type = "button";
    globalBtn.textContent = "ทั้งห้อง";
    globalBtn.addEventListener("click", () => {
      this.chatScope = "global";
      this.syncScopeTabs();
      this.renderMessages();
    });
    this.globalTabBtn = globalBtn;

    const zoneBtn = document.createElement("button");
    zoneBtn.type = "button";
    zoneBtn.textContent = `โซน: ${ZONE_LABELS[this.currentZone] ?? this.currentZone}`;
    zoneBtn.addEventListener("click", () => {
      this.chatScope = "zone";
      this.syncScopeTabs();
      this.renderMessages();
    });
    this.zoneTabBtn = zoneBtn;

    scopeTabs.append(globalBtn, zoneBtn);
    scopeBar.append(scopeLabel, scopeTabs);

    const chatList = document.createElement("div");
    chatList.className = "flex-1 overflow-y-auto ws-scroll p-3 space-y-2.5";
    this.chatListEl = chatList;

    const form = document.createElement("form");
    form.className =
      "p-2.5 border-t border-slate-800/80 bg-slate-950/60 flex items-center gap-2";

    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "พิมพ์ข้อความถึงทีม...";
    input.maxLength = 400;
    input.ariaLabel = "พิมพ์ข้อความแชท";
    input.className =
      "flex-1 h-11 rounded-xl bg-slate-900 border border-slate-700 px-3 text-base sm:text-xs text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    input.addEventListener("focus", () => this.actions.onInputFocusChange(true));
    input.addEventListener("blur", () => this.actions.onInputFocusChange(false));

    const sendBtn = document.createElement("button");
    sendBtn.type = "submit";
    sendBtn.ariaLabel = "ส่งข้อความ";
    sendBtn.className =
      "ws-touch-target rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white flex items-center justify-center transition cursor-pointer shrink-0";
    sendBtn.appendChild(makeIcon(Icons.Send, "w-4 h-4"));

    form.append(input, sendBtn);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const zone = this.chatScope === "zone" ? this.currentZone : "global";
      this.actions.onSendChat(zone, text);
      input.value = "";
    });

    chatView.append(scopeBar, chatList, form);

    // View 2: Members Roster View (full height!)
    const membersView = document.createElement("div");
    membersView.className = "flex-1 overflow-y-auto ws-scroll p-2.5 space-y-1.5";
    this.membersViewEl = membersView;
    this.rosterListEl = membersView;

    panel.append(header, chatView, membersView);
    this.root.replaceChildren(panel);

    this.syncActiveTab();
    this.syncScopeTabs();
    this.syncCollapsed();
  }

  private syncCollapsed(): void {
    if (!this.panelEl) return;
    if (this.collapsed) {
      this.panelEl.classList.add("hidden");
    } else {
      this.panelEl.classList.remove("hidden");
    }
  }

  private syncActiveTab(): void {
    if (!this.chatTabBtn || !this.membersTabBtn || !this.chatViewEl || !this.membersViewEl) {
      return;
    }
    const base =
      "min-h-[38px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer";
    const active = "bg-indigo-600 text-white shadow-sm";
    const idle = "text-slate-300 hover:text-white hover:bg-white/5";

    this.chatTabBtn.ariaPressed = String(this.activeTab === "chat");
    this.chatTabBtn.className = `${base} ${this.activeTab === "chat" ? active : idle}`;
    this.chatTabBtn.replaceChildren(
      makeIcon(Icons.MessageSquare, "w-3.5 h-3.5"),
      document.createTextNode("แชททีม")
    );

    this.membersTabBtn.ariaPressed = String(this.activeTab === "members");
    this.membersTabBtn.className = `${base} ${this.activeTab === "members" ? active : idle}`;
    this.membersTabBtn.replaceChildren(
      makeIcon(Icons.Users, "w-3.5 h-3.5"),
      document.createTextNode(`สมาชิก (${this.players.length})`)
    );

    if (this.activeTab === "chat") {
      this.chatViewEl.classList.remove("hidden");
      this.membersViewEl.classList.add("hidden");
    } else {
      this.chatViewEl.classList.add("hidden");
      this.membersViewEl.classList.remove("hidden");
    }
  }

  private syncScopeTabs(): void {
    if (!this.globalTabBtn || !this.zoneTabBtn) return;
    const base =
      "px-2.5 min-h-[34px] rounded-md text-[11px] font-semibold transition cursor-pointer inline-flex items-center";
    const active = "bg-indigo-600 text-white";
    const idle = "text-slate-300 hover:text-white";
    this.globalTabBtn.setAttribute("aria-pressed", String(this.chatScope === "global"));
    this.zoneTabBtn.setAttribute("aria-pressed", String(this.chatScope === "zone"));
    this.globalTabBtn.className = `${base} ${this.chatScope === "global" ? active : idle}`;
    this.zoneTabBtn.className = `${base} ${this.chatScope === "zone" ? active : idle}`;
  }

  private renderRoster(): void {
    if (!this.rosterListEl) return;

    // Keep members tab label fresh
    this.syncActiveTab();

    const sorted = [...this.players].sort((a, b) => {
      if (a.user_id === this.selfUserId) return -1;
      if (b.user_id === this.selfUserId) return 1;
      const weight = (s: WorkStatus) =>
        s === "working"
          ? 0
          : s === "meeting"
            ? 1
            : s === "lunch"
              ? 2
              : s === "away"
                ? 3
                : 4;
      const diff = weight(a.work_status) - weight(b.work_status);
      if (diff !== 0) return diff;
      return a.display_name.localeCompare(b.display_name);
    });

    const rosterKey = sorted
      .map((p) => {
        const clockIn = this.teamSummaries.get(p.user_id)?.clock_in_at ?? "";
        return `${p.user_id}|${p.username}|${p.display_name}|${p.avatar_color}|${p.work_type ?? "general"}|${p.work_status}|${p.zone}|${p.mic_on}|${p.screen_sharing}|${clockIn}`;
      })
      .join(";");

    if (rosterKey === this.lastRosterKey && this.rosterListEl.childElementCount > 0) {
      return;
    }
    this.lastRosterKey = rosterKey;

    const frag = document.createDocumentFragment();
    for (const p of sorted) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "w-full text-left rounded-xl bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800/90 hover:border-indigo-500/40 px-2.5 py-2 flex items-center gap-2.5 transition cursor-pointer";
      btn.addEventListener("click", () => {
        this.actions.onFocusPlayer(p.user_id);
        if (window.innerWidth < 768) {
          this.setOpen(false);
        }
      });

      const avatar = document.createElement("div");
      avatar.className =
        "relative w-9 h-9 rounded-full border border-white/30 shrink-0 flex items-center justify-center text-xs font-bold text-white";
      avatar.style.backgroundColor = p.avatar_color || "#6366F1";
      avatar.textContent = (p.display_name || p.username).slice(0, 1).toUpperCase();

      const statusDot = document.createElement("span");
      statusDot.className = `absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-900 ${
        STATUS_DOT[p.work_status] ?? STATUS_DOT.away
      }`;
      avatar.appendChild(statusDot);

      const info = document.createElement("div");
      info.className = "flex-1 min-w-0";

      const topRow = document.createElement("div");
      topRow.className = "flex items-center gap-1.5";
      const name = document.createElement("span");
      name.className = "text-xs font-semibold text-white truncate";
      name.textContent =
        p.user_id === this.selfUserId
          ? `${p.display_name} (คุณ)`
          : p.display_name;
      topRow.appendChild(name);

      if (p.username.startsWith("bot_")) {
        const aiBadge = document.createElement("span");
        aiBadge.className =
          "px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-[10px] font-bold text-sky-200 leading-none shrink-0";
        aiBadge.textContent = "AI";
        topRow.appendChild(aiBadge);
      } else {
        const wt = getWorkTypeMeta(p.work_type);
        const wtBadge = document.createElement("span");
        wtBadge.className = `px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none shrink-0 ${wt.badgeClass}`;
        wtBadge.textContent = wt.shortLabel;
        topRow.appendChild(wtBadge);
      }

      const subRow = document.createElement("div");
      subRow.className =
        "text-[11px] text-slate-300 truncate flex items-center gap-1.5";
      const summary = this.teamSummaries.get(p.user_id);
      const clockInStr = summary?.clock_in_at
        ? ` • เข้า ${formatTimeBkk(summary.clock_in_at)}`
        : "";
      subRow.textContent = `${STATUS_TEXT[p.work_status] ?? p.work_status} • ${
        ZONE_LABELS[p.zone] ?? p.zone
      }${clockInStr}`;

      info.append(topRow, subRow);

      const badges = document.createElement("div");
      badges.className = "flex items-center gap-1 shrink-0";
      if (p.mic_on) {
        const mic = document.createElement("span");
        mic.title = "เปิดไมค์";
        mic.className =
          "p-1 rounded-md bg-emerald-500/20 text-emerald-300 inline-flex items-center";
        mic.appendChild(makeIcon(Icons.Mic, "w-3.5 h-3.5"));
        badges.appendChild(mic);
      }
      if (p.screen_sharing) {
        const scr = document.createElement("span");
        scr.title = "กำลังแชร์หน้าจอ";
        scr.className =
          "p-1 rounded-md bg-indigo-500/25 text-indigo-300 inline-flex items-center";
        scr.appendChild(makeIcon(Icons.MonitorUp, "w-3.5 h-3.5"));
        badges.appendChild(scr);
      }

      btn.append(avatar, info, badges);
      frag.appendChild(btn);
    }

    if (sorted.length === 0) {
      const empty = document.createElement("div");
      empty.className = "py-8 text-center text-xs text-slate-400";
      empty.textContent = "กำลังโหลดรายชื่อสมาชิก...";
      frag.appendChild(empty);
    }

    this.rosterListEl.replaceChildren(frag);
  }

  private renderMessages(): void {
    if (!this.chatListEl) return;

    const visible =
      this.chatScope === "global"
        ? this.messages
        : this.messages.filter(
            (m) => m.zone === this.currentZone || m.zone === "global"
          );

    const frag = document.createDocumentFragment();
    for (const msg of visible) {
      const isSelf = msg.user_id === this.selfUserId;
      const item = document.createElement("div");
      item.className = isSelf
        ? "rounded-2xl bg-indigo-600/25 border border-indigo-400/35 px-3 py-2"
        : "rounded-2xl bg-slate-900/80 border border-slate-800 px-3 py-2";

      const meta = document.createElement("div");
      meta.className = "flex items-center justify-between gap-2 mb-0.5";

      const sender = document.createElement("span");
      sender.className = "text-[11px] font-bold text-indigo-300 truncate";
      sender.textContent = msg.display_name;

      const rightMeta = document.createElement("span");
      rightMeta.className = "text-[10px] text-slate-400 shrink-0";
      const zoneTag = ZONE_LABELS[msg.zone] ?? msg.zone;
      rightMeta.textContent = `${zoneTag} • ${formatTimeBkk(msg.created_at)}`;

      meta.append(sender, rightMeta);

      const content = document.createElement("div");
      content.className =
        "text-xs text-slate-100 [overflow-wrap:anywhere] leading-relaxed";
      content.textContent = msg.content;

      item.append(meta, content);
      frag.appendChild(item);
    }

    if (visible.length === 0) {
      const empty = document.createElement("div");
      empty.className = "py-10 text-center text-xs text-slate-400";
      empty.textContent = "ยังไม่มีข้อความ เริ่มทักทายทีมได้เลย!";
      frag.appendChild(empty);
    }

    this.chatListEl.replaceChildren(frag);
    this.chatListEl.scrollTop = this.chatListEl.scrollHeight;
  }
}
