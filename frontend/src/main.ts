import "./styles/tokens.css";
import { api, getStoredToken, setStoredToken } from "./services/api";
import { RtcManager } from "./services/rtcManager";
import { SoundFxService } from "./services/soundFx";
import { WsClient } from "./services/wsClient";
import type {
  AttendanceEventType,
  DailySummary,
  EmoteId,
  InteractableSpot,
  IOfficeEngine,
  PlayerPresence,
  RoomJoinResponse,
  User,
  WorkStatus,
  ZoneId,
} from "./types/protocol";
import { AttendanceBar, type RoomBadgeState } from "./ui/AttendanceBar";
import { AuthModal } from "./ui/AuthModal";
import { HistoryModal } from "./ui/HistoryModal";
import { InteractPrompt } from "./ui/InteractPrompt";
import { MediaDock, type ViewMode } from "./ui/MediaDock";
import { MinimapHud } from "./ui/MinimapHud";
import { RoomModal } from "./ui/RoomModal";
import { Sidebar } from "./ui/Sidebar";
import { ToastManager } from "./ui/ToastManager";
import { TouchJoystick } from "./ui/TouchJoystick";

function mustEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required root element #${id}`);
  }
  return el;
}

class WorkSpaceApp {
  private gameStageEl = mustEl("game-stage");
  private toast = new ToastManager(mustEl("toast-root"));
  private soundFx = new SoundFxService();
  private ws = new WsClient();
  private rtc: RtcManager;

  private attendanceBar: AttendanceBar;
  private sidebar: Sidebar;
  private mediaDock: MediaDock;
  private minimapHud: MinimapHud;
  private interactPrompt: InteractPrompt;
  private touchJoystick: TouchJoystick;
  private authModal: AuthModal;
  private historyModal: HistoryModal;
  private roomModal: RoomModal;

  private engine: IOfficeEngine | null = null;
  private currentUser: User | null = null;
  private currentSummary: DailySummary | null = null;
  private players = new Map<string, PlayerPresence>();
  private currentZone = "reception";
  private nearbyUserIds: string[] = [];
  private currentRoom: RoomBadgeState = {
    code: "MAIN",
    name: "ออฟฟิศหลัก (Main Office)",
    hasPasscode: false,
  };
  private currentRoomToken: string | null = null;

  private chatInputFocused = false;
  private historyOpen = false;
  private authOpen = false;
  private roomOpen = false;
  private reducedMotion = false;
  private viewMode: ViewMode = "3d";
  private botsEnabled = false;
  private botsCount = 0;
  private lastFootstepMs = 0;
  private sessionSeq = 0;

