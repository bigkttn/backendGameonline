import type {
  RtcStateSnapshot,
  ScreenShareTrackInfo,
} from "../services/rtcManager";
import type { EmoteId } from "../types/protocol";
import { Icons, makeIcon } from "./icons";

export type ViewMode = "3d" | "2d";

export interface MediaDockActions {
  onToggleMic(): Promise<void>;
  onToggleScreenShare(): Promise<void>;
  onEmote(emote: EmoteId): void;
  onToggleViewMode(): Promise<ViewMode>;
  onToggleBots(): Promise<{ enabled: boolean; count: number }>;
  onToggleJoystick(): boolean;
  onToggleSfxMute(): boolean;
  onToggleReducedMotion(): boolean;
}

const EMOTES: { id: EmoteId; label: string; icon: typeof Icons.Hand }[] = [
  { id: "wave", label: "ทักทาย", icon: Icons.Hand },
  { id: "coffee", label: "กาแฟ", icon: Icons.Coffee },
  { id: "check", label: "เรียบร้อย", icon: Icons.CheckCircle2 },
  { id: "idea", label: "ไอเดีย", icon: Icons.Lightbulb },
  { id: "clap", label: "ปรบมือ", icon: Icons.Award },
];

const ZONE_NAMES: Record<string, string> = {
  reception: "โซนรับรอง",
  work_zone: "โซนทำงาน",
  meeting_a: "ห้องประชุม A",
  meeting_b: "ห้องประชุม B",
  lounge: "คาเฟ่",
};

export class MediaDock {
  private root: HTMLElement;
  private actions: MediaDockActions;

  private rtcState: RtcStateSnapshot = {
    mode: "webrtc_p2p",
    micOn: false,
    screenSharing: false,
    roomId: null,
    connectedPeers: 0,
  };
  private currentZone = "reception";
  private nearbyCount = 0;
  private sfxMuted = false;
  private reducedMotion = false;
  private viewMode: ViewMode = "3d";
  private viewSwitching = false;
  private botsEnabled = false;
  private botsCount = 0;
  private botsSwitching = false;
  private joystickVisible = false;
  private screenExpanded = false;
  private activeScreen: ScreenShareTrackInfo | null = null;
  private openPopover: "none" | "emotes" | "settings" = "none";

