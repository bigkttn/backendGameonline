import { api, ApiError } from "../services/api";
import type {
  RoomJoinResponse,
  RoomSummary,
  User,
  WorkType,
} from "../types/protocol";
import { attachFocusTrap } from "./focusTrap";
import { Icons, makeIcon } from "./icons";
import { getWorkTypeMeta, WORK_TYPE_OPTIONS } from "./workTypeMeta";

export interface RoomModalCallbacks {
  onJoinedRoom(res: RoomJoinResponse): Promise<void>;
  onOpenChange(open: boolean): void;
  onOpenCustomize(): void;
  onLogout(): void;
  onNotify(msg: string, tone?: "info" | "success" | "warning" | "error"): void;
}

export class RoomModal {
  private root: HTMLElement;
  private callbacks: RoomModalCallbacks;
  private isOpen = false;
  private lobbyMode = false;
  private activeTab: "join" | "create" = "join";
  private currentRoomCode = "";
  private user: User | null = null;
  private rooms: RoomSummary[] = [];
  private loading = false;
  private submitting = false;

  // Browser filters & selection
  private searchQuery = "";
  private filterWorkType: "all" | WorkType = "all";
  private selectedRoomCode = "";

  // Draft values kept on validation/API error
  private draftJoinCode = "";
  private draftJoinPasscode = "";
  private draftCreateName = "";
  private draftCreateCode = "";
  private draftCreatePasscode = "";
  private draftCreateWorkType: WorkType = "general";
  private draftCreatePublic = true;

  private escListener: ((e: KeyboardEvent) => void) | null = null;
  private detachTrap: (() => void) | null = null;
  private prevFocus: HTMLElement | null = null;
  private needsInitialFocus = false;
  private focusPasscodeOnOpen = false;

  private tableHost: HTMLElement | null = null;
  private countBadgeEl: HTMLElement | null = null;
  private filterRowEl: HTMLElement | null = null;

  constructor(root: HTMLElement, callbacks: RoomModalCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
  }

  setUser(user: User | null): void {
    this.user = user;
    if (this.isOpen) {
      this.render();
    }
  }

  setCurrentRoomCode(code: string): void {
    this.currentRoomCode = code;
  }