  constructor() {
    try {
      const savedView = localStorage.getItem("workspace_town_view_mode");
      if (savedView === "2d" || savedView === "3d") {
        this.viewMode = savedView;
      }
      this.reducedMotion =
        localStorage.getItem("workspace_town_reduced_motion") === "1" ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      this.reducedMotion = false;
    }
    if (this.reducedMotion) {
      document.documentElement.classList.add("reduced-motion");
    }

    this.rtc = new RtcManager(this.ws, {
      onStateChange: (snapshot) => {
        this.mediaDock.setRtcState(snapshot);
      },
      onScreenTrackChange: (info) => {
        this.mediaDock.setScreenTrack(info);
      },
      onNotice: (msg, tone = "info") => {
        this.toast.show(msg, tone);
      },
    });

    this.attendanceBar = new AttendanceBar(mustEl("attendance-bar-root"), {
      onAttendanceAction: (eventType) => this.handleAttendanceAction(eventType),
      onStatusChange: (status) => this.handleStatusChange(status),
      onOpenHistory: () => {
        void this.historyModal.open();
      },
      onOpenRooms: () => {
        void this.roomModal.open({ tab: "join" });
      },
      onCopyInvite: () => {
        void this.copyInviteLink();
      },
      onLogout: () => this.logout(),
    });

    this.sidebar = new Sidebar(mustEl("sidebar-root"), {
      onFocusPlayer: (userId) => {
        this.engine?.focusOnPlayer(userId);
      },
      onSendChat: (zone, content) => {
        const ok = this.ws.send({ type: "chat", zone, content });
        if (!ok) {
          this.toast.show("ยังไม่ได้เชื่อมต่อแชทกับเซิร์ฟเวอร์", "warning");
        }
      },
      onInputFocusChange: (focused) => {
        this.chatInputFocused = focused;
        this.syncEngineInputEnabled();
      },
    });

    this.minimapHud = new MinimapHud(mustEl("minimap-root"), (zoneId) => {
      this.engine?.teleportToZone(zoneId);
    });

    this.interactPrompt = new InteractPrompt(
      mustEl("interact-prompt-root"),
      () => {
        this.engine?.triggerInteract();
      }
    );

    this.touchJoystick = new TouchJoystick(
      mustEl("joystick-root"),
      (vx, vy) => {
        this.engine?.setVirtualMoveVector(vx, vy);
      }
    );

    this.mediaDock = new MediaDock(
      mustEl("media-dock-root"),
      {
        onToggleMic: async () => {
          await this.rtc.toggleMic();
        },
        onToggleScreenShare: async () => {
          await this.rtc.toggleScreenShare();
        },
        onEmote: (emote: EmoteId) => {
          this.ws.send({ type: "emote", emote });
          if (this.currentUser) {
            this.engine?.triggerEmote(this.currentUser.id, emote);
          }
          this.soundFx.playEmote();
        },
        onJumpZone: (zoneId: ZoneId) => {
          this.engine?.teleportToZone(zoneId);
        },
        onToggleViewMode: async () => {
          const nextMode: ViewMode = this.viewMode === "3d" ? "2d" : "3d";
          this.viewMode = nextMode;
          try {
            localStorage.setItem("workspace_town_view_mode", nextMode);
          } catch {
            // ignore
          }
          if (this.currentUser) {
            const self = this.players.get(this.currentUser.id);
            if (self) {
              await this.mountOfficeEngine(self, this.sessionSeq);
              this.engine?.setPlayers(Array.from(this.players.values()));
            }
          }
          this.toast.show(
            nextMode === "3d"
              ? "สลับเป็นมุมมอง 3D (คลิกขวาค้าง หรือ Q/E หมุนกล้อง • Scroll ซูม)"
              : "สลับเป็นมุมมอง 2D Top-Down",
            "info",
            2800
          );
          return nextMode;
        },
        onToggleBots: async () => {
          try {
            const res = await api.toggleBots(!this.botsEnabled, 4);
            this.botsEnabled = res.enabled;
            this.botsCount = res.count;
            this.soundFx.playToggle();
            this.toast.show(
              res.enabled
                ? this.currentRoom.code === "MAIN"
                  ? `เรียกเพื่อนร่วมงาน AI เข้าออฟฟิศ (${res.count} คน)`
                  : `เปิดเพื่อนร่วมงาน AI (${res.count} คน) แล้ว (AI ประจำอยู่ที่ห้องหลัก MAIN)`
                : "พักเพื่อนร่วมงาน AI แล้ว",
              "info",
              2600
            );
            return { enabled: res.enabled, count: res.count };
          } catch (err) {
            this.toast.show(
              err instanceof Error ? err.message : "สลับโหมด AI ไม่สำเร็จ",
              "error"
            );
            return { enabled: this.botsEnabled, count: this.botsCount };
          }
        },
        onToggleJoystick: () => {
          const visible = this.touchJoystick.toggle();
          this.soundFx.playToggle();
          return visible;
        },
        onToggleSfxMute: () => {
          const muted = this.soundFx.toggleMuted();
          this.toast.show(
            muted ? "ปิดเสียงเอฟเฟกต์แล้ว" : "เปิดเสียงเอฟเฟกต์แล้ว",
            "info",
            2000
          );
          return muted;
        },
        onToggleReducedMotion: () => {
          this.reducedMotion = !this.reducedMotion;
          document.documentElement.classList.toggle(
            "reduced-motion",
            this.reducedMotion
          );
          try {
            localStorage.setItem(
              "workspace_town_reduced_motion",
              this.reducedMotion ? "1" : "0"
            );
          } catch {
            // ignore
          }
          this.engine?.setReducedMotion(this.reducedMotion);
          return this.reducedMotion;
        },
      },
      this.soundFx.isMuted(),
      this.reducedMotion,
      this.viewMode,
      this.touchJoystick.isEnabled()
    );

    this.authModal = new AuthModal(mustEl("auth-modal-root"), (user) => {
      this.authOpen = false;
      this.syncEngineInputEnabled();
      void this.startAuthenticatedSession(user);
    });

    this.historyModal = new HistoryModal(
      mustEl("history-modal-root"),
      (open) => {
        this.historyOpen = open;
        this.syncEngineInputEnabled();
      },
      (msg, tone = "info") => this.toast.show(msg, tone)
    );

    this.roomModal = new RoomModal(mustEl("room-modal-root"), {
      onJoinedRoom: (res) => this.switchRoom(res),
      onOpenChange: (open) => {
        this.roomOpen = open;
        this.syncEngineInputEnabled();
      },
      onNotify: (msg, tone = "info") => this.toast.show(msg, tone),
    });

    this.bindWsEvents();
  }

