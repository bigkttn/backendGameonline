import type {
  RtcStateSnapshot,
  ScreenShareTrackInfo,
} from "../services/rtcManager";
import type { EmoteId, ZoneId } from "../types/protocol";
import { Icons, makeIcon } from "./icons";

export type ViewMode = "3d" | "2d";

export interface MediaDockActions {
  onToggleMic(): Promise<void>;
  onToggleScreenShare(): Promise<void>;
  onEmote(emote: EmoteId): void;
  onJumpZone(zoneId: ZoneId): void;
  onToggleViewMode(): Promise<ViewMode>;
  onToggleBots(): Promise<{ enabled: boolean; count: number }>;
  onToggleJoystick(): boolean;
  onToggleSfxMute(): boolean;
  onToggleReducedMotion(): boolean;
}

const ZONE_BUTTONS: { id: ZoneId; label: string }[] = [
  { id: "reception", label: "ต้อนรับ" },
  { id: "work_zone", label: "โต๊ะงาน" },
  { id: "meeting_a", label: "ประชุม A" },
  { id: "meeting_b", label: "ประชุม B" },
  { id: "lounge", label: "คาเฟ่" },
];

const EMOTES: { id: EmoteId; label: string; icon: typeof Icons.Hand }[] = [
  { id: "wave", label: "ทักทาย", icon: Icons.Hand },
  { id: "coffee", label: "พักกาแฟ", icon: Icons.Coffee },
  { id: "check", label: "เรียบร้อย", icon: Icons.CheckCircle2 },
  { id: "idea", label: "มีไอเดีย", icon: Icons.Lightbulb },
  { id: "clap", label: "ปรบมือ", icon: Icons.Award },
];