  async open(options?: {
    tab?: "join" | "create";
    lobbyMode?: boolean;
    prefillCode?: string;
    errorMessage?: string;
  }): Promise<void> {
    this.prevFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.isOpen = true;
    this.lobbyMode = options?.lobbyMode ?? false;
    this.needsInitialFocus = true;
    this.activeTab = options?.tab ?? "join";
    this.focusPasscodeOnOpen = Boolean(options?.prefillCode);
    if (options?.prefillCode) {
      const code = options.prefillCode.toUpperCase();
      this.draftJoinCode = code;
      this.selectedRoomCode = code;
    }
    this.root.classList.remove("hidden");
    this.callbacks.onOpenChange(true);

    if (this.escListener) {
      window.removeEventListener("keydown", this.escListener);
    }
    this.escListener = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !this.lobbyMode) {
        this.close();
      }
    };
    window.addEventListener("keydown", this.escListener);
    this.detachTrap?.();
    this.detachTrap = attachFocusTrap(this.root);

    this.render(options?.errorMessage ?? "");
    await this.loadRooms(options?.errorMessage ?? "");
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.detachTrap?.();
    this.detachTrap = null;
    this.root.classList.add("hidden");
    this.root.replaceChildren();
    if (this.escListener) {
      window.removeEventListener("keydown", this.escListener);
      this.escListener = null;
    }
    this.callbacks.onOpenChange(false);
    this.prevFocus?.focus();
  }

  private async loadRooms(keepError = ""): Promise<void> {
    this.loading = true;
    this.refreshBrowserTableOnly();
    try {
      const res = await api.listRooms();
      this.rooms = res.rooms;
    } catch {
      // keep existing list
    } finally {
      this.loading = false;
      if (this.isOpen) {
        if (this.tableHost && this.activeTab === "join") {
          this.refreshBrowserTableOnly();
        } else if (!this.root.contains(document.activeElement)) {
          this.render(keepError);
        }
      }
    }
  }

  private getFilteredRooms(): RoomSummary[] {
    const q = this.searchQuery.trim().toLowerCase();
    return this.rooms.filter((room) => {
      if (this.filterWorkType !== "all") {
        const wt = (room.work_type || "general").toLowerCase();
        if (wt !== this.filterWorkType) return false;
      }
      if (q) {
        const nameMatch = room.name.toLowerCase().includes(q);
        const codeMatch = room.code.toLowerCase().includes(q);
        if (!nameMatch && !codeMatch) return false;
      }
      return true;
    });
  }

  private refreshBrowserTableOnly(): void {
    const filtered = this.getFilteredRooms();
    if (this.countBadgeEl) {
      this.countBadgeEl.textContent = `แสดง ${filtered.length} จาก ${this.rooms.length} ห้อง`;
    }
    if (this.tableHost && this.activeTab === "join") {
      this.tableHost.replaceChildren(this.buildServerTable(filtered));
    }
  }

  private render(errorMessage = ""): void {
    this.root.replaceChildren();
    this.tableHost = null;
    this.countBadgeEl = null;
    this.filterRowEl = null;

    const backdrop = document.createElement("div");
    backdrop.className = this.lobbyMode
      ? "w-full h-full bg-slate-950/92 backdrop-blur-md flex items-start justify-center p-2.5 sm:p-5 overflow-y-auto ws-scroll"
      : "w-full h-full bg-slate-950/80 backdrop-blur-sm flex items-start justify-center p-2.5 sm:p-5 overflow-y-auto ws-scroll";
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop && !this.lobbyMode) this.close();
    });

    const dialog = document.createElement("div");
    dialog.role = "dialog";
    dialog.ariaModal = "true";
    dialog.setAttribute("aria-labelledby", "room-modal-title");
    dialog.dataset.roomLobby = this.lobbyMode ? "true" : "false";
    dialog.className =
      "ws-panel w-full max-w-5xl max-h-[90dvh] rounded-2xl flex flex-col overflow-hidden text-slate-100 my-auto";

    // 1. Header Row
    const header = document.createElement("div");
    header.className =
      "px-4 sm:px-5 py-3.5 border-b border-slate-700/80 bg-slate-900/60 flex flex-wrap items-center justify-between gap-3 shrink-0";

    const titleWrap = document.createElement("div");
    titleWrap.className = "flex items-center gap-2.5 min-w-0";
    const iconBox = document.createElement("div");
    iconBox.className =
      "w-10 h-10 rounded-xl bg-indigo-600/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300 shrink-0";
    iconBox.appendChild(makeIcon(Icons.DoorOpen, "w-5 h-5"));

    const titleTextWrap = document.createElement("div");
    titleTextWrap.className = "min-w-0";
    const titleRow = document.createElement("div");
    titleRow.className = "flex items-center gap-2 flex-wrap";

    const title = document.createElement("h2");
    title.id = "room-modal-title";
    title.className = "font-display text-base sm:text-lg font-bold text-white m-0";
    title.textContent = "ค้นหาห้องออฟฟิศ";

    const filtered = this.getFilteredRooms();
    const countBadge = document.createElement("span");
    countBadge.className =
      "px-2.5 py-0.5 rounded-full bg-indigo-600/25 border border-indigo-400/40 text-[11px] font-semibold text-indigo-200 tabular-nums";
    countBadge.textContent = `แสดง ${filtered.length} จาก ${this.rooms.length} ห้อง`;
    this.countBadgeEl = countBadge;

    titleRow.append(title, countBadge);

    const sub = document.createElement("p");
    sub.className = "text-xs text-slate-300 m-0 truncate";
    sub.textContent = this.lobbyMode
      ? "เลือกห้องจากรายการ ใส่รหัสเชิญ หรือสร้างห้องทีมของคุณเอง"
      : "สลับห้องออฟฟิศ หรือสร้างห้องใหม่สำหรับทีม";
    titleTextWrap.append(titleRow, sub);
    titleWrap.append(iconBox, titleTextWrap);

    // Right header: compact user pill + Customize + Logout (+ Close when !lobbyMode)
    const headerRight = document.createElement("div");
    headerRight.className = "flex items-center gap-2 flex-wrap";

    if (this.user) {
      const userPill = document.createElement("div");
      userPill.className =
        "hidden md:flex items-center gap-2 rounded-xl bg-slate-950/70 border border-slate-700/80 px-2.5 py-1.5";
      const dot = document.createElement("span");
      dot.className =
        "w-6 h-6 rounded-full border border-white/60 shrink-0 flex items-center justify-center text-[11px] font-bold text-white";
      dot.style.backgroundColor = this.user.avatar_color || "#6366F1";
      dot.textContent = (this.user.display_name || this.user.username)
        .slice(0, 1)
        .toUpperCase();

      const uName = document.createElement("span");
      uName.className = "text-xs font-semibold text-white max-w-[120px] truncate";
      uName.textContent = this.user.display_name;

      const wt = getWorkTypeMeta(this.user.work_type);
      const wtChip = document.createElement("span");
      wtChip.className = `px-1.5 py-0.5 rounded border text-[10px] font-semibold ${wt.badgeClass}`;
      wtChip.textContent = wt.shortLabel;

      userPill.append(dot, uName, wtChip);
      headerRight.appendChild(userPill);

      const customizeBtn = document.createElement("button");
      customizeBtn.type = "button";
      customizeBtn.dataset.openCustomize = "true";
      customizeBtn.className =
        "ws-touch-target px-3 rounded-xl bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-400/50 text-indigo-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition";
      customizeBtn.append(
        makeIcon(Icons.Palette, "w-4 h-4"),
        document.createTextNode("แต่งตัว 3D")
      );
      customizeBtn.addEventListener("click", () =>
        this.callbacks.onOpenCustomize()
      );
      headerRight.appendChild(customizeBtn);

      const logoutBtn = document.createElement("button");
      logoutBtn.type = "button";
      logoutBtn.ariaLabel = "ออกจากระบบ";
      logoutBtn.className =
        "ws-touch-target px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition";
      logoutBtn.append(
        makeIcon(Icons.LogOut, "w-4 h-4"),
        document.createTextNode("ออกจากระบบ")
      );
      logoutBtn.addEventListener("click", () => this.callbacks.onLogout());
      headerRight.appendChild(logoutBtn);
    }

    if (!this.lobbyMode) {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.ariaLabel = "ปิดหน้าต่างห้องออฟฟิศ";
      closeBtn.className =
        "ws-touch-target rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer transition";
      closeBtn.appendChild(makeIcon(Icons.X, "w-5 h-5"));
      closeBtn.addEventListener("click", () => this.close());
      headerRight.appendChild(closeBtn);
    }

    header.append(titleWrap, headerRight);
    dialog.appendChild(header);

    // 2. Error Banner (if any)
    if (errorMessage) {
      const errWrap = document.createElement("div");
      errWrap.className = "px-4 sm:px-5 pt-3 shrink-0";
      const errBox = document.createElement("div");
      errBox.role = "alert";
      errBox.setAttribute("aria-live", "assertive");
      errBox.className =
        "rounded-xl bg-red-950/90 border border-red-500/60 px-3.5 py-2.5 text-xs text-red-100 flex items-center gap-2";
      errBox.append(
        makeIcon(Icons.AlertCircle, "w-4 h-4 text-red-400 shrink-0"),
        document.createTextNode(errorMessage)
      );
      errWrap.appendChild(errBox);
      dialog.appendChild(errWrap);
    }

    // 3. Filter & Mode Action Toolbar
    const toolbar = document.createElement("div");
    toolbar.className =
      "px-4 sm:px-5 py-3 border-b border-slate-800 bg-slate-900/40 flex flex-col gap-2.5 shrink-0";

    const topBar = document.createElement("div");
    topBar.className =
      "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2";

    // Left: Tab switcher + Search box (when on browse tab)
    const leftBar = document.createElement("div");
    leftBar.className =
      "flex items-center gap-2 w-full sm:w-auto sm:flex-1 min-w-0";

    const browseTabBtn = this.makeTabButton(
      "รายการห้อง",
      Icons.DoorOpen,
      this.activeTab === "join",
      "join",
      () => {
        if (this.activeTab !== "join") {
          this.activeTab = "join";
          this.render();
        }
      }
    );

    if (this.activeTab === "join") {
      const searchWrap = document.createElement("div");
      searchWrap.className = "relative flex-1 min-w-0 sm:max-w-sm";

      const searchIcon = document.createElement("span");
      searchIcon.className =
        "pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400";
      searchIcon.appendChild(makeIcon(Icons.Search, "w-4 h-4"));

      const searchInput = document.createElement("input");
      searchInput.id = "room-search";
      searchInput.type = "search";
      searchInput.ariaLabel = "ค้นหาชื่อห้อง หรือ รหัสห้อง";
      searchInput.placeholder = "ค้นหาชื่อห้อง หรือ รหัสห้อง...";
      searchInput.value = this.searchQuery;
      searchInput.className =
        "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 pl-9 pr-3 text-base sm:text-xs text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
      searchInput.addEventListener("input", () => {
        this.searchQuery = searchInput.value;
        this.refreshBrowserTableOnly();
      });

      searchWrap.append(searchIcon, searchInput);
      leftBar.append(browseTabBtn, searchWrap);
    } else {
      leftBar.append(browseTabBtn);
    }

    // Right: Refresh + Create Room CTA
    const rightBar = document.createElement("div");
    rightBar.className = "flex items-center justify-end gap-2 shrink-0";

    if (this.activeTab === "join") {
      const refreshBtn = document.createElement("button");
      refreshBtn.type = "button";
      refreshBtn.ariaLabel = "รีเฟรชรายการห้อง";
      refreshBtn.title = "รีเฟรชรายการห้อง";
      refreshBtn.disabled = this.loading;
      refreshBtn.className =
        "ws-touch-target px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-60";
      refreshBtn.append(
        makeIcon(
          Icons.RotateCcw,
          this.loading ? "w-4 h-4 animate-spin" : "w-4 h-4"
        ),
        document.createTextNode("รีเฟรช")
      );
      refreshBtn.addEventListener("click", () => void this.loadRooms());
      rightBar.appendChild(refreshBtn);
    }

    const createTabBtn = this.makeTabButton(
      "สร้างห้องใหม่",
      Icons.Plus,
      this.activeTab === "create",
      "create",
      () => {
        if (this.activeTab !== "create") {
          this.activeTab = "create";
          this.render();
        }
      },
      "emerald"
    );
    rightBar.appendChild(createTabBtn);

    topBar.append(leftBar, rightBar);
    toolbar.appendChild(topBar);

    // Work-type filter chips (only on Browse tab)
    if (this.activeTab === "join") {
      const chipRow = document.createElement("div");
      chipRow.className = "flex items-center gap-1.5 overflow-x-auto ws-scroll pb-0.5";
      this.filterRowEl = chipRow;
      this.populateFilterChips(chipRow);
      toolbar.appendChild(chipRow);
    }

    dialog.appendChild(toolbar);

    // 4. Main Scrollable Body + Bottom Quick-Join Strip
    if (this.activeTab === "join") {
      const body = document.createElement("div");
      body.className = "flex-1 min-h-0 overflow-y-auto ws-scroll p-3 sm:p-4";

      const tableHost = document.createElement("div");
      tableHost.appendChild(this.buildServerTable(filtered));
      this.tableHost = tableHost;
      body.appendChild(tableHost);

      dialog.append(body, this.buildQuickJoinStrip());
    } else {
      const body = document.createElement("div");
      body.className = "flex-1 min-h-0 overflow-y-auto ws-scroll p-4 sm:p-5";
      body.appendChild(this.buildCreateForm());
      dialog.appendChild(body);
    }

    backdrop.appendChild(dialog);
    this.root.appendChild(backdrop);

    if (this.needsInitialFocus) {
      this.needsInitialFocus = false;
      const focusPass = this.focusPasscodeOnOpen;
      this.focusPasscodeOnOpen = false;
      window.setTimeout(() => {
        const target = focusPass
          ? dialog.querySelector<HTMLElement>("#room-join-passcode")
          : dialog.querySelector<HTMLElement>(
              "#room-search, #room-create-name, button, input"
            );
        target?.focus();
      }, 15);
    }
  }

  private populateFilterChips(container: HTMLElement): void {
    const chips: { id: "all" | WorkType; label: string }[] = [
      { id: "all", label: "ทั้งหมด" },
      ...WORK_TYPE_OPTIONS.map((w) => ({ id: w.id, label: w.shortLabel })),
    ];

    const frag = document.createDocumentFragment();
    for (const chip of chips) {
      const active = this.filterWorkType === chip.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.workTypeFilter = chip.id;
      btn.setAttribute("aria-pressed", String(active));
      btn.className = [
        "min-h-11 px-3 rounded-xl border text-xs font-semibold whitespace-nowrap transition cursor-pointer shrink-0",
        active
          ? "bg-indigo-600 border-indigo-400 text-white shadow-sm"
          : "bg-slate-900/80 hover:bg-slate-800 border-slate-700 text-slate-300",
      ].join(" ");
      btn.textContent = chip.label;
      btn.addEventListener("click", () => {
        this.filterWorkType = chip.id;
        if (this.filterRowEl) {
          this.populateFilterChips(this.filterRowEl);
        }
        this.refreshBrowserTableOnly();
      });
      frag.appendChild(btn);
    }
    container.replaceChildren(frag);
  }

  private buildServerTable(rooms: RoomSummary[]): HTMLElement {
    if (this.loading && this.rooms.length === 0) {
      const loadingBox = document.createElement("div");
      loadingBox.className =
        "rounded-xl border border-slate-800 bg-slate-900/50 py-12 text-center text-sm text-slate-300";
      loadingBox.textContent = "กำลังค้นหาห้องออฟฟิศที่เปิดอยู่...";
      return loadingBox;
    }

    const wrap = document.createElement("div");
    wrap.className =
      "w-full overflow-x-auto ws-scroll rounded-xl border border-slate-800 bg-slate-950/50";

    const table = document.createElement("table");
    table.className = "w-full text-left border-collapse text-xs";

    const thead = document.createElement("thead");
    thead.className =
      "sticky top-0 z-10 bg-slate-900/95 backdrop-blur border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-300";
    const headRow = document.createElement("tr");

    const headers: { label: string; cls: string }[] = [
      { label: "ห้องออฟฟิศ", cls: "px-2.5 sm:px-3.5 py-3 font-semibold" },
      {
        label: "ประเภทงาน",
        cls: "hidden sm:table-cell px-3 py-3 font-semibold whitespace-nowrap",
      },
      {
        label: "สิทธิ์",
        cls: "hidden sm:table-cell px-3 py-3 font-semibold whitespace-nowrap",
      },
      { label: "ผู้เล่น", cls: "px-2 sm:px-3 py-3 font-semibold whitespace-nowrap" },
      {
        label: "สัญญาณ",
        cls: "hidden md:table-cell px-3 py-3 font-semibold whitespace-nowrap",
      },
      {
        label: "เข้าห้อง",
        cls: "px-2.5 sm:px-3.5 py-3 font-semibold text-right whitespace-nowrap",
      },
    ];

    for (const h of headers) {
      const th = document.createElement("th");
      th.scope = "col";
      th.className = h.cls;
      th.textContent = h.label;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    tbody.className = "divide-y divide-slate-800/80";

    if (rooms.length === 0) {
      const emptyTr = document.createElement("tr");
      const emptyTd = document.createElement("td");
      emptyTd.colSpan = 6;
      emptyTd.className = "px-4 py-10 text-center";

      const emptyWrap = document.createElement("div");
      emptyWrap.className = "flex flex-col items-center gap-3 text-slate-300";
      const msg = document.createElement("div");
      msg.className = "text-sm";
      msg.textContent = "ไม่พบห้องที่ตรงกับการค้นหาหรือตัวกรอง";

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className =
        "ws-touch-target px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer transition";
      resetBtn.textContent = "ล้างตัวกรอง";
      resetBtn.addEventListener("click", () => {
        this.searchQuery = "";
        this.filterWorkType = "all";
        const searchEl = document.getElementById(
          "room-search"
        ) as HTMLInputElement | null;
        if (searchEl) searchEl.value = "";
        if (this.filterRowEl) {
          this.populateFilterChips(this.filterRowEl);
        }
        this.refreshBrowserTableOnly();
      });

      emptyWrap.append(msg, resetBtn);
      emptyTd.appendChild(emptyWrap);
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    } else {
      for (const room of rooms) {
        const isCurrent =
          !this.lobbyMode &&
          Boolean(this.currentRoomCode) &&
          room.code === this.currentRoomCode;
        const isSelected =
          Boolean(this.selectedRoomCode) && room.code === this.selectedRoomCode;
        const isPrefilled =
          Boolean(this.draftJoinCode) && room.code === this.draftJoinCode;

        const tr = document.createElement("tr");
        tr.dataset.roomRow = room.code;
        tr.className = [
          "transition-colors cursor-pointer",
          isCurrent
            ? "bg-indigo-950/60"
            : isSelected || isPrefilled
              ? "bg-emerald-950/35 ring-1 ring-inset ring-emerald-400/50"
              : "even:bg-slate-900/40 odd:bg-slate-950/35 hover:bg-indigo-950/45",
        ].join(" ");

        tr.addEventListener("click", (e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          this.selectedRoomCode = room.code;
          this.draftJoinCode = room.code;
          const codeEl = document.getElementById(
            "room-join-code"
          ) as HTMLInputElement | null;
          if (codeEl) codeEl.value = room.code;
          this.refreshBrowserTableOnly();
        });

        tr.addEventListener("dblclick", () => {
          if (isCurrent || this.submitting) return;
          if (room.has_passcode) {
            this.selectLockedRoom(room.code);
          } else {
            void this.submitJoin(room.code);
          }
        });

        // Col 1: Room Name + Code + Badges
        const tdRoom = document.createElement("td");
        tdRoom.className = "px-2.5 sm:px-3.5 py-2.5";

        const roomCell = document.createElement("div");
        roomCell.className = "flex items-center gap-2 sm:gap-2.5 min-w-0";

        const wt = getWorkTypeMeta(room.work_type);
        const iconPill = document.createElement("span");
        iconPill.className = `hidden sm:flex w-8 h-8 rounded-lg border items-center justify-center shrink-0 ${wt.badgeClass}`;
        iconPill.appendChild(makeIcon(Icons.Briefcase, "w-4 h-4"));

        const nameCol = document.createElement("div");
        nameCol.className = "min-w-0";
        const nameLine = document.createElement("div");
        nameLine.className = "flex items-center gap-1.5 sm:gap-2 flex-wrap";

        const nameEl = document.createElement("span");
        nameEl.className = "text-xs sm:text-sm font-semibold text-white truncate max-w-[130px] sm:max-w-[240px]";
        nameEl.textContent = room.name;

        const codeBadge = document.createElement("span");
        codeBadge.className =
          "px-1.5 sm:px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] sm:text-[11px] font-mono text-indigo-300";
        codeBadge.textContent = room.code;

        const mobileLockBadge = document.createElement("span");
        mobileLockBadge.className = room.has_passcode
          ? "sm:hidden inline-flex items-center text-amber-300"
          : "sm:hidden inline-flex items-center text-emerald-300";
        mobileLockBadge.title = room.has_passcode ? "มีรหัสผ่าน" : "เปิดฟรี";
        mobileLockBadge.appendChild(
          makeIcon(
            room.has_passcode ? Icons.Lock : Icons.LockOpen,
            "w-3 h-3"
          )
        );

        nameLine.append(nameEl, codeBadge, mobileLockBadge);

        if (isCurrent) {
          const curTag = document.createElement("span");
          curTag.className =
            "px-1.5 py-0.5 rounded bg-indigo-500/25 border border-indigo-400/50 text-[10px] font-semibold text-indigo-200";
          curTag.textContent = "อยู่ห้องนี้";
          nameLine.appendChild(curTag);
        } else if (isPrefilled) {
          const invTag = document.createElement("span");
          invTag.className =
            "px-1.5 py-0.5 rounded bg-emerald-500/25 border border-emerald-400/50 text-[10px] font-semibold text-emerald-200";
          invTag.textContent = "ลิงก์เชิญ";
          nameLine.appendChild(invTag);
        }

        nameCol.appendChild(nameLine);
        roomCell.append(iconPill, nameCol);
        tdRoom.appendChild(roomCell);

        // Col 2: Work Type (hidden on xs)
        const tdWt = document.createElement("td");
        tdWt.className = "hidden sm:table-cell px-3 py-2.5 whitespace-nowrap";
        const wtPill = document.createElement("span");
        wtPill.className = `inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${wt.badgeClass}`;
        wtPill.textContent = wt.shortLabel;
        tdWt.appendChild(wtPill);

        // Col 3: Lock / Access (hidden on xs, compact badge shown inline in Col 1)
        const tdAccess = document.createElement("td");
        tdAccess.className = "hidden sm:table-cell px-3 py-2.5 whitespace-nowrap";
        const lockSpan = document.createElement("span");
        lockSpan.className = room.has_passcode
          ? "inline-flex items-center gap-1 text-xs font-medium text-amber-300"
          : "inline-flex items-center gap-1 text-xs font-medium text-emerald-300";
        lockSpan.append(
          makeIcon(
            room.has_passcode ? Icons.Lock : Icons.LockOpen,
            "w-3.5 h-3.5"
          ),
          document.createTextNode(room.has_passcode ? "มีรหัสผ่าน" : "เปิดฟรี")
        );
        tdAccess.appendChild(lockSpan);

        // Col 4: Online Players
        const tdPlayers = document.createElement("td");
        tdPlayers.className = "px-2 sm:px-3 py-2.5 whitespace-nowrap tabular-nums";
        const pWrap = document.createElement("span");
        pWrap.className = "inline-flex items-center gap-1.5 text-xs text-slate-200";
        const actDot = document.createElement("span");
        actDot.className =
          room.online_count > 0
            ? "w-2 h-2 rounded-full bg-emerald-400"
            : "w-2 h-2 rounded-full bg-slate-500";
        pWrap.append(
          actDot,
          makeIcon(Icons.Users, "w-3.5 h-3.5 text-slate-300"),
          document.createTextNode(`${room.online_count} คน`)
        );
        tdPlayers.appendChild(pWrap);

        // Col 5: Signal Strength (hidden < md)
        const tdSignal = document.createElement("td");
        tdSignal.className = "hidden md:table-cell px-3 py-2.5 whitespace-nowrap";
        const sigWrap = document.createElement("div");
        sigWrap.className = "inline-flex items-center gap-1.5 text-emerald-300 text-[11px] font-medium";
        const bars = document.createElement("span");
        bars.className = "inline-flex items-end gap-0.5 h-3.5";
        bars.setAttribute("aria-hidden", "true");
        for (const hCls of ["h-1.5", "h-2.5", "h-3.5"]) {
          const b = document.createElement("span");
          b.className = `w-1 rounded-xs bg-emerald-400 ${hCls}`;
          bars.appendChild(b);
        }
        sigWrap.append(bars, document.createTextNode("พร้อมเข้า"));
        tdSignal.appendChild(sigWrap);

        // Col 6: Join Action Button
        const tdAction = document.createElement("td");
        tdAction.className = "px-2.5 sm:px-3.5 py-2.5 text-right whitespace-nowrap";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.joinRoomCode = room.code;
        btn.disabled = isCurrent || this.submitting;
        btn.className = isCurrent
          ? "min-h-[44px] px-2.5 sm:px-3 rounded-xl bg-indigo-600/30 border border-indigo-400/50 text-indigo-200 text-xs font-semibold"
          : room.has_passcode
            ? "min-h-[44px] px-2.5 sm:px-3.5 rounded-xl bg-amber-600/25 hover:bg-amber-600/40 border border-amber-400/50 text-amber-100 text-xs font-semibold cursor-pointer transition"
            : "min-h-[44px] px-2.5 sm:px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/50 text-white text-xs font-semibold cursor-pointer transition";
        btn.textContent = isCurrent
          ? "อยู่ห้องนี้"
          : room.has_passcode
            ? "ใส่รหัสผ่าน"
            : "เข้าห้อง";
        btn.addEventListener("click", () => {
          if (room.has_passcode) {
            this.selectLockedRoom(room.code);
          } else {
            void this.submitJoin(room.code);
          }
        });
        tdAction.appendChild(btn);

        tr.append(tdRoom, tdWt, tdAccess, tdPlayers, tdSignal, tdAction);
        tbody.appendChild(tr);
      }
    }

    table.append(thead, tbody);
    wrap.appendChild(table);
    return wrap;
  }

  private selectLockedRoom(code: string): void {
    this.selectedRoomCode = code;
    this.draftJoinCode = code;
    this.draftJoinPasscode = "";
    const codeEl = document.getElementById(
      "room-join-code"
    ) as HTMLInputElement | null;
    const passEl = document.getElementById(
      "room-join-passcode"
    ) as HTMLInputElement | null;
    if (codeEl) codeEl.value = code;
    if (passEl) {
      passEl.value = "";
      passEl.focus();
    }
    this.refreshBrowserTableOnly();
  }

  private buildQuickJoinStrip(): HTMLElement {
    const form = document.createElement("form");
    form.className =
      "px-4 sm:px-5 py-3 border-t border-slate-700/80 bg-slate-900/75 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0";

    const label = document.createElement("span");
    label.className =
      "text-xs font-semibold text-slate-300 flex items-center gap-1.5 shrink-0";
    label.append(
      makeIcon(Icons.KeyRound, "w-4 h-4 text-indigo-300"),
      document.createTextNode("เข้าด้วยรหัส:")
    );

    const codeInput = document.createElement("input");
    codeInput.id = "room-join-code";
    codeInput.type = "text";
    codeInput.required = true;
    codeInput.maxLength = 16;
    codeInput.ariaLabel = "รหัสห้อง";
    codeInput.placeholder = "รหัสห้อง (เช่น MAIN)";
    codeInput.value = this.draftJoinCode;
    codeInput.className =
      "h-11 min-h-[44px] shrink-0 sm:w-44 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-xs uppercase tracking-wider font-mono text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    codeInput.addEventListener("input", () => {
      this.draftJoinCode = codeInput.value.toUpperCase();
      codeInput.value = this.draftJoinCode;
    });

    const passInput = document.createElement("input");
    passInput.id = "room-join-passcode";
    passInput.type = "password";
    passInput.ariaLabel = "รหัสผ่านห้อง";
    passInput.placeholder = "รหัสผ่านห้อง (ถ้ามี)";
    passInput.value = this.draftJoinPasscode;
    passInput.className =
      "h-11 min-h-[44px] shrink-0 sm:flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-xs text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    passInput.addEventListener("input", () => {
      this.draftJoinPasscode = passInput.value;
    });

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.disabled = this.submitting;
    submitBtn.className =
      "ws-touch-target px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition shrink-0";
    submitBtn.append(
      makeIcon(Icons.DoorOpen, "w-4 h-4"),
      document.createTextNode(
        this.submitting ? "กำลังเข้าห้อง..." : "เข้าด้วยรหัส"
      )
    );

    form.append(label, codeInput, passInput, submitBtn);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (this.submitting) return;
      const code = this.draftJoinCode.trim().toUpperCase();
      if (!code) return;
      await this.submitJoin(code, this.draftJoinPasscode.trim() || undefined);
    });

    return form;
  }

  private buildCreateForm(): HTMLElement {
    const form = document.createElement("form");
    form.className =
      "rounded-xl bg-slate-900/75 border border-slate-700/80 p-4 sm:p-5 space-y-4 max-w-2xl mx-auto";

    const row1 = document.createElement("div");
    row1.className = "grid grid-cols-1 sm:grid-cols-2 gap-3.5";

    const nameGroup = document.createElement("div");
    const nameLabel = document.createElement("label");
    nameLabel.htmlFor = "room-create-name";
    nameLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    nameLabel.textContent = "ชื่อห้องออฟฟิศ *";

    const nameInput = document.createElement("input");
    nameInput.id = "room-create-name";
    nameInput.type = "text";
    nameInput.required = true;
    nameInput.minLength = 2;
    nameInput.maxLength = 60;
    nameInput.placeholder = "เช่น ทีม Dev บริษัท ABC";
    nameInput.value = this.draftCreateName;
    nameInput.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    nameInput.addEventListener("input", () => {
      this.draftCreateName = nameInput.value;
    });
    nameGroup.append(nameLabel, nameInput);

    const wtGroup = document.createElement("div");
    const wtLabel = document.createElement("label");
    wtLabel.htmlFor = "room-create-work-type";
    wtLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    wtLabel.textContent = "ประเภทงานของห้อง";

    const wtSelect = document.createElement("select");
    wtSelect.id = "room-create-work-type";
    wtSelect.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100 focus:border-indigo-400";
    for (const wt of WORK_TYPE_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = wt.id;
      opt.textContent = wt.label;
      if (wt.id === this.draftCreateWorkType) opt.selected = true;
      wtSelect.appendChild(opt);
    }
    wtSelect.addEventListener("change", () => {
      this.draftCreateWorkType = wtSelect.value as WorkType;
    });
    wtGroup.append(wtLabel, wtSelect);

    row1.append(nameGroup, wtGroup);

    const row2 = document.createElement("div");
    row2.className = "grid grid-cols-1 sm:grid-cols-2 gap-3.5";

    const codeGroup = document.createElement("div");
    const codeLabel = document.createElement("label");
    codeLabel.htmlFor = "room-create-code";
    codeLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    codeLabel.textContent = "รหัสห้อง (เว้นว่าง = สุ่มอัตโนมัติ)";

    const codeInput = document.createElement("input");
    codeInput.id = "room-create-code";
    codeInput.type = "text";
    codeInput.maxLength = 16;
    codeInput.placeholder = "เช่น TEAM01 (A-Z, 0-9)";
    codeInput.value = this.draftCreateCode;
    codeInput.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm uppercase tracking-wider font-mono text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    codeInput.addEventListener("input", () => {
      this.draftCreateCode = codeInput.value.toUpperCase();
      codeInput.value = this.draftCreateCode;
    });
    codeGroup.append(codeLabel, codeInput);

    const passGroup = document.createElement("div");
    const passLabel = document.createElement("label");
    passLabel.htmlFor = "room-create-passcode";
    passLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    passLabel.textContent = "ตั้งรหัสผ่านห้อง (ไม่บังคับ)";

    const passInput = document.createElement("input");
    passInput.id = "room-create-passcode";
    passInput.type = "password";
    passInput.placeholder = "อย่างน้อย 3 ตัว หรือเว้นว่าง";
    passInput.value = this.draftCreatePasscode;
    passInput.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    passInput.addEventListener("input", () => {
      this.draftCreatePasscode = passInput.value;
    });
    passGroup.append(passLabel, passInput);

    row2.append(codeGroup, passGroup);

    const pubLabel = document.createElement("label");
    pubLabel.className =
      "flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer min-h-11";
    const pubCheck = document.createElement("input");
    pubCheck.type = "checkbox";
    pubCheck.checked = this.draftCreatePublic;
    pubCheck.className = "w-5 h-5 rounded accent-indigo-500 cursor-pointer";
    pubCheck.addEventListener("change", () => {
      this.draftCreatePublic = pubCheck.checked;
    });
    pubLabel.append(
      pubCheck,
      document.createTextNode(
        "แสดงห้องนี้ในรายการห้องสาธารณะ (ถ้าไม่ติ๊ก ต้องรู้รหัสห้องเท่านั้นจึงจะเข้าได้)"
      )
    );

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.disabled = this.submitting;
    submitBtn.className =
      "w-full ws-touch-target rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition";
    submitBtn.append(
      makeIcon(Icons.Plus, "w-4 h-4"),
      document.createTextNode(
        this.submitting ? "กำลังสร้างห้อง..." : "สร้างห้องและเข้าใช้งานทันที"
      )
    );

    form.append(row1, row2, pubLabel, submitBtn);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (this.submitting) return;
      this.submitting = true;
      this.render();
      try {
        const res = await api.createRoom({
          name: this.draftCreateName.trim(),
          code: this.draftCreateCode.trim() || undefined,
          passcode: this.draftCreatePasscode.trim() || undefined,
          is_public: this.draftCreatePublic,
          work_type: this.draftCreateWorkType,
        });
        this.draftCreateName = "";
        this.draftCreateCode = "";
        this.draftCreatePasscode = "";
        this.submitting = false;
        this.close();
        await this.callbacks.onJoinedRoom(res);
      } catch (err) {
        this.submitting = false;
        const msg =
          err instanceof ApiError ? err.message : "สร้างห้องไม่สำเร็จ";
        this.render(msg);
      }
    });

    return form;
  }

  private async submitJoin(code: string, passcode?: string): Promise<void> {
    this.submitting = true;
    this.render();
    try {
      const res = await api.joinRoom(code, passcode);
      this.draftJoinPasscode = "";
      this.submitting = false;
      this.close();
      await this.callbacks.onJoinedRoom(res);
    } catch (err) {
      this.submitting = false;
      const msg = err instanceof ApiError ? err.message : "เข้าห้องไม่สำเร็จ";
      this.render(msg);
    }
  }

  private makeTabButton(
    label: string,
    icon: typeof Icons.KeyRound,
    active: boolean,
    tabId: "join" | "create",
    onClick: () => void,
    tone: "indigo" | "emerald" = "indigo"
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.roomTab = tabId;
    btn.setAttribute("aria-pressed", String(active));
    const activeCls =
      tone === "emerald"
        ? "bg-emerald-600 border-emerald-400/60 text-white shadow"
        : "bg-indigo-600 border-indigo-400/60 text-white shadow";
    const idleCls =
      tone === "emerald"
        ? "bg-emerald-600/20 hover:bg-emerald-600/35 border-emerald-400/40 text-emerald-100"
        : "bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800";

    btn.className = `ws-touch-target px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer border whitespace-nowrap ${
      active ? activeCls : idleCls
    }`;
    btn.append(makeIcon(icon, "w-4 h-4"), document.createTextNode(label));
    btn.addEventListener("click", onClick);
    return btn;
  }
}