  async boot(): Promise<void> {
    const token = getStoredToken();
    if (!token) {
      this.openAuth();
      return;
    }

    let me;
    try {
      me = await api.me();
    } catch {
      setStoredToken(null);
      this.openAuth();
      return;
    }

    this.currentSummary = me.attendance_today;
    await this.startAuthenticatedSession(me.user);
  }

  private openAuth(): void {
    this.authOpen = true;
    this.syncEngineInputEnabled();
    this.authModal.open("login");
  }

  private async startAuthenticatedSession(user: User): Promise<void> {
    const seq = ++this.sessionSeq;
    this.teardownSessionRuntime();

    this.currentUser = user;
    this.attendanceBar.setUser(user);
    this.sidebar.setSelfUserId(user.id);
    this.minimapHud.setSelfUserId(user.id);

    try {
      const todayRes = await api.getAttendanceToday();
      if (seq !== this.sessionSeq) return;
      this.currentSummary = todayRes.my_today;
      this.attendanceBar.setSummary(todayRes.my_today);
      this.sidebar.setTeamSummaries(todayRes.team_today);
    } catch {
      if (this.currentSummary) {
        this.attendanceBar.setSummary(this.currentSummary);
      }
    }

    const initialPresence: PlayerPresence = {
      user_id: user.id,
      username: user.username,
      display_name: user.display_name,
      department: user.department,
      avatar_color: user.avatar_color,
      avatar_accessory: user.avatar_accessory,
      x: 240,
      y: 840,
      dir: "down",
      moving: false,
      zone: "reception",
      work_status: this.currentSummary?.current_status ?? "away",
      mic_on: false,
      screen_sharing: false,
      voice_room: null,
    };

    this.players.set(user.id, initialPresence);
    this.sidebar.setPlayers([initialPresence]);
    this.minimapHud.setPlayers([initialPresence]);

    const token = getStoredToken();
    const requestedCode = this.readRoomCodeFromUrl();
    let initialRoomCode = "MAIN";
    let initialRoomToken: string | null = null;
    let promptPasscodeFor: { code: string; name: string } | null = null;

    this.currentRoom = {
      code: "MAIN",
      name: "ออฟฟิศหลัก (Main Office)",
      hasPasscode: false,
    };
    this.currentRoomToken = null;

    if (requestedCode && requestedCode !== "MAIN") {
      try {
        const { room: meta } = await api.getRoom(requestedCode);
        if (seq !== this.sessionSeq) return;
        if (!meta.has_passcode) {
          const joined = await api.joinRoom(meta.code);
          if (seq !== this.sessionSeq) return;
          initialRoomCode = joined.room.code;
          initialRoomToken = joined.room_token;
          this.currentRoom = {
            code: joined.room.code,
            name: joined.room.name,
            hasPasscode: joined.room.has_passcode,
          };
          this.currentRoomToken = joined.room_token;
        } else {
          promptPasscodeFor = { code: meta.code, name: meta.name };
        }
      } catch {
        this.updateRoomQueryParam("MAIN");
        this.toast.show(
          `ไม่พบรหัสห้อง ${requestedCode} — พาเข้าสู่ออฟฟิศหลักแทน`,
          "warning",
          3200
        );
      }
    }

    this.attendanceBar.setRoom(this.currentRoom);
    this.roomModal.setCurrentRoomCode(this.currentRoom.code);

    if (promptPasscodeFor) {
      this.toast.show(
        `ห้อง ${promptPasscodeFor.name} (${promptPasscodeFor.code}) ต้องใช้รหัสผ่าน`,
        "info",
        3200
      );
      void this.roomModal.open({
        tab: "join",
        prefillCode: promptPasscodeFor.code,
      });
    }

    if (token) {
      this.ws.connect(token, initialRoomCode, initialRoomToken);
    }

    await this.mountOfficeEngine(initialPresence, seq);
    if (seq !== this.sessionSeq) return;
    this.engine?.setPlayers(Array.from(this.players.values()));

    await this.rtc.init(user.id, user.display_name);
    if (seq !== this.sessionSeq) return;

    void this.refreshBotsStatus(seq);
    void this.syncVoiceContext();
  }

