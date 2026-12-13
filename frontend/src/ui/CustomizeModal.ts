import { api, ApiError } from "../services/api";
import type { AvatarAccessory, User, WorkType } from "../types/protocol";
import {
  buildColorAndAccessoryPicker,
  mountLiveAvatarPreview,
  type PreviewController,
} from "./avatarSelectorUi";
import { attachFocusTrap } from "./focusTrap";
import { Icons, makeIcon } from "./icons";
import {
  AVATAR_COLORS,
  DEPARTMENTS,
  WORK_TYPE_OPTIONS,
} from "./workTypeMeta";

export interface CustomizeModalCallbacks {
  onSaved(user: User): void;
  onOpenChange(open: boolean): void;
  onNotify(msg: string, tone?: "info" | "success" | "warning" | "error"): void;
}

export class CustomizeModal {
  private root: HTMLElement;
  private callbacks: CustomizeModalCallbacks;
  private isOpen = false;
  private submitting = false;

  private draftDisplayName = "";
  private draftDepartment = DEPARTMENTS[0];
  private draftWorkType: WorkType = "general";
  private draftColor = AVATAR_COLORS[0].id;
  private draftAccessory: AvatarAccessory = "headphones";

  private escListener: ((e: KeyboardEvent) => void) | null = null;
  private detachTrap: (() => void) | null = null;
  private prevFocus: HTMLElement | null = null;
  private preview: PreviewController | null = null;

  constructor(root: HTMLElement, callbacks: CustomizeModalCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
  }

  open(user: User): void {
    this.prevFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.isOpen = true;
    this.draftDisplayName = user.display_name;
    this.draftDepartment = user.department || "General";
    this.draftWorkType = (user.work_type || "general") as WorkType;
    this.draftColor = user.avatar_color || AVATAR_COLORS[0].id;
    this.draftAccessory = (user.avatar_accessory || "none") as AvatarAccessory;

    this.root.classList.remove("hidden");
    this.callbacks.onOpenChange(true);

    if (this.escListener) {
      window.removeEventListener("keydown", this.escListener);
    }
    this.escListener = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.close();
    };
    window.addEventListener("keydown", this.escListener);
    this.detachTrap?.();
    this.detachTrap = attachFocusTrap(this.root);

    this.render();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.destroyPreview();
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

  private destroyPreview(): void {
    this.preview?.destroy();
    this.preview = null;
  }