const ZONE_NAMES: Record<string, string> = {
  reception: "โซนรับรอง",
  work_zone: "โซนทำงาน",
  meeting_a: "ห้องประชุม A",
  meeting_b: "ห้องประชุม B",
  lounge: "คาเฟ่ & พักผ่อน",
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

  private screenStageEl: HTMLElement;
  private dockEl: HTMLElement;
  private videoEl: HTMLVideoElement | null = null;
  private currentTrackId: string | null = null;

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
    this.dockEl.className = "w-full max-w-full flex justify-center";
    this.root.replaceChildren(this.screenStageEl, this.dockEl);

    this.renderDock();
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
          "px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold cursor-pointer";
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
    const dock = document.createElement("div");
    dock.className =
      "pointer-events-auto ws-panel rounded-2xl px-2.5 sm:px-3 py-2 flex flex-nowrap items-center gap-2 max-w-full overflow-x-auto ws-scroll";

    // 1. Mic & Screen Share Controls
    const mediaGroup = document.createElement("div");
    mediaGroup.className = "flex items-center gap-1.5 pr-2 border-r border-slate-700/80 shrink-0";

    const micBtn = document.createElement("button");
    micBtn.type = "button";
    micBtn.ariaPressed = String(this.rtcState.micOn);
    micBtn.ariaLabel = this.rtcState.micOn ? "ปิดไมโครโฟน" : "เปิดไมโครโฟน";
    micBtn.className = [
      "ws-touch-target px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition active:scale-[0.97] cursor-pointer whitespace-nowrap",
      this.rtcState.micOn
        ? "bg-emerald-600 hover:bg-emerald-500 text-white"
        : "bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200",
    ].join(" ");
    const micLabel = document.createElement("span");
    micLabel.className = "hidden sm:inline";
    micLabel.textContent = this.rtcState.micOn ? "เปิดไมค์" : "ปิดไมค์";
    micBtn.append(
      makeIcon(this.rtcState.micOn ? Icons.Mic : Icons.MicOff, "w-4 h-4"),
      micLabel
    );
    micBtn.addEventListener("click", () => void this.actions.onToggleMic());

    const screenBtn = document.createElement("button");
    screenBtn.type = "button";
    screenBtn.ariaPressed = String(this.rtcState.screenSharing);
    screenBtn.ariaLabel = this.rtcState.screenSharing
      ? "หยุดแชร์หน้าจอ"
      : "แชร์หน้าจอ";
    screenBtn.className = [
      "ws-touch-target px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition active:scale-[0.97] cursor-pointer whitespace-nowrap",
      this.rtcState.screenSharing
        ? "bg-indigo-600 hover:bg-indigo-500 text-white"
        : "bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200",
    ].join(" ");
    const screenLabel = document.createElement("span");
    screenLabel.className = "hidden sm:inline";
    screenLabel.textContent = this.rtcState.screenSharing ? "หยุดแชร์" : "แชร์หน้าจอ";
    screenBtn.append(
      makeIcon(
        this.rtcState.screenSharing ? Icons.MonitorOff : Icons.MonitorUp,
        "w-4 h-4"
      ),
      screenLabel
    );
    screenBtn.addEventListener(
      "click",
      () => void this.actions.onToggleScreenShare()
    );

    // Voice room / proximity peer counter
    const roomBadge = document.createElement("div");
    roomBadge.className =
      "hidden lg:flex items-center gap-1.5 h-11 px-2.5 rounded-xl bg-slate-900/90 border border-slate-700 text-[11px] text-slate-200 whitespace-nowrap";
    roomBadge.title =
      this.rtcState.mode === "livekit"
        ? "เชื่อมต่อผ่าน LiveKit SFU"
        : "เชื่อมต่อเสียงแบบ WebRTC P2P Proximity";
    roomBadge.appendChild(
      makeIcon(Icons.Headphones, "w-3.5 h-3.5 text-indigo-300")
    );
    const roomText = document.createElement("span");
    const zoneLabel = ZONE_NAMES[this.currentZone] ?? this.currentZone;
    const peerLabel =
      this.rtcState.connectedPeers > 0
        ? `เชื่อม ${this.rtcState.connectedPeers} คน`
        : `ใกล้เคียง ${this.nearbyCount} คน`;
    roomText.textContent = `${zoneLabel} • ${peerLabel}`;
    roomBadge.appendChild(roomText);

    mediaGroup.append(micBtn, screenBtn, roomBadge);

    // 2. Quick Emotes (compact on mobile, all 5 on >= 640px)
    const emoteGroup = document.createElement("div");
    emoteGroup.className =
      "hidden sm:flex items-center gap-1 pr-2 border-r border-slate-700/80 shrink-0";
    for (const em of EMOTES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.ariaLabel = `ส่งอีโมต ${em.label}`;
      btn.title = em.label;
      btn.className =
        "ws-touch-target rounded-xl bg-slate-800/90 hover:bg-indigo-600/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center transition cursor-pointer";
      btn.appendChild(makeIcon(em.icon, "w-4 h-4"));
      btn.addEventListener("click", () => this.actions.onEmote(em.id));
      emoteGroup.appendChild(btn);
    }

    // 3. Zone Quick-Jump Pills
    const zoneGroup = document.createElement("div");
    zoneGroup.className =
      "hidden xl:flex items-center gap-1 pr-2 border-r border-slate-700/80 shrink-0";
    for (const z of ZONE_BUTTONS) {
      const active = this.currentZone === z.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = [
        "h-11 px-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer",
        active
          ? "bg-indigo-600/30 border border-indigo-400/60 text-indigo-100"
          : "bg-slate-900/70 hover:bg-slate-800 border border-slate-700 text-slate-300",
      ].join(" ");
      btn.append(
        makeIcon(Icons.MapPin, "w-3 h-3"),
        document.createTextNode(z.label)
      );
      btn.addEventListener("click", () => this.actions.onJumpZone(z.id));
      zoneGroup.appendChild(btn);
    }

    // 4. 3D/2D View Mode, SFX Mute & Reduced Motion Toggles
    const prefGroup = document.createElement("div");
    prefGroup.className = "flex items-center gap-1 shrink-0";

    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.disabled = this.viewSwitching;
    viewBtn.dataset.viewMode = this.viewMode;
    viewBtn.ariaPressed = String(this.viewMode === "3d");
    viewBtn.ariaLabel =
      this.viewMode === "3d" ? "สลับเป็นมุมมอง 2D" : "สลับเป็นมุมมอง 3D";
    viewBtn.title =
      this.viewMode === "3d"
        ? "มุมมอง 3D (คลิกขวาค้าง หรือ Q/E หมุนกล้อง • Scroll ซูม) — คลิกเพื่อสลับเป็น 2D"
        : "มุมมอง 2D — คลิกเพื่อสลับเป็น 3D";
    viewBtn.className = [
      "ws-touch-target px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60",
      this.viewMode === "3d"
        ? "bg-indigo-600/30 hover:bg-indigo-600/45 border-indigo-400/60 text-indigo-100"
        : "bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200",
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

    const sfxBtn = document.createElement("button");
    sfxBtn.type = "button";
    sfxBtn.ariaPressed = String(this.sfxMuted);
    sfxBtn.ariaLabel = this.sfxMuted ? "เปิดเสียงเอฟเฟกต์" : "ปิดเสียงเอฟเฟกต์";
    sfxBtn.title = this.sfxMuted ? "เปิดเสียงเอฟเฟกต์" : "ปิดเสียงเอฟเฟกต์";
    sfxBtn.className =
      "ws-touch-target rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center transition cursor-pointer";
    sfxBtn.appendChild(
      makeIcon(this.sfxMuted ? Icons.VolumeX : Icons.Volume2, "w-4 h-4")
    );
    sfxBtn.addEventListener("click", () => {
      this.sfxMuted = this.actions.onToggleSfxMute();
      this.renderDock();
    });

    const motionBtn = document.createElement("button");
    motionBtn.type = "button";
    motionBtn.ariaPressed = String(this.reducedMotion);
    motionBtn.ariaLabel = this.reducedMotion
      ? "ปิดโหมดลดแอนิเมชัน"
      : "เปิดโหมดลดแอนิเมชัน";
    motionBtn.title = this.reducedMotion
      ? "โหมดลดแอนิเมชัน: เปิดอยู่"
      : "โหมดลดแอนิเมชัน: ปิดอยู่";
    motionBtn.className = [
      "ws-touch-target rounded-xl border flex items-center justify-center transition cursor-pointer",
      this.reducedMotion
        ? "bg-amber-600/30 border-amber-400/50 text-amber-200"
        : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200",
    ].join(" ");
    motionBtn.appendChild(
      makeIcon(this.reducedMotion ? Icons.Eye : Icons.Sparkles, "w-4 h-4")
    );
    motionBtn.addEventListener("click", () => {
      this.reducedMotion = this.actions.onToggleReducedMotion();
      this.renderDock();
    });

    const botsBtn = document.createElement("button");
    botsBtn.type = "button";
    botsBtn.disabled = this.botsSwitching;
    botsBtn.dataset.botToggle = "true";
    botsBtn.ariaPressed = String(this.botsEnabled);
    botsBtn.ariaLabel = this.botsEnabled
      ? "ปิดเพื่อนร่วมงาน AI"
      : "เปิดเพื่อนร่วมงาน AI";
    botsBtn.title = this.botsEnabled
      ? "เพื่อนร่วมงาน AI กำลังทำงานในออฟฟิศ — คลิกเพื่อพัก"
      : "เรียกเพื่อนร่วมงาน AI เข้าออฟฟิศ";
    botsBtn.className = [
      "ws-touch-target px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60 whitespace-nowrap",
      this.botsEnabled
        ? "bg-sky-600/30 hover:bg-sky-600/45 border-sky-400/60 text-sky-100"
        : "bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200",
    ].join(" ");
    botsBtn.append(
      makeIcon(Icons.Bot, "w-4 h-4"),
      document.createTextNode(
        this.botsEnabled ? `AI ${this.botsCount}` : "AI ปิด"
      )
    );
    botsBtn.addEventListener("click", async () => {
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
    });

    const joyBtn = document.createElement("button");
    joyBtn.type = "button";
    joyBtn.ariaPressed = String(this.joystickVisible);
    joyBtn.ariaLabel = this.joystickVisible
      ? "ซ่อนจอยสติ๊กบนจอ"
      : "แสดงจอยสติ๊กบนจอ";
    joyBtn.title = "สลับจอยสติ๊กบนหน้าจอ";
    joyBtn.className = [
      "ws-touch-target rounded-xl border flex items-center justify-center transition cursor-pointer",
      this.joystickVisible
        ? "bg-indigo-600/30 border-indigo-400/60 text-indigo-100"
        : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200",
    ].join(" ");
    joyBtn.appendChild(makeIcon(Icons.Gamepad2, "w-4 h-4"));
    joyBtn.addEventListener("click", () => {
      this.joystickVisible = this.actions.onToggleJoystick();
      this.renderDock();
    });

    prefGroup.append(viewBtn, botsBtn, joyBtn, sfxBtn, motionBtn);

    dock.append(mediaGroup, emoteGroup, zoneGroup, prefGroup);
    this.dockEl.replaceChildren(dock);
  }
}