  private async mountOfficeEngine(
    selfPresence: PlayerPresence,
    seq: number
  ): Promise<void> {
    if (this.engine) {
      this.engine.destroy();
      this.engine = null;
    }

    let engine: IOfficeEngine;
    if (this.viewMode === "3d") {
      const { OfficeEngine3D } = await import("./game3d/OfficeEngine3D");
      engine = new OfficeEngine3D();
    } else {
      const { OfficeEngine } = await import("./game/OfficeEngine");
      engine = new OfficeEngine();
    }
    if (seq !== this.sessionSeq) return;
    this.engine = engine;

    await engine.init(this.gameStageEl, selfPresence, {
      onMove: (x, y, dir, moving, zone) => {
        const self = this.players.get(selfPresence.user_id);
        if (self) {
          self.x = x;
          self.y = y;
          self.dir = dir;
          self.moving = moving;
          self.zone = zone;
          this.minimapHud.setPlayers(Array.from(this.players.values()));
        }
        if (moving) {
          const now = performance.now();
          if (now - this.lastFootstepMs >= 380) {
            this.lastFootstepMs = now;
            this.soundFx.playFootstep();
          }
        }
        this.ws.send({ type: "move", x, y, dir, moving, zone });
      },
      onZoneChange: (zoneId, zoneLabel) => {
        const prev = this.currentZone;
        this.currentZone = zoneId;
        const self = this.players.get(selfPresence.user_id);
        if (self) {
          self.zone = zoneId;
          const list = Array.from(this.players.values());
          this.sidebar.setPlayers(list);
          this.minimapHud.setPlayers(list);
        }
        this.sidebar.setCurrentZone(zoneId);
        this.mediaDock.setCurrentZone(zoneId);
        this.minimapHud.setCurrentZone(zoneId);
        if (prev !== zoneId) {
          this.soundFx.playZoneChange();
          this.toast.show(`เข้าสู่ ${zoneLabel}`, "info", 2000);
        }
        void this.syncVoiceContext();
      },
      onPlayerClick: (userId) => {
        const target = this.players.get(userId);
        if (target) {
          this.engine?.focusOnPlayer(userId);
          this.toast.show(
            `${target.display_name} (${target.department})`,
            "info",
            2200
          );
        }
      },
      onProximityChange: (nearbyIds) => {
        this.nearbyUserIds = nearbyIds;
        this.mediaDock.setNearbyCount(nearbyIds.length);
        void this.syncVoiceContext();
      },
      onInteractableChange: (spot) => {
        this.interactPrompt.setSpot(spot);
      },
      onInteract: (spot) => {
        this.handleInteractSpot(spot);
      },
    });

    if (seq !== this.sessionSeq) {
      engine.destroy();
      return;
    }

    engine.setReducedMotion(this.reducedMotion);
    this.syncEngineInputEnabled();
  }

