import { api } from "../services/api";
import type {
  AttendanceEvent,
  AttendanceEventType,
  DailySummary,
} from "../types/protocol";
import { attachFocusTrap } from "./focusTrap";
import { Icons, makeIcon } from "./icons";
import { getWorkTypeMeta } from "./workTypeMeta";

function todayBangkokIso(): string {
  const now = new Date();
  const bkk = new Date(now.getTime() + 7 * 3600 * 1000);
  return bkk.toISOString().slice(0, 10);
}

function offsetDaysIso(baseIso: string, deltaDays: number): string {
  const dt = new Date(`${baseIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function formatTimeBkk(iso: string | null): string {
  if (!iso) return "-";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "-";
  const bkk = new Date(ms + 7 * 3600 * 1000);
  return bkk.toISOString().slice(11, 16);
}

function formatMinutes(mins: number): string {
  if (!mins || mins <= 0) return "0 ชม. 00 น.";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} ชม. ${String(m).padStart(2, "0")} น.`;
}

const EVENT_LABELS: Record<AttendanceEventType, string> = {
  clock_in: "เข้างานเช้า",
  lunch_start: "เริ่มพักเที่ยง",
  lunch_end: "เข้างานรอบบ่าย",
  clock_out: "ออกงาน",
};

export class HistoryModal {
  private root: HTMLElement;
  private onOpenChange: (open: boolean) => void;
  private onNotify: (msg: string, tone?: "info" | "success" | "warning" | "error") => void;

  private isOpen = false;
  private scope: "me" | "team" = "me";
  private activeTab: "summary" | "events" = "summary";
  private fromDate = offsetDaysIso(todayBangkokIso(), -6);
  private toDate = todayBangkokIso();
  private loading = false;
  private summaries: DailySummary[] = [];
  private events: AttendanceEvent[] = [];
  private escListener: ((e: KeyboardEvent) => void) | null = null;
  private detachTrap: (() => void) | null = null;
  private prevFocus: HTMLElement | null = null;
  private needsInitialFocus = false;

  constructor(
    root: HTMLElement,
    onOpenChange: (open: boolean) => void,
    onNotify: (msg: string, tone?: "info" | "success" | "warning" | "error") => void
  ) {
    this.root = root;
    this.onOpenChange = onOpenChange;
    this.onNotify = onNotify;
  }

  async open(): Promise<void> {
    this.prevFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.isOpen = true;
    this.needsInitialFocus = true;
    this.toDate = todayBangkokIso();
    this.fromDate = offsetDaysIso(this.toDate, -6);
    this.root.classList.remove("hidden");
    this.onOpenChange(true);

    this.escListener = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        this.close();
      }
    };
    window.addEventListener("keydown", this.escListener);
    this.detachTrap?.();
    this.detachTrap = attachFocusTrap(this.root);

    this.render();
    await this.loadData();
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
    this.onOpenChange(false);
    this.prevFocus?.focus();
  }

  private async loadData(): Promise<void> {
    this.loading = true;
    this.render();
    try {
      const res = await api.getAttendanceHistory({
        from: this.fromDate,
        to: this.toDate,
        scope: this.scope,
      });
      this.summaries = res.summaries;
      this.events = res.events;
    } catch (err) {
      this.onNotify(
        err instanceof Error ? err.message : "โหลดประวัติไม่สำเร็จ",
        "error"
      );
    } finally {
      this.loading = false;
      if (this.isOpen) this.render();
    }
  }

  private render(): void {
    this.root.replaceChildren();

    const backdrop = document.createElement("div");
    backdrop.className =
      "w-full h-full bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4";
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this.close();
    });

    const dialog = document.createElement("div");
    dialog.role = "dialog";
    dialog.ariaModal = "true";
    dialog.setAttribute("aria-labelledby", "history-modal-title");
    dialog.className =
      "ws-panel w-full max-w-5xl max-h-[88dvh] rounded-2xl flex flex-col overflow-hidden text-slate-100";

    // Header
    const header = document.createElement("div");
    header.className =
      "px-5 py-4 border-b border-slate-700/80 flex items-center justify-between gap-3";

    const titleWrap = document.createElement("div");
    titleWrap.className = "flex items-center gap-2.5";
    titleWrap.appendChild(makeIcon(Icons.History, "w-5 h-5 text-indigo-400"));
    const title = document.createElement("h2");
    title.id = "history-modal-title";
    title.className = "font-display text-lg font-bold text-white";
    title.textContent = "ประวัติการลงเวลาทำงาน (WFH Attendance)";
    titleWrap.appendChild(title);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "ปิดหน้าต่างประวัติ";
    closeBtn.className =
      "ws-touch-target rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer";
    closeBtn.appendChild(makeIcon(Icons.X, "w-5 h-5"));
    closeBtn.addEventListener("click", () => this.close());
    header.append(titleWrap, closeBtn);

    // Filter Toolbar
    const toolbar = document.createElement("div");
    toolbar.className =
      "px-5 py-3 bg-slate-900/70 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3";

    // Scope toggle + Tab toggle
    const leftControls = document.createElement("div");
    leftControls.className = "flex flex-wrap items-center gap-2";

    const scopeWrap = document.createElement("div");
    scopeWrap.className =
      "inline-flex rounded-xl bg-slate-950 border border-slate-700 p-1";
    const meBtn = this.makeToggleBtn("เฉพาะฉัน", this.scope === "me", () => {
      if (this.scope !== "me") {
        this.scope = "me";
        void this.loadData();
      }
    });
    const teamBtn = this.makeToggleBtn("ทั้งทีม", this.scope === "team", () => {
      if (this.scope !== "team") {
        this.scope = "team";
        void this.loadData();
      }
    });
    scopeWrap.append(meBtn, teamBtn);

    const tabWrap = document.createElement("div");
    tabWrap.className =
      "inline-flex rounded-xl bg-slate-950 border border-slate-700 p-1";
    const summaryTabBtn = this.makeToggleBtn(
      "สรุปรายวัน",
      this.activeTab === "summary",
      () => {
        this.activeTab = "summary";
        this.render();
      }
    );
    const eventsTabBtn = this.makeToggleBtn(
      "Event Log",
      this.activeTab === "events",
      () => {
        this.activeTab = "events";
        this.render();
      }
    );
    tabWrap.append(summaryTabBtn, eventsTabBtn);

    leftControls.append(scopeWrap, tabWrap);

    // Date filter + Export CSV
    const rightControls = document.createElement("div");
    rightControls.className = "flex flex-wrap items-center gap-2";

    const fromInput = document.createElement("input");
    fromInput.type = "date";
    fromInput.ariaLabel = "ตั้งแต่วันที่";
    fromInput.value = this.fromDate;
    fromInput.className =
      "h-11 rounded-xl bg-slate-950 border border-slate-700 px-2.5 text-xs text-slate-100 tabular-nums";
    fromInput.addEventListener("change", () => {
      this.fromDate = fromInput.value;
    });

    const toInput = document.createElement("input");
    toInput.type = "date";
    toInput.ariaLabel = "ถึงวันที่";
    toInput.value = this.toDate;
    toInput.className =
      "h-11 rounded-xl bg-slate-950 border border-slate-700 px-2.5 text-xs text-slate-100 tabular-nums";
    toInput.addEventListener("change", () => {
      this.toDate = toInput.value;
    });

    const filterBtn = document.createElement("button");
    filterBtn.type = "button";
    filterBtn.className =
      "ws-touch-target px-3 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] border border-slate-600 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition";
    filterBtn.append(
      makeIcon(Icons.Filter, "w-3.5 h-3.5"),
      document.createTextNode("กรอง")
    );
    filterBtn.addEventListener("click", () => void this.loadData());

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className =
      "ws-touch-target px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition";
    exportBtn.append(
      makeIcon(Icons.Download, "w-3.5 h-3.5"),
      document.createTextNode("Export CSV")
    );
    exportBtn.addEventListener("click", async () => {
      try {
        await api.downloadAttendanceCsv({
          from: this.fromDate,
          to: this.toDate,
          scope: this.scope,
        });
        this.onNotify("ดาวน์โหลดไฟล์ CSV เรียบร้อยแล้ว", "success");
      } catch (err) {
        this.onNotify(
          err instanceof Error ? err.message : "ส่งออก CSV ไม่สำเร็จ",
          "error"
        );
      }
    });

    rightControls.append(fromInput, document.createTextNode("–"), toInput, filterBtn, exportBtn);
    toolbar.append(leftControls, rightControls);

    // Body
    const body = document.createElement("div");
    body.className = "flex-1 overflow-auto ws-scroll p-5";

    if (this.loading) {
      const loadingEl = document.createElement("div");
      loadingEl.className = "py-12 text-center text-sm text-slate-300";
      loadingEl.textContent = "กำลังโหลดข้อมูลลงเวลา...";
      body.appendChild(loadingEl);
    } else if (this.activeTab === "summary") {
      body.appendChild(this.renderSummaryTable());
    } else {
      body.appendChild(this.renderEventsTable());
    }

    dialog.append(header, toolbar, body);
    backdrop.appendChild(dialog);
    this.root.appendChild(backdrop);

    if (this.needsInitialFocus) {
      this.needsInitialFocus = false;
      window.setTimeout(() => closeBtn.focus(), 10);
    }
  }

  private renderSummaryTable(): HTMLElement {
    if (this.summaries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "py-12 text-center text-sm text-slate-400";
      empty.textContent = "ยังไม่มีข้อมูลลงเวลาในช่วงวันที่เลือก";
      return empty;
    }

    const wrap = document.createElement("div");
    wrap.className = "overflow-x-auto rounded-xl border border-slate-800";

    const table = document.createElement("table");
    table.className = "w-full text-left border-collapse text-xs";

    const thead = document.createElement("thead");
    thead.className = "bg-slate-900/90 text-slate-300 border-b border-slate-800";
    const headRow = document.createElement("tr");
    const cols = [
      "วันที่",
      "พนักงาน",
      "ประเภทงาน",
      "เข้าเช้า",
      "พักเที่ยง",
      "เข้าบ่าย",
      "ออกงาน",
      "รวมชั่วโมง",
    ];
    for (const c of cols) {
      const th = document.createElement("th");
      th.className = "px-3.5 py-3 font-semibold whitespace-nowrap";
      th.textContent = c;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    tbody.className = "divide-y divide-slate-800/80";

    for (const row of this.summaries) {
      const tr = document.createElement("tr");
      tr.className = "hover:bg-slate-800/40";

      const cells = [
        row.work_date,
        `${row.display_name} (${row.department})`,
        getWorkTypeMeta(row.work_type).shortLabel,
        formatTimeBkk(row.clock_in_at),
        formatTimeBkk(row.lunch_start_at),
        formatTimeBkk(row.lunch_end_at),
        formatTimeBkk(row.clock_out_at),
        formatMinutes(row.total_work_minutes),
      ];

      cells.forEach((val, idx) => {
        const td = document.createElement("td");
        td.className =
          idx === 7
            ? "px-3.5 py-2.5 font-semibold text-emerald-300 whitespace-nowrap tabular-nums"
            : "px-3.5 py-2.5 text-slate-200 whitespace-nowrap tabular-nums";
        td.textContent = val;
        tr.appendChild(td);
      });

      tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    wrap.appendChild(table);
    return wrap;
  }

  private renderEventsTable(): HTMLElement {
    if (this.events.length === 0) {
      const empty = document.createElement("div");
      empty.className = "py-12 text-center text-sm text-slate-400";
      empty.textContent = "ไม่มี Event Log ในช่วงวันที่เลือก";
      return empty;
    }

    const wrap = document.createElement("div");
    wrap.className = "overflow-x-auto rounded-xl border border-slate-800";

    const table = document.createElement("table");
    table.className = "w-full text-left border-collapse text-xs";

    const thead = document.createElement("thead");
    thead.className = "bg-slate-900/90 text-slate-300 border-b border-slate-800";
    const headRow = document.createElement("tr");
    for (const c of ["วันที่", "เวลา", "พนักงาน", "กิจกรรม", "ประเภทงาน", "หมายเหตุ"]) {
      const th = document.createElement("th");
      th.className = "px-3.5 py-3 font-semibold whitespace-nowrap";
      th.textContent = c;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    tbody.className = "divide-y divide-slate-800/80";

    for (const ev of this.events) {
      const tr = document.createElement("tr");
      tr.className = "hover:bg-slate-800/40";
      const vals = [
        ev.work_date,
        formatTimeBkk(ev.occurred_at),
        ev.display_name || ev.user_id,
        EVENT_LABELS[ev.event_type] ?? ev.event_type,
        getWorkTypeMeta(ev.work_type).shortLabel,
        ev.note || "-",
      ];
      for (const v of vals) {
        const td = document.createElement("td");
        td.className = "px-3.5 py-2.5 text-slate-200 whitespace-nowrap tabular-nums";
        td.textContent = v;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    wrap.appendChild(table);
    return wrap;
  }

  private makeToggleBtn(
    label: string,
    active: boolean,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(active));
    btn.className = [
      "px-3.5 min-h-11 rounded-lg text-xs font-semibold transition cursor-pointer",
      active
        ? "bg-indigo-600 text-white"
        : "text-slate-300 hover:text-white hover:bg-slate-800",
    ].join(" ");
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    return btn;
  }
}
