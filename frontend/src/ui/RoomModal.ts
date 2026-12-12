import { api, ApiError } from "../services/api";
import type { RoomJoinResponse, RoomSummary } from "../types/protocol";
import { attachFocusTrap } from "./focusTrap";
import { Icons, makeIcon } from "./icons";

export interface RoomModalCallbacks {
  onJoinedRoom(res: RoomJoinResponse): Promise<void>;
  onOpenChange(open: boolean): void;
  onNotify(msg: string, tone?: "info" | "success" | "warning" | "error"): void;
}

export class RoomModal {
  private root: HTMLElement;
  private callbacks: RoomModalCallbacks;
  private isOpen = false;
  private activeTab: "join" | "create" = "join";
  private currentRoomCode = "MAIN";
  private rooms: RoomSummary[] = [];
  private loading = false;
  private submitting = false;

  // Draft values kept on validation/API error
  private draftJoinCode = "";
  private draftJoinPasscode = "";
  private draftCreateName = "";
  private draftCreateCode = "";
  private draftCreatePasscode = "";
  private draftCreatePublic = true;

  private escListener: ((e: KeyboardEvent) => void) | null = null;
  private detachTrap: (() => void) | null = null;
  private prevFocus: HTMLElement | null = null;
  private needsInitialFocus = false;
  private focusPasscodeOnOpen = false;
  private roomListHost: HTMLElement | null = null;

  constructor(root: HTMLElement, callbacks: RoomModalCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
  }

  setCurrentRoomCode(code: string): void {
    this.currentRoomCode = code;
  }

  async open(options?: {
    tab?: "join" | "create";
    prefillCode?: string;
    errorMessage?: string;
  }): Promise<void> {
    this.prevFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.isOpen = true;
    this.needsInitialFocus = true;
    this.activeTab = options?.tab ?? "join";
    this.focusPasscodeOnOpen = Boolean(options?.prefillCode);
    if (options?.prefillCode) {
      this.draftJoinCode = options.prefillCode.toUpperCase();
    }
    this.root.classList.remove("hidden");
    this.callbacks.onOpenChange(true);

    this.escListener = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.close();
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
    this.refreshRoomListOnly();
    try {
      const res = await api.listRooms();
      this.rooms = res.rooms;
    } catch {
      // keep existing list
    } finally {
      this.loading = false;
      if (this.isOpen) {
        if (this.roomListHost && this.activeTab === "join") {
          this.refreshRoomListOnly();
        } else if (!this.root.contains(document.activeElement)) {
          this.render(keepError);
        }
      }
    }
  }

  private refreshRoomListOnly(): void {
    if (!this.roomListHost || this.activeTab !== "join") return;
    this.roomListHost.replaceChildren(this.buildRoomList());
  }