  private bindWsEvents(): void {
    this.ws.onStateChange((state) => {
      this.attendanceBar.setWsState(state);
    });

    this.ws.on("welcome", (msg) => {
      if (msg.room_code) {
        const sameCode = msg.room_code === this.currentRoom.code;
        this.currentRoom = {
          code: msg.room_code,
          name: msg.room_name || this.currentRoom.name,
          hasPasscode: sameCode ? this.currentRoom.hasPasscode : false,
        };
        this.attendanceBar.setRoom(this.currentRoom);
        this.roomModal.setCurrentRoomCode(this.currentRoom.code);
      }

      this.players.clear();
      for (const p of msg.players) {
        this.players.set(p.user_id, p);
        this.rtc.setPeerName(p.user_id, p.display_name);
      }
      const list = Array.from(this.players.values());
      this.engine?.setPlayers(list);
      this.sidebar.setPlayers(list);
      this.minimapHud.setPlayers(list);
      this.sidebar.setMessages(msg.recent_chat);

      const self = this.players.get(msg.self_id);
      if (self) {
        this.currentZone = self.zone;
        this.sidebar.setCurrentZone(self.zone);
        this.mediaDock.setCurrentZone(self.zone);
        this.minimapHud.setCurrentZone(self.zone);
        this.attendanceBar.setStatus(self.work_status);
      }

      void this.refreshTeamToday();
      void this.syncVoiceContext();
    });

    this.ws.on("player_joined", (msg) => {
      this.players.set(msg.player.user_id, msg.player);
      this.rtc.setPeerName(msg.player.user_id, msg.player.display_name);
      this.engine?.upsertPlayer(msg.player);
      const list = Array.from(this.players.values());
      this.sidebar.setPlayers(list);
      this.minimapHud.setPlayers(list);
      void this.refreshTeamToday();
      void this.syncVoiceContext();
    });

    this.ws.on("player_moved", (msg) => {
      const existing = this.players.get(msg.user_id);
      const zoneChanged = existing ? existing.zone !== msg.zone : false;
      if (existing) {
        existing.x = msg.x;
        existing.y = msg.y;
        existing.dir = msg.dir;
        existing.moving = msg.moving;
        existing.zone = msg.zone;
      }
      this.engine?.updatePlayerPosition(
        msg.user_id,
        msg.x,
        msg.y,
        msg.dir,
        msg.moving,
        msg.zone
      );
      const list = Array.from(this.players.values());
      this.minimapHud.setPlayers(list);
      if (zoneChanged) {
        this.sidebar.setPlayers(list);
        if (
          this.currentZone === "meeting_a" ||
          this.currentZone === "meeting_b"
        ) {
          void this.syncVoiceContext();
        }
      }
    });

    this.ws.on("player_updated", (msg) => {
      this.players.set(msg.player.user_id, msg.player);
      this.rtc.setPeerName(msg.player.user_id, msg.player.display_name);
      this.engine?.upsertPlayer(msg.player);
      const list = Array.from(this.players.values());
      this.sidebar.setPlayers(list);
      this.minimapHud.setPlayers(list);
      if (this.currentUser && msg.player.user_id === this.currentUser.id) {
        this.attendanceBar.setStatus(msg.player.work_status);
      }
      void this.refreshTeamToday();
      void this.syncVoiceContext();
    });

    this.ws.on("player_left", (msg) => {
      this.players.delete(msg.user_id);
      this.engine?.removePlayer(msg.user_id);
      const list = Array.from(this.players.values());
      this.sidebar.setPlayers(list);
      this.minimapHud.setPlayers(list);
      void this.syncVoiceContext();
    });

    this.ws.on("chat_message", (msg) => {
      this.sidebar.appendMessage(msg.message);
      if (this.currentUser && msg.message.user_id !== this.currentUser.id) {
        this.soundFx.playChatPing();
      }
    });

    this.ws.on("emote", (msg) => {
      this.engine?.triggerEmote(msg.user_id, msg.emote);
      if (this.currentUser && msg.user_id !== this.currentUser.id) {
        this.soundFx.playEmote();
      }
    });

    this.ws.on("rtc_signal", (msg) => {
      void this.rtc.handleSignal(msg.from_user_id, msg.signal);
    });

    this.ws.on("error", (msg) => {
      this.toast.show(msg.message || "เกิดข้อผิดพลาดจากเซิร์ฟเวอร์", "error");
    });
  }

