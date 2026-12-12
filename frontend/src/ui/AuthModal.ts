import { api, ApiError, setStoredToken } from "../services/api";
import type { AvatarAccessory, User } from "../types/protocol";
import { attachFocusTrap } from "./focusTrap";
import { Icons, makeIcon } from "./icons";

const AVATAR_COLORS = [
  { id: "#6366F1", label: "Indigo" },
  { id: "#059669", label: "Emerald" },
  { id: "#0EA5E9", label: "Sky" },
  { id: "#F59E0B", label: "Amber" },
  { id: "#EC4899", label: "Rose" },
  { id: "#8B5CF6", label: "Violet" },
];

const ACCESSORIES: { id: AvatarAccessory; label: string }[] = [
  { id: "none", label: "ไม่มี" },
  { id: "glasses", label: "แว่นตา" },
  { id: "headphones", label: "หูฟัง" },
  { id: "cap", label: "หมวกแก๊ป" },
  { id: "coffee", label: "แก้วกาแฟ" },
];

const DEPARTMENTS = [
  "Engineering",
  "Design",
  "Product",
  "Marketing",
  "Operations",
  "General",
];

export class AuthModal {
  private root: HTMLElement;
  private onSuccess: (user: User) => void;
  private mode: "login" | "register" = "login";
  private selectedColor = AVATAR_COLORS[0].id;
  private selectedAccessory: AvatarAccessory = "headphones";
  private showPassword = false;
  private isSubmitting = false;
  private draftUsername = "";
  private draftDisplayName = "";
  private draftDepartment = DEPARTMENTS[0];
  private detachTrap: (() => void) | null = null;

  constructor(root: HTMLElement, onSuccess: (user: User) => void) {
    this.root = root;
    this.onSuccess = onSuccess;
  }

  open(defaultMode: "login" | "register" = "login"): void {
    this.mode = defaultMode;
    this.root.classList.remove("hidden");
    this.detachTrap?.();
    this.detachTrap = attachFocusTrap(this.root);
    this.render();
  }

  close(): void {
    this.detachTrap?.();
    this.detachTrap = null;
    this.root.classList.add("hidden");
    this.root.replaceChildren();
  }