  private screenStageEl: HTMLElement;
  private dockEl: HTMLElement;
  private videoEl: HTMLVideoElement | null = null;
  private currentTrackId: string | null = null;
  private outsideHandler: ((e: PointerEvent) => void) | null = null;
  private escHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(
    root: HTMLElement,
    actions: MediaDockActions,
    initialSfxMuted: boolean,
    initialReducedMotion: boolean,
    initialViewMode: ViewMode = "3d",
    initialJoystickVisible = false
  ) {
    this.root = root;
    this.actions = actions;
    this.sfxMuted = initialSfxMuted;
    this.reducedMotion = initialReducedMotion;
    this.viewMode = initialViewMode;
    this.joystickVisible = initialJoystickVisible;

    this.screenStageEl = document.createElement("div");
    this.screenStageEl.className = "hidden";

    this.dockEl = document.createElement("div");
    this.dockEl.className = "relative w-full max-w-full flex flex-col items-center gap-2";
    this.root.replaceChildren(this.screenStageEl, this.dockEl);

    this.outsideHandler = (e: PointerEvent) => {
      if (this.openPopover === "none") return;
      const target = e.target as Node | null;
      if (target && !this.dockEl.contains(target)) {
        this.openPopover = "none";
        this.renderDock();
      }
    };
    this.escHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && this.openPopover !== "none") {
        this.openPopover = "none";
        this.renderDock();
      }
    };
    window.addEventListener("pointerdown", this.outsideHandler);
    window.addEventListener("keydown", this.escHandler);

    this.renderDock();
  }

  destroy(): void {
    if (this.outsideHandler) {
      window.removeEventListener("pointerdown", this.outsideHandler);
      this.outsideHandler = null;
    }
    if (this.escHandler) {
      window.removeEventListener("keydown", this.escHandler);
      this.escHandler = null;
    }
  }

  setRtcState(state: RtcStateSnapshot): void {
    const prev = this.rtcState;
    if (
      prev.mode === state.mode &&
      prev.micOn === state.micOn &&
      prev.screenSharing === state.screenSharing &&
      prev.roomId === state.roomId &&
      prev.connectedPeers === state.connectedPeers
    ) {
      return;
    }
    this.rtcState = state;
    this.renderDock();
  }

  setCurrentZone(zoneId: string): void {
    if (this.currentZone === zoneId) return;
    this.currentZone = zoneId;
    this.renderDock();
  }

  setNearbyCount(count: number): void {
    if (this.nearbyCount === count) return;
    this.nearbyCount = count;
    this.renderDock();
  }

  setBotsState(enabled: boolean, count: number): void {
    if (this.botsEnabled === enabled && this.botsCount === count) return;
    this.botsEnabled = enabled;
    this.botsCount = count;
    this.renderDock();
  }

  setJoystickVisible(visible: boolean): void {
    if (this.joystickVisible === visible) return;
    this.joystickVisible = visible;
    this.renderDock();
  }

  setScreenTrack(info: ScreenShareTrackInfo | null): void {
    this.activeScreen = info;
    if (!info) {
      this.currentTrackId = null;
      if (this.videoEl) {
        this.videoEl.srcObject = null;
        this.videoEl = null;
      }
      this.screenStageEl.className = "hidden";
      this.screenStageEl.replaceChildren();
      return;
    }

    this.renderScreenStage(info);
  }

  private renderScreenStage(info: ScreenShareTrackInfo): void {
    this.screenStageEl.className = [
      "pointer-events-auto ws-panel rounded-2xl overflow-hidden flex flex-col transition-all",
      this.screenExpanded
        ? "w-[min(92vw,880px)] h-[min(60dvh,500px)]"
        : "w-[340px] max-w-[90vw] h-[215px]",
    ].join(" ");

    if (!this.videoEl || this.currentTrackId !== info.track.id) {
      this.screenStageEl.replaceChildren();

      const header = document.createElement("div");
      header.className =
        "px-3 py-2 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-2";

      const title = document.createElement("div");
      title.className =
        "flex items-center gap-1.5 text-xs font-semibold text-indigo-200 truncate";
      title.append(
        makeIcon(Icons.Video, "w-3.5 h-3.5 text-indigo-400"),
        document.createTextNode(
          info.isLocal
            ? "คุณกำลังแชร์หน้าจอ"
            : `หน้าจอของ ${info.ownerName}`
        )
      );

      const controls = document.createElement("div");
      controls.className = "flex items-center gap-1";

      const expandBtn = document.createElement("button");
      expandBtn.type = "button";
      expandBtn.ariaLabel = this.screenExpanded
        ? "ย่อหน้าจอที่แชร์"
        : "ขยายหน้าจอที่แชร์";
      expandBtn.className =
        "p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer";
      expandBtn.appendChild(
        makeIcon(
          this.screenExpanded ? Icons.Minimize2 : Icons.Maximize2,
          "w-3.5 h-3.5"
        )
      );
      expandBtn.addEventListener("click", () => {
        this.screenExpanded = !this.screenExpanded;
        if (this.activeScreen) {
          this.renderScreenStage(this.activeScreen);
        }
      });
      controls.appendChild(expandBtn);

      if (info.isLocal) {
        const stopBtn = document.createElement("button");
        stopBtn.type = "button";
        stopBtn.className =
          "px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer";
        stopBtn.textContent = "หยุดแชร์";
        stopBtn.addEventListener("click", () => {
          void this.actions.onToggleScreenShare();
        });
        controls.appendChild(stopBtn);
      }

      header.append(title, controls);

      const videoWrap = document.createElement("div");
      videoWrap.className =
        "flex-1 bg-black flex items-center justify-center overflow-hidden";

      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = info.isLocal;
      video.className = "w-full h-full object-contain";
      video.srcObject = new MediaStream([info.track]);
      this.videoEl = video;
      this.currentTrackId = info.track.id;

      videoWrap.appendChild(video);
      this.screenStageEl.append(header, videoWrap);
    }
  }

  private renderDock(): void {
    const frag = document.createDocumentFragment();

    // 0. Contextual Voice Proximity Pill — ONLY visible when someone is nearby or mic is live!
    const showVoicePill =
      this.rtcState.micOn ||
      this.rtcState.connectedPeers > 0 ||
      this.nearbyCount > 0;
    if (showVoicePill && this.openPopover === "none") {
      const voicePill = document.createElement("div");
      voicePill.className =
        "pointer-events-none px-3 py-1 rounded-full bg-slate-950/75 border border-emerald-500/35 backdrop-blur-md text-[11px] font-semibold text-emerald-200 flex items-center gap-1.5 shadow-md";
      const pulseDot = document.createElement("span");
      pulseDot.className = this.rtcState.micOn
        ? "w-2 h-2 rounded-full bg-emerald-400 animate-pulse"
        : "w-2 h-2 rounded-full bg-indigo-400";
      const zoneLabel = ZONE_NAMES[this.currentZone] ?? this.currentZone;
      const peerCount =
        this.rtcState.connectedPeers > 0
          ? this.rtcState.connectedPeers
          : this.nearbyCount;
      const txt =
        peerCount > 0
          ? `${zoneLabel} • คุยใกล้เคียง ${peerCount} คน`
          : `${zoneLabel} • ไมค์เปิดอยู่`;
      voicePill.append(pulseDot, document.createTextNode(txt));
      frag.appendChild(voicePill);
    }

    // Floating Popover Tray above the 5-button capsule (Emotes or Settings)
    if (this.openPopover === "emotes") {
      frag.appendChild(this.buildEmotePopover());
    } else if (this.openPopover === "settings") {
      frag.appendChild(this.buildSettingsPopover());
    }

    // Main 5-Button Floating Game Capsule (UI/UX Pro Max: <= 5 primary actions!)
    const capsule = document.createElement("div");
    capsule.dataset.gameDock = "true";
    capsule.className =
      "pointer-events-auto ws-hud-pill rounded-full p-1.5 flex items-center gap-1.5 max-w-[calc(100vw-16px)]";

    // 1. Mic Button
    const micBtn = document.createElement("button");
    micBtn.type = "button";
    micBtn.ariaPressed = String(this.rtcState.micOn);
    micBtn.ariaLabel = this.rtcState.micOn ? "ปิดไมโครโฟน" : "เปิดไมโครโฟน";
    micBtn.title = this.rtcState.micOn ? "ปิดไมค์" : "เปิดไมค์";
    micBtn.className = [
      "ws-touch-target px-3 sm:px-3.5 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer",
      this.rtcState.micOn
        ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/30"
        : "bg-white/5 hover:bg-white/12 text-slate-200 border border-white/10",
    ].join(" ");
    const micLabel = document.createElement("span");
    micLabel.className = "hidden sm:inline";
    micLabel.textContent = this.rtcState.micOn ? "ไมค์เปิด" : "ไมค์";
    micBtn.append(
      makeIcon(this.rtcState.micOn ? Icons.Mic : Icons.MicOff, "w-4 h-4"),
      micLabel
    );
    micBtn.addEventListener("click", () => void this.actions.onToggleMic());

    // 2. Screen Share Button
    const screenBtn = document.createElement("button");
    screenBtn.type = "button";
    screenBtn.ariaPressed = String(this.rtcState.screenSharing);
    screenBtn.ariaLabel = this.rtcState.screenSharing
      ? "หยุดแชร์หน้าจอ"
      : "แชร์หน้าจอ";
    screenBtn.title = this.rtcState.screenSharing ? "หยุดแชร์หน้าจอ" : "แชร์หน้าจอ";
    screenBtn.className = [
      "ws-touch-target px-3 sm:px-3.5 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer",
      this.rtcState.screenSharing
        ? "bg-indigo-500 hover:bg-indigo-400 text-white shadow-lg shadow-indigo-500/30"
        : "bg-white/5 hover:bg-white/12 text-slate-200 border border-white/10",
    ].join(" ");
    const scrLabel = document.createElement("span");
    scrLabel.className = "hidden sm:inline";
    scrLabel.textContent = this.rtcState.screenSharing ? "หยุดแชร์" : "แชร์จอ";
    screenBtn.append(
      makeIcon(
        this.rtcState.screenSharing ? Icons.MonitorOff : Icons.MonitorUp,
        "w-4 h-4"
      ),
      scrLabel
    );
    screenBtn.addEventListener(
      "click",
      () => void this.actions.onToggleScreenShare()
    );

    const div1 = document.createElement("span");
    div1.className = "w-px h-6 bg-slate-700/70 mx-0.5 shrink-0";

    // 3. Emote Tray Trigger
    const emoteBtn = document.createElement("button");
    emoteBtn.type = "button";
    emoteBtn.dataset.emoteTrigger = "true";
    emoteBtn.ariaExpanded = String(this.openPopover === "emotes");
    emoteBtn.ariaLabel = "ส่งอีโมต";
    emoteBtn.title = "ส่งอีโมต (ทักทาย, กาแฟ, ไอเดีย...)";
    emoteBtn.className = [
      "ws-touch-target rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer border",
      this.openPopover === "emotes"
        ? "bg-amber-500/25 border-amber-400/60 text-amber-200"
        : "bg-white/5 hover:bg-white/12 border-white/10 text-slate-200",
    ].join(" ");
    emoteBtn.appendChild(makeIcon(Icons.Smile, "w-4 h-4"));
    emoteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openPopover = this.openPopover === "emotes" ? "none" : "emotes";
      this.renderDock();
    });

    // 4. 3D / 2D View Switch
    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.disabled = this.viewSwitching;
    viewBtn.dataset.viewMode = this.viewMode;
    viewBtn.ariaPressed = String(this.viewMode === "3d");
    viewBtn.ariaLabel =
      this.viewMode === "3d" ? "สลับเป็นมุมมอง 2D" : "สลับเป็นมุมมอง 3D";
    viewBtn.title =
      this.viewMode === "3d"
        ? "มุมมอง 3D — คลิกเพื่อสลับเป็น 2D"
        : "มุมมอง 2D — คลิกเพื่อสลับเป็น 3D";
    viewBtn.className = [
      "ws-touch-target px-3 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer border disabled:opacity-60",
      this.viewMode === "3d"
        ? "bg-indigo-500/25 hover:bg-indigo-500/35 border-indigo-400/55 text-indigo-100"
        : "bg-white/5 hover:bg-white/12 border-white/10 text-slate-200",
    ].join(" ");
    viewBtn.append(
      makeIcon(this.viewMode === "3d" ? Icons.Box : Icons.MapIcon, "w-4 h-4"),
      document.createTextNode(this.viewMode === "3d" ? "3D" : "2D")
    );
    viewBtn.addEventListener("click", async () => {
      if (this.viewSwitching) return;
      this.viewSwitching = true;
      this.renderDock();
      try {
        this.viewMode = await this.actions.onToggleViewMode();
      } finally {
        this.viewSwitching = false;
        this.renderDock();
      }
    });

    // 5. Game Settings / Extras Popover Trigger (AI, Joystick, SFX, Motion)
    const settingsBtn = document.createElement("button");
    settingsBtn.type = "button";
    settingsBtn.dataset.settingsTrigger = "true";
    settingsBtn.ariaExpanded = String(this.openPopover === "settings");
    settingsBtn.ariaLabel = "ตั้งค่าเกม (AI, จอยสติ๊ก, เสียง, แอนิเมชัน)";
    settingsBtn.title = "ตั้งค่าเกม & ตัวช่วย (AI, จอยสติ๊ก, เสียง)";
    settingsBtn.className = [
      "ws-touch-target rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer border",
      this.openPopover === "settings"
        ? "bg-indigo-500/30 border-indigo-400/60 text-white"
        : "bg-white/5 hover:bg-white/12 border-white/10 text-slate-200",
    ].join(" ");
    settingsBtn.appendChild(makeIcon(Icons.SlidersHorizontal, "w-4 h-4"));
    settingsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openPopover = this.openPopover === "settings" ? "none" : "settings";
      this.renderDock();
    });

    capsule.append(micBtn, screenBtn, div1, emoteBtn, viewBtn, settingsBtn);
    frag.appendChild(capsule);
    this.dockEl.replaceChildren(frag);
  }

  private buildEmotePopover(): HTMLElement {
    const tray = document.createElement("div");
    tray.dataset.emotePopover = "true";
    tray.className =
      "pointer-events-auto ws-popover absolute bottom-[64px] left-1/2 -translate-x-1/2 z-50 rounded-full p-1.5 flex items-center gap-1 whitespace-nowrap";
    tray.addEventListener("pointerdown", (e) => e.stopPropagation());

    for (const em of EMOTES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.ariaLabel = `ส่งอีโมต ${em.label}`;
      btn.title = em.label;
      btn.className =
        "ws-touch-target px-2.5 rounded-full bg-white/5 hover:bg-indigo-500/40 active:scale-90 text-slate-100 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer";
      const lbl = document.createElement("span");
      lbl.className = "hidden sm:inline";
      lbl.textContent = em.label;
      btn.append(makeIcon(em.icon, "w-4 h-4 text-amber-300"), lbl);
      btn.addEventListener("click", () => {
        this.actions.onEmote(em.id);
        this.openPopover = "none";
        this.renderDock();
      });
      tray.appendChild(btn);
    }

    return tray;
  }

  private buildSettingsPopover(): HTMLElement {
    const pop = document.createElement("div");
    pop.dataset.settingsPopover = "true";
    pop.className =
      "pointer-events-auto ws-popover absolute bottom-[64px] left-1/2 -translate-x-1/2 z-50 rounded-2xl p-3 w-[270px] max-w-[calc(100vw-24px)] space-y-2 text-slate-100";
    pop.addEventListener("pointerdown", (e) => e.stopPropagation());

    const title = document.createElement("div");
    title.className =
      "text-[11px] font-bold uppercase tracking-wider text-slate-300 px-1 pb-1 border-b border-slate-700/70";
    title.textContent = "ตั้งค่าเกม & ตัวช่วย";
    pop.appendChild(title);

    // 1. AI Coworkers Toggle
    pop.appendChild(
      this.makeToggleRow({
        icon: Icons.Bot,
        label: this.botsEnabled
          ? `เพื่อนร่วมงาน AI (${this.botsCount} คน)`
          : "เพื่อนร่วมงาน AI",
        active: this.botsEnabled,
        disabled: this.botsSwitching,
        dataAttr: "botToggle",
        onClick: async () => {
          if (this.botsSwitching) return;
          this.botsSwitching = true;
          this.renderDock();
          try {
            const res = await this.actions.onToggleBots();
            this.botsEnabled = res.enabled;
            this.botsCount = res.count;
          } finally {
            this.botsSwitching = false;
            this.renderDock();
          }
        },
      })
    );

    // 2. Virtual Joystick Toggle
    pop.appendChild(
      this.makeToggleRow({
        icon: Icons.Gamepad2,
        label: "จอยสติ๊กบนหน้าจอ",
        active: this.joystickVisible,
        onClick: () => {
          this.joystickVisible = this.actions.onToggleJoystick();
          this.renderDock();
        },
      })
    );

    // 3. SFX Sound Toggle
    pop.appendChild(
      this.makeToggleRow({
        icon: this.sfxMuted ? Icons.VolumeX : Icons.Volume2,
        label: "เสียงเอฟเฟกต์ (SFX)",
        active: !this.sfxMuted,
        onClick: () => {
          this.sfxMuted = this.actions.onToggleSfxMute();
          this.renderDock();
        },
      })
    );

    // 4. Reduced Motion Toggle
    pop.appendChild(
      this.makeToggleRow({
        icon: this.reducedMotion ? Icons.Eye : Icons.Sparkles,
        label: "โหมดลดแอนิเมชัน",
        active: this.reducedMotion,
        onClick: () => {
          this.reducedMotion = this.actions.onToggleReducedMotion();
          this.renderDock();
        },
      })
    );

    return pop;
  }

  private makeToggleRow(opts: {
    icon: typeof Icons.Bot;
    label: string;
    active: boolean;
    disabled?: boolean;
    dataAttr?: string;
    onClick: () => void | Promise<void>;
  }): HTMLButtonElement {
    const row = document.createElement("button");
    row.type = "button";
    row.disabled = Boolean(opts.disabled);
    row.ariaPressed = String(opts.active);
    if (opts.dataAttr) {
      row.dataset[opts.dataAttr] = "true";
    }
    row.className =
      "w-full ws-touch-target px-2.5 rounded-xl bg-slate-900/70 hover:bg-slate-800/90 border border-slate-700/70 flex items-center justify-between gap-2 text-xs font-medium text-slate-100 transition cursor-pointer disabled:opacity-60";

    const left = document.createElement("span");
    left.className = "flex items-center gap-2";
    left.append(
      makeIcon(
        opts.icon,
        opts.active ? "w-4 h-4 text-indigo-300" : "w-4 h-4 text-slate-400"
      ),
      document.createTextNode(opts.label)
    );

    const pill = document.createElement("span");
    pill.className = [
      "px-2 py-0.5 rounded-full text-[10px] font-bold border",
      opts.active
        ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200"
        : "bg-slate-800 border-slate-600 text-slate-400",
    ].join(" ");
    pill.textContent = opts.active ? "เปิด" : "ปิด";

    row.append(left, pill);
    row.addEventListener("click", () => void opts.onClick());
    return row;
  }
}