  private async handleAttendanceAction(
    eventType: AttendanceEventType
  ): Promise<void> {
    try {
      const res = await api.postAttendanceEvent(eventType);
      this.currentSummary = res.attendance_today;
      this.attendanceBar.setSummary(res.attendance_today);

      if (this.currentUser) {
        this.engine?.triggerAttendanceEffect(this.currentUser.id, eventType);
      }

      if (eventType === "clock_in" || eventType === "lunch_end") {
        this.soundFx.playClockIn();
        this.toast.show(
          eventType === "clock_in"
            ? "ลงเวลาเข้างานเช้าเรียบร้อย!"
            : "เข้างานรอบบ่ายเรียบร้อย!",
          "success"
        );
      } else if (eventType === "lunch_start") {
        this.soundFx.playLunch();
        this.toast.show("บันทึกเวลาพักเที่ยงเรียบร้อย", "info");
      } else if (eventType === "clock_out") {
        this.soundFx.playClockOut();
        this.toast.show("ลงเวลาออกงานเรียบร้อย ขอบคุณที่ทำงานหนัก!", "success");
      }

      await this.refreshTeamToday();
    } catch (err) {
      this.toast.show(
        err instanceof Error ? err.message : "บันทึกเวลาไม่สำเร็จ",
        "error"
      );
    }
  }

  private handleStatusChange(status: WorkStatus): void {
    this.ws.send({ type: "set_status", work_status: status });
    this.attendanceBar.setStatus(status);
  }

  private async refreshTeamToday(): Promise<void> {
    try {
      const today = await api.getAttendanceToday();
      this.sidebar.setTeamSummaries(today.team_today);
    } catch {
      // non-critical background refresh
    }
  }

  private async refreshBotsStatus(seq: number): Promise<void> {
    try {
      const status = await api.getBotsStatus();
      if (seq !== this.sessionSeq) return;
      this.botsEnabled = status.enabled;
      this.botsCount = status.count;
      this.mediaDock.setBotsState(status.enabled, status.count);
    } catch {
      // ignore if bots endpoint not active yet
    }
  }

  private handleInteractSpot(spot: InteractableSpot): void {
    this.soundFx.playInteract();
    this.ws.send({ type: "emote", emote: spot.emote });

    if (spot.kind === "coffee") {
      this.toast.show("กำลังชงกาแฟหอม ๆ พักสายตาสักครู่", "info", 2400);
    } else if (spot.kind === "kiosk") {
      this.toast.show(
        "ตู้ลงเวลา WFH — กดเข้างาน/ออกงานที่แถบด้านบนได้เลย",
        "info",
        2600
      );
    } else if (spot.kind === "desk") {
      this.toast.show(`นั่งทำงานที่ ${spot.label} แล้ว`, "info", 2200);
    } else if (spot.kind === "meeting") {
      this.toast.show(`เข้าร่วม ${spot.label} แล้ว`, "info", 2200);
    } else if (spot.kind === "pingpong") {
      this.toast.show("มาดวลปิงปองคลายเครียดกัน!", "info", 2200);
    } else {
      this.toast.show(`พักผ่อนที่ ${spot.label}`, "info", 2200);
    }
  }