  private render(errorMessage = ""): void {
    this.root.replaceChildren();

    const backdrop = document.createElement("div");
    backdrop.className =
      "w-full h-full bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto";

    const card = document.createElement("div");
    card.role = "dialog";
    card.ariaModal = "true";
    card.setAttribute("aria-labelledby", "auth-modal-title");
    card.className =
      "ws-panel w-full max-w-md rounded-2xl p-6 text-slate-50 shadow-2xl my-auto";

    // Header
    const header = document.createElement("div");
    header.className = "flex items-center gap-3 mb-5";

    const badge = document.createElement("div");
    badge.className =
      "w-11 h-11 rounded-xl bg-indigo-600/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300";
    badge.appendChild(makeIcon(Icons.Building2, "w-5 h-5"));

    const titleWrap = document.createElement("div");
    const title = document.createElement("h1");
    title.id = "auth-modal-title";
    title.className = "font-display text-xl font-bold tracking-tight text-white";
    title.textContent = "WorkSpace Town";

    const subtitle = document.createElement("p");
    subtitle.className = "text-xs text-slate-300";
    subtitle.textContent = "ออฟฟิศเสมือนจริง • ลงเวลาทำงาน & สื่อสารทีม";

    titleWrap.append(title, subtitle);
    header.append(badge, titleWrap);

    // Mode Tabs
    const tabs = document.createElement("div");
    tabs.className =
      "grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900/90 border border-slate-700 mb-4";

    const loginTab = document.createElement("button");
    loginTab.type = "button";
    loginTab.className = this.tabClass(this.mode === "login");
    loginTab.append(makeIcon(Icons.LogIn, "w-4 h-4"), document.createTextNode("เข้าสู่ระบบ"));
    loginTab.addEventListener("click", () => {
      this.mode = "login";
      this.render();
    });

    const registerTab = document.createElement("button");
    registerTab.type = "button";
    registerTab.className = this.tabClass(this.mode === "register");
    registerTab.append(
      makeIcon(Icons.UserPlus, "w-4 h-4"),
      document.createTextNode("สมัครสมาชิก")
    );
    registerTab.addEventListener("click", () => {
      this.mode = "register";
      this.render();
    });

    tabs.append(loginTab, registerTab);

    // Error banner (role="alert" + aria-live for screen readers)
    const errorBox = document.createElement("div");
    errorBox.role = "alert";
    errorBox.setAttribute("aria-live", "assertive");
    errorBox.className = errorMessage
      ? "mb-4 rounded-xl bg-red-950/90 border border-red-500/60 px-3 py-2.5 text-xs text-red-100 flex items-center gap-2"
      : "hidden";
    if (errorMessage) {
      errorBox.append(
        makeIcon(Icons.AlertCircle, "w-4 h-4 text-red-400 shrink-0"),
        document.createTextNode(errorMessage)
      );
    }

    // Form
    const form = document.createElement("form");
    form.className = "space-y-3.5";

    const usernameInput = this.createField(
      form,
      "auth-username",
      "ชื่อผู้ใช้ (Username)",
      "text",
      "เช่น somchai.dev",
      true
    );
    usernameInput.autocomplete = "username";
    usernameInput.value = this.draftUsername;
    usernameInput.addEventListener("input", () => {
      this.draftUsername = usernameInput.value;
    });

    let displayInput: HTMLInputElement | null = null;
    let deptSelect: HTMLSelectElement | null = null;

    if (this.mode === "register") {
      displayInput = this.createField(
        form,
        "auth-display-name",
        "ชื่อที่แสดงในออฟฟิศ",
        "text",
        "เช่น สมชาย ใจดี",
        true
      );
      displayInput.autocomplete = "name";
      displayInput.value = this.draftDisplayName;
      displayInput.addEventListener("input", () => {
        this.draftDisplayName = displayInput!.value;
      });

      // Department select
      const deptGroup = document.createElement("div");
      const deptLabel = document.createElement("label");
      deptLabel.htmlFor = "auth-department";
      deptLabel.className = "block text-xs font-medium text-slate-200 mb-1";
      deptLabel.textContent = "แผนก / ทีม";

      deptSelect = document.createElement("select");
      deptSelect.id = "auth-department";
      deptSelect.className =
        "w-full h-11 rounded-xl bg-slate-900 border border-slate-700 px-3 text-base sm:text-sm text-slate-100 focus:border-indigo-400";
      for (const dept of DEPARTMENTS) {
        const opt = document.createElement("option");
        opt.value = dept;
        opt.textContent = dept;
        if (dept === this.draftDepartment) opt.selected = true;
        deptSelect.appendChild(opt);
      }
      deptSelect.addEventListener("change", () => {
        this.draftDepartment = deptSelect!.value;
      });
      deptGroup.append(deptLabel, deptSelect);
      form.appendChild(deptGroup);
    }

    // Password field with show/hide toggle
    const pwGroup = document.createElement("div");
    const pwLabel = document.createElement("label");
    pwLabel.htmlFor = "auth-password";
    pwLabel.className = "block text-xs font-medium text-slate-200 mb-1";
    pwLabel.textContent = "รหัสผ่าน";

    const pwWrap = document.createElement("div");
    pwWrap.className = "relative flex items-center";

    const pwInput = document.createElement("input");
    pwInput.id = "auth-password";
    pwInput.type = this.showPassword ? "text" : "password";
    pwInput.required = true;
    pwInput.minLength = 4;
    pwInput.placeholder = "อย่างน้อย 4 ตัวอักษร";
    pwInput.autocomplete =
      this.mode === "login" ? "current-password" : "new-password";
    pwInput.className =
      "w-full h-11 rounded-xl bg-slate-900 border border-slate-700 pl-3 pr-12 text-base sm:text-sm text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";

    const pwToggle = document.createElement("button");
    pwToggle.type = "button";
    pwToggle.ariaLabel = this.showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน";
    pwToggle.className =
      "absolute right-0 ws-touch-target rounded-xl text-slate-300 hover:text-white hover:bg-slate-800/80 flex items-center justify-center transition cursor-pointer";
    pwToggle.appendChild(
      makeIcon(this.showPassword ? Icons.EyeOff : Icons.Eye, "w-4 h-4")
    );
    pwToggle.addEventListener("click", () => {
      this.showPassword = !this.showPassword;
      pwInput.type = this.showPassword ? "text" : "password";
      pwToggle.replaceChildren(
        makeIcon(this.showPassword ? Icons.EyeOff : Icons.Eye, "w-4 h-4")
      );
      pwToggle.ariaLabel = this.showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน";
    });

    pwWrap.append(pwInput, pwToggle);
    pwGroup.append(pwLabel, pwWrap);
    form.appendChild(pwGroup);

    // Avatar customization on register
    if (this.mode === "register") {
      const avatarSection = document.createElement("div");
      avatarSection.className =
        "rounded-xl bg-slate-900/70 border border-slate-700/80 p-3 space-y-2.5";

      const colorTitle = document.createElement("div");
      colorTitle.className = "text-xs font-medium text-slate-200";
      colorTitle.textContent = "สีตัวละคร";

      const swatchRow = document.createElement("div");
      swatchRow.className = "flex flex-wrap items-center gap-1";

      for (const c of AVATAR_COLORS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.ariaLabel = `เลือกสี ${c.label}`;
        btn.setAttribute("aria-pressed", String(this.selectedColor === c.id));
        btn.className =
          "ws-touch-target rounded-full flex items-center justify-center transition cursor-pointer";
        const dot = document.createElement("span");
        dot.style.backgroundColor = c.id;
        dot.className = [
          "w-8 h-8 rounded-full border-2 transition pointer-events-none",
          this.selectedColor === c.id
            ? "border-white scale-110 ring-2 ring-indigo-400"
            : "border-slate-700 opacity-85",
        ].join(" ");
        btn.appendChild(dot);
        btn.addEventListener("click", () => {
          this.selectedColor = c.id;
          for (const child of Array.from(swatchRow.children)) {
            const el = child as HTMLButtonElement;
            const dotEl = el.firstElementChild as HTMLElement | null;
            const active = el === btn;
            el.setAttribute("aria-pressed", String(active));
            if (dotEl) {
              dotEl.className = [
                "w-8 h-8 rounded-full border-2 transition pointer-events-none",
                active
                  ? "border-white scale-110 ring-2 ring-indigo-400"
                  : "border-slate-700 opacity-85",
              ].join(" ");
            }
          }
        });
        swatchRow.appendChild(btn);
      }

      const accLabel = document.createElement("label");
      accLabel.htmlFor = "auth-accessory";
      accLabel.className = "block text-xs font-medium text-slate-200 pt-1";
      accLabel.textContent = "ไอเทมประจำตัว";

      const accSelect = document.createElement("select");
      accSelect.id = "auth-accessory";
      accSelect.className =
        "w-full h-11 rounded-xl bg-slate-950 border border-slate-700 px-3 text-base sm:text-sm text-slate-100";
      for (const acc of ACCESSORIES) {
        const opt = document.createElement("option");
        opt.value = acc.id;
        opt.textContent = acc.label;
        if (acc.id === this.selectedAccessory) opt.selected = true;
        accSelect.appendChild(opt);
      }
      accSelect.addEventListener("change", () => {
        this.selectedAccessory = accSelect.value as AvatarAccessory;
      });

      avatarSection.append(colorTitle, swatchRow, accLabel, accSelect);
      form.appendChild(avatarSection);
    }

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.disabled = this.isSubmitting;
    submitBtn.className =
      "w-full ws-touch-target rounded-xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer mt-2";
    submitBtn.append(
      makeIcon(
        this.mode === "login" ? Icons.LogIn : Icons.UserPlus,
        "w-4 h-4"
      ),
      document.createTextNode(
        this.isSubmitting
          ? "กำลังดำเนินการ..."
          : this.mode === "login"
            ? "เข้าสู่ออฟฟิศ"
            : "สร้างบัญชีและเข้าสู่ออฟฟิศ"
      )
    );
    form.appendChild(submitBtn);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (this.isSubmitting) return;
      const username = usernameInput.value.trim();
      const password = pwInput.value;
      if (!username || !password) return;

      this.isSubmitting = true;
      submitBtn.disabled = true;

      try {
        const res =
          this.mode === "login"
            ? await api.login({ username, password })
            : await api.register({
                username,
                display_name: displayInput?.value.trim() || username,
                password,
                department: deptSelect?.value || "General",
                avatar_color: this.selectedColor,
                avatar_accessory: this.selectedAccessory,
              });

        setStoredToken(res.token);
        this.isSubmitting = false;
        this.close();
        this.onSuccess(res.user);
      } catch (err) {
        this.isSubmitting = false;
        const msg =
          err instanceof ApiError
            ? err.message
            : "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้";
        this.render(msg);
      }
    });

    card.append(header, tabs, errorBox, form);
    backdrop.appendChild(card);
    this.root.appendChild(backdrop);

    window.setTimeout(() => usernameInput.focus(), 20);
  }

  private tabClass(active: boolean): string {
    return [
      "h-11 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer",
      active
        ? "bg-indigo-600 text-white shadow"
        : "text-slate-300 hover:text-white hover:bg-slate-800/70",
    ].join(" ");
  }

  private createField(
    parent: HTMLElement,
    id: string,
    labelText: string,
    type: string,
    placeholder: string,
    required: boolean
  ): HTMLInputElement {
    const group = document.createElement("div");
    const label = document.createElement("label");
    label.htmlFor = id;
    label.className = "block text-xs font-medium text-slate-200 mb-1";
    label.textContent = labelText;

    const input = document.createElement("input");
    input.id = id;
    input.type = type;
    input.required = required;
    input.placeholder = placeholder;
    input.className =
      "w-full h-11 rounded-xl bg-slate-900 border border-slate-700 px-3 text-base sm:text-sm text-slate-100 placeholder:text-slate-400 focus:border-indigo-400";

    group.append(label, input);
    parent.appendChild(group);
    return input;
  }
}