  private render(errorMessage = ""): void {
    this.destroyPreview();
    this.root.replaceChildren();

    const backdrop = document.createElement("div");
    backdrop.className =
      "w-full h-full bg-slate-950/80 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto ws-scroll";
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this.close();
    });

    const dialog = document.createElement("div");
    dialog.role = "dialog";
    dialog.ariaModal = "true";
    dialog.setAttribute("aria-labelledby", "customize-modal-title");
    dialog.className =
      "ws-panel w-full max-w-xl max-h-[92dvh] rounded-2xl flex flex-col overflow-hidden text-slate-100 my-auto";

    // Header
    const header = document.createElement("div");
    header.className =
      "px-5 py-4 border-b border-slate-700/80 flex items-center justify-between gap-3";

    const titleWrap = document.createElement("div");
    titleWrap.className = "flex items-center gap-2.5";
    titleWrap.appendChild(makeIcon(Icons.Palette, "w-5 h-5 text-indigo-400"));
    const title = document.createElement("h2");
    title.id = "customize-modal-title";
    title.className = "font-display text-lg font-bold text-white m-0";
    title.textContent = "แต่งตัว 3D & ตั้งค่าประเภทงาน";
    titleWrap.appendChild(title);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "ปิดหน้าต่างแต่งตัว";
    closeBtn.className =
      "ws-touch-target rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer transition";
    closeBtn.appendChild(makeIcon(Icons.X, "w-5 h-5"));
    closeBtn.addEventListener("click", () => this.close());
    header.append(titleWrap, closeBtn);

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

    const previewBox = document.createElement("div");
    previewBox.dataset.avatarPreview3d = "true";
    previewBox.className =
      "relative w-full h-52 rounded-xl bg-slate-950/90 border border-slate-700/80 overflow-hidden";
    this.preview = mountLiveAvatarPreview(previewBox, {
      color: this.draftColor,
      accessory: this.draftAccessory,
      displayName: this.draftDisplayName,
    });

    const form = document.createElement("form");
    form.className = "space-y-3.5";

    const nameGroup = document.createElement("div");
    const nameLabel = document.createElement("label");
    nameLabel.htmlFor = "cust-display-name";
    nameLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    nameLabel.textContent = "ชื่อที่แสดง";
    const nameInput = document.createElement("input");
    nameInput.id = "cust-display-name";
    nameInput.type = "text";
    nameInput.required = true;
    nameInput.maxLength = 60;
    nameInput.value = this.draftDisplayName;
    nameInput.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100 focus:border-indigo-400";
    nameInput.addEventListener("input", () => {
      this.draftDisplayName = nameInput.value;
      this.preview?.update({ displayName: this.draftDisplayName });
    });
    nameGroup.append(nameLabel, nameInput);

    const metaRow = document.createElement("div");
    metaRow.className = "grid grid-cols-1 sm:grid-cols-2 gap-3";

    const deptGroup = document.createElement("div");
    const deptLabel = document.createElement("label");
    deptLabel.htmlFor = "cust-dept";
    deptLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    deptLabel.textContent = "แผนก / ทีม";
    const deptSelect = document.createElement("select");
    deptSelect.id = "cust-dept";
    deptSelect.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100";
    for (const d of DEPARTMENTS) {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      if (d === this.draftDepartment) opt.selected = true;
      deptSelect.appendChild(opt);
    }
    deptSelect.addEventListener("change", () => {
      this.draftDepartment = deptSelect.value;
    });
    deptGroup.append(deptLabel, deptSelect);

    const wtGroup = document.createElement("div");
    const wtLabel = document.createElement("label");
    wtLabel.htmlFor = "cust-work-type";
    wtLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    wtLabel.textContent = "ประเภทงาน";
    const wtSelect = document.createElement("select");
    wtSelect.id = "cust-work-type";
    wtSelect.className =
      "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100";
    for (const wt of WORK_TYPE_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = wt.id;
      opt.textContent = wt.label;
      if (wt.id === this.draftWorkType) opt.selected = true;
      wtSelect.appendChild(opt);
    }
    wtSelect.addEventListener("change", () => {
      this.draftWorkType = wtSelect.value as WorkType;
    });
    wtGroup.append(wtLabel, wtSelect);

    metaRow.append(deptGroup, wtGroup);

    const picker = buildColorAndAccessoryPicker({
      selectedColor: this.draftColor,
      selectedAccessory: this.draftAccessory,
      onColorChange: (color) => {
        this.draftColor = color;
        this.preview?.update({ color });
      },
      onAccessoryChange: (acc) => {
        this.draftAccessory = acc;
        this.preview?.update({ accessory: acc });
      },
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.disabled = this.submitting;
    saveBtn.className =
      "w-full ws-touch-target rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition";
    saveBtn.append(
      makeIcon(Icons.CheckCircle2, "w-4 h-4"),
      document.createTextNode(
        this.submitting ? "กำลังบันทึก..." : "บันทึกการแต่งตัว"
      )
    );

    form.append(nameGroup, metaRow, picker, saveBtn);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (this.submitting) return;
      this.submitting = true;
      saveBtn.disabled = true;
      try {
        const { user } = await api.updateAvatar({
          display_name: this.draftDisplayName.trim() || undefined,
          department: this.draftDepartment,
          work_type: this.draftWorkType,
          avatar_color: this.draftColor,
          avatar_accessory: this.draftAccessory,
        });
        this.submitting = false;
        this.close();
        this.callbacks.onSaved(user);
        this.callbacks.onNotify("อัปเดตตัวละครเรียบร้อยแล้ว!", "success");
      } catch (err) {
        this.submitting = false;
        const msg =
          err instanceof ApiError ? err.message : "บันทึกข้อมูลไม่สำเร็จ";
        this.render(msg);
      }
    });

    body.append(previewBox, form);
    dialog.append(header, body);
    backdrop.appendChild(dialog);
    this.root.appendChild(backdrop);

    window.setTimeout(() => closeBtn.focus(), 15);
  }
}