  private async syncVoiceContext(): Promise<void> {
    if (!this.currentUser) return;
    const isMeetingRoom =
      this.currentZone === "meeting_a" || this.currentZone === "meeting_b";
    const baseRoomId = isMeetingRoom ? this.currentZone : "proximity";
    const roomId = `${this.currentRoom.code}:${baseRoomId}`;

    const targetPeers = isMeetingRoom
      ? Array.from(this.players.values())
          .filter(
            (p) =>
              p.user_id !== this.currentUser?.id && p.zone === this.currentZone
          )
          .map((p) => p.user_id)
      : this.nearbyUserIds;

    await this.rtc.setVoiceContext(roomId, targetPeers);
  }

  private async switchRoom(res: RoomJoinResponse): Promise<void> {
    const token = getStoredToken();
    if (!token || !this.currentUser) return;

    this.currentRoom = {
      code: res.room.code,
      name: res.room.name,
      hasPasscode: res.room.has_passcode,
    };
    this.currentRoomToken = res.room_token;
    this.attendanceBar.setRoom(this.currentRoom);
    this.roomModal.setCurrentRoomCode(res.room.code);
    this.updateRoomQueryParam(res.room.code);

    this.nearbyUserIds = [];
    this.mediaDock.setNearbyCount(0);
    await this.rtc.setVoiceContext(`${res.room.code}:proximity`, []);

    this.players.clear();
    this.sidebar.setMessages([]);
    this.sidebar.setPlayers([]);
    this.minimapHud.setPlayers([]);

    this.ws.connect(token, res.room.code, this.currentRoomToken);
    this.soundFx.playZoneChange();
    this.toast.show(
      `เข้าสู่ห้อง ${res.room.name} (รหัส ${res.room.code}) แล้ว`,
      "success",
      2800
    );
  }

  private async copyInviteLink(): Promise<void> {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    if (this.currentRoom.code !== "MAIN") {
      url.searchParams.set("room", this.currentRoom.code);
    }
    const shareUrl = url.toString();

    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      const ta = document.createElement("textarea");
      ta.value = shareUrl;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      ta.remove();
    }

    this.soundFx.playToggle();
    if (copied) {
      this.toast.show(
        `คัดลอกลิงก์เชิญเข้าห้อง ${this.currentRoom.code} แล้ว!`,
        "success",
        2600
      );
    } else {
      this.toast.show(
        `รหัสห้องของคุณคือ ${this.currentRoom.code} (${shareUrl})`,
        "info",
        4000
      );
    }
  }

  private readRoomCodeFromUrl(): string | null {
    try {
      const raw = new URLSearchParams(window.location.search).get("room");
      if (!raw) return null;
      const cleaned = raw.trim().toUpperCase();
      return cleaned.length > 0 ? cleaned : null;
    } catch {
      return null;
    }
  }

  private updateRoomQueryParam(code: string): void {
    try {
      const url = new URL(window.location.href);
      if (code === "MAIN") {
        url.searchParams.delete("room");
      } else {
        url.searchParams.set("room", code);
      }
      window.history.replaceState({}, "", url.toString());
    } catch {
      // ignore
    }
  }

  private syncEngineInputEnabled(): void {
    const enabled =
      !this.chatInputFocused &&
      !this.historyOpen &&
      !this.authOpen &&
      !this.roomOpen;
    this.engine?.setInputEnabled(enabled);
  }

  private teardownSessionRuntime(): void {
    this.ws.disconnect();
    this.rtc.destroy();
    this.interactPrompt.setSpot(null);
    if (this.engine) {
      this.engine.destroy();
      this.engine = null;
    }
    this.players.clear();
  }

  private logout(): void {
    this.sessionSeq += 1;
    this.roomModal.close();
    this.teardownSessionRuntime();
    setStoredToken(null);
    this.currentUser = null;
    this.currentSummary = null;
    this.currentRoom = {
      code: "MAIN",
      name: "ออฟฟิศหลัก (Main Office)",
      hasPasscode: false,
    };
    this.currentRoomToken = null;
    this.attendanceBar.setUser(null);
    this.sidebar.setPlayers([]);
    this.sidebar.setMessages([]);
    this.minimapHud.setPlayers([]);
    this.openAuth();
  }
}

const app = new WorkSpaceApp();
void app.boot();