  private render(errorMessage = ""): void {
    this.root.replaceChildren();

    const backdrop = document.createElement("div");
    backdrop.className =
      "w-full h-full bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto";
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this.close();
    });

    const dialog = document.createElement("div");
    dialog.role = "dialog";
    dialog.ariaModal = "true";
    dialog.setAttribute("aria-labelledby", "room-modal-title");
    dialog.className =
      "ws-panel w-full max-w-xl max-h-[90dvh] rounded-2xl flex flex-col overflow-hidden text-slate-100 my-auto";

    // Header
    const header = document.createElement("div");
    header.className =
      "px-5 py-4 border-b border-slate-700/80 flex items-center justify-between gap-3";

    const titleWrap = document.createElement("div");
    titleWrap.className = "flex items-center gap-2.5";
    titleWrap.appendChild(makeIcon(Icons.DoorOpen, "w-5 h-5 text-indigo-400"));
    const title = document.createElement("h2");
    title.id = "room-modal-title";
    title.className = "font-display text-lg font-bold text-white m-0";
    title.textContent = "ห้องออฟฟิศ (สร้างห้อง / ใส่รหัสห้อง)";
    titleWrap.appendChild(title);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "ปิดหน้าต่างห้องออฟฟิศ";
    closeBtn.className =
      "ws-touch-target rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer transition";
    closeBtn.appendChild(makeIcon(Icons.X, "w-5 h-5"));
    closeBtn.addEventListener("click", () => this.close());
    header.append(titleWrap, closeBtn);

    // Tabs
    const tabBar = document.createElement("div");
    tabBar.className =
      "px-5 pt-4 grid grid-cols-2 gap-2";

    const joinTabBtn = this.makeTabButton(
      "เข้าห้องด้วยรหัส",
      Icons.KeyRound,
      this.activeTab === "join",
      "join",
      () => {
        this.activeTab = "join";
        this.render();
      }
    );
    const createTabBtn = this.makeTabButton(
      "สร้างห้องใหม่",
      Icons.Plus,
      this.activeTab === "create",
      "create",
      () => {
        this.activeTab = "create";
        this.render();
      }
    );
    tabBar.append(joinTabBtn, createTabBtn);

    // Body
    const body = document.createElement("div");
    body.className = "flex-1 overflow-y-auto ws-scroll p-5 space-y-4";

    if (errorMessage) {
      const errBox = document.createElement("div");
      errBox.role = "alert";
      errBox.setAttribute("aria-live", "assertive");
      errBox.className =
        "rounded-xl bg-red-950/90 border border-red-500/60 px-3.5 py-2.5 text-xs text-red-100 flex items-center gap-2";
      errBox.append(
        makeIcon(Icons.AlertCircle, "w-4 h-4 text-red-400 shrink-0"),
        document.createTextNode(errorMessage)
      );
      body.appendChild(errBox);
    }

    this.roomListHost = null;
    if (this.activeTab === "join") {
      const listHost = document.createElement("div");
      listHost.appendChild(this.buildRoomList());
      this.roomListHost = listHost;
      body.append(this.buildJoinForm(), listHost);
    } else {
      body.append(this.buildCreateForm());
    }

    dialog.append(header, tabBar, body);
    backdrop.appendChild(dialog);
    this.root.appendChild(backdrop);

    if (this.needsInitialFocus) {
      this.needsInitialFocus = false;
      const focusPass = this.focusPasscodeOnOpen;
      this.focusPasscodeOnOpen = false;
      window.setTimeout(() => {
        const targetInput = focusPass
          ? dialog.querySelector<HTMLInputElement>("#room-join-passcode")
          : dialog.querySelector<HTMLInputElement>("input");
        (targetInput ?? closeBtn).focus();
      }, 15);
    }
  }

  private buildJoinForm(): HTMLElement {
    const form = document.createElement("form");
    form.className =
      "rounded-xl bg-slate-900/75 border border-slate-700/80 p-4 space-y-3";

    const row = document.createElement("div");
    row.className = "grid grid-cols-1 sm:grid-cols-2 gap-3";

    // Room Code input
    const codeGroup = document.createElement("div");
    const codeLabel = document.createElement("label");
    codeLabel.htmlFor = "room-join-code";
    codeLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    codeLabel.textContent = "รหัสห้อง (Room Code)";

    const codeInput = document.createElement("input");
    codeInput.id = "room-join-code";
    codeInput.type = "text";
    codeInput.required = true;
    codeInput.maxLength = 16;
    codeInput.placeholder = "เช่น MAIN หรือ ABC123";
    codeInput.value = this.draftJoinCode;
    codeInput.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm uppercase tracking-wider font-mono text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    codeInput.addEventListener("input", () => {
      this.draftJoinCode = codeInput.value.toUpperCase();
      codeInput.value = this.draftJoinCode;
    });
    codeGroup.append(codeLabel, codeInput);

    // Room Passcode input
    const passGroup = document.createElement("div");
    const passLabel = document.createElement("label");
    passLabel.htmlFor = "room-join-passcode";
    passLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    passLabel.textContent = "รหัสผ่านห้อง (ถ้ามี)";

    const passInput = document.createElement("input");
    passInput.id = "room-join-passcode";
    passInput.type = "password";
    passInput.placeholder = "เว้นว่างถ้าเป็นห้องเปิด";
    passInput.value = this.draftJoinPasscode;
    passInput.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";
    passInput.addEventListener("input", () => {
      this.draftJoinPasscode = passInput.value;
    });
    passGroup.append(passLabel, passInput);

    row.append(codeGroup, passGroup);

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.disabled = this.submitting;
    submitBtn.className =
      "w-full ws-touch-target rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition";
    submitBtn.append(
      makeIcon(Icons.DoorOpen, "w-4 h-4"),
      document.createTextNode(this.submitting ? "กำลังเข้าห้อง..." : "เข้าห้องออฟฟิศ")
    );

    form.append(row, submitBtn);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (this.submitting) return;
      const code = this.draftJoinCode.trim().toUpperCase();
      if (!code) return;
      await this.submitJoin(code, this.draftJoinPasscode.trim() || undefined);
    });

    return form;
  }

  private buildRoomList(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "space-y-2";

    const title = document.createElement("h3");
    title.className =
      "text-xs font-bold uppercase tracking-wider text-slate-300 m-0";
    title.textContent = "ห้องที่เปิดอยู่";
    wrap.appendChild(title);

    if (this.loading && this.rooms.length === 0) {
      const p = document.createElement("div");
      p.className = "py-6 text-center text-xs text-slate-400";
      p.textContent = "กำลังโหลดรายการห้อง...";
      wrap.appendChild(p);
      return wrap;
    }

    const list = document.createElement("div");
    list.className = "space-y-2";

    for (const room of this.rooms) {
      const isCurrent = room.code === this.currentRoomCode;
      const card = document.createElement("div");
      card.className = [
        "rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3",
        isCurrent
          ? "bg-indigo-950/50 border-indigo-500/60"
          : "bg-slate-900/75 border-slate-800",
      ].join(" ");

      const left = document.createElement("div");
      left.className = "min-w-0 flex-1";

      const top = document.createElement("div");
      top.className = "flex items-center gap-2 flex-wrap";

      const nameEl = document.createElement("span");
      nameEl.className = "text-sm font-semibold text-white truncate";
      nameEl.textContent = room.name;

      const codeBadge = document.createElement("span");
      codeBadge.className =
        "px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-mono text-indigo-300";
      codeBadge.textContent = room.code;

      const lockTag = document.createElement("span");
      lockTag.className = room.has_passcode
        ? "inline-flex items-center gap-1 text-[11px] text-amber-300"
        : "inline-flex items-center gap-1 text-[11px] text-emerald-300";
      lockTag.append(
        makeIcon(room.has_passcode ? Icons.Lock : Icons.LockOpen, "w-3 h-3"),
        document.createTextNode(room.has_passcode ? "มีรหัสผ่าน" : "เปิดฟรี")
      );

      top.append(nameEl, codeBadge, lockTag);

      const meta = document.createElement("div");
      meta.className = "text-xs text-slate-300 mt-0.5 tabular-nums";
      meta.textContent = `ออนไลน์ ${room.online_count} คน${isCurrent ? " • ห้องที่คุณอยู่ตอนนี้" : ""}`;

      left.append(top, meta);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.disabled = isCurrent || this.submitting;
      btn.className = isCurrent
        ? "ws-touch-target px-3 rounded-xl bg-indigo-600/30 border border-indigo-400/50 text-indigo-200 text-xs font-semibold shrink-0"
        : "ws-touch-target px-3.5 rounded-xl bg-slate-800 hover:bg-indigo-600 border border-slate-600 hover:border-indigo-400 text-white text-xs font-semibold cursor-pointer transition shrink-0";
      btn.textContent = isCurrent
        ? "อยู่ห้องนี้"
        : room.has_passcode
          ? "ใส่รหัสผ่าน"
          : "เข้าห้อง";
      btn.addEventListener("click", () => {
        if (room.has_passcode) {
          this.draftJoinCode = room.code;
          this.draftJoinPasscode = "";
          this.render();
          window.setTimeout(() => {
            document.getElementById("room-join-passcode")?.focus();
          }, 20);
        } else {
          void this.submitJoin(room.code);
        }
      });

      card.append(left, btn);
      list.appendChild(card);
    }

    wrap.appendChild(list);
    return wrap;
  }

  private buildCreateForm(): HTMLElement {
    const form = document.createElement("form");
    form.className =
      "rounded-xl bg-slate-900/75 border border-slate-700/80 p-4 space-y-3.5";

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

    const row = document.createElement("div");
    row.className = "grid grid-cols-1 sm:grid-cols-2 gap-3";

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

    row.append(codeGroup, passGroup);

    // Public toggle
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
      document.createTextNode("แสดงห้องนี้ในรายการห้องสาธารณะ (ถ้าไม่ติ๊ก ต้องรู้รหัสห้องเท่านั้นจึงจะเข้าได้)")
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

    form.append(nameGroup, row, pubLabel, submitBtn);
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
      const msg =
        err instanceof ApiError ? err.message : "เข้าห้องไม่สำเร็จ";
      this.render(msg);
    }
  }

  private makeTabButton(
    label: string,
    icon: typeof Icons.KeyRound,
    active: boolean,
    tabId: "join" | "create",
    onClick: () => void
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.roomTab = tabId;
    btn.setAttribute("aria-pressed", String(active));
    btn.className = [
      "ws-touch-target rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer border",
      active
        ? "bg-indigo-600 border-indigo-400/60 text-white shadow"
        : "bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800",
    ].join(" ");
    btn.append(makeIcon(icon, "w-4 h-4"), document.createTextNode(label));
    btn.addEventListener("click", onClick);
    return btn;
  }
}
