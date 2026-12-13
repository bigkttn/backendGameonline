export type Direction = "up" | "down" | "left" | "right";

export type WorkStatus =
  | "offline"
  | "working"
  | "lunch"
  | "meeting"
  | "away"
  | "clocked_out";

export type AttendanceEventType =
  | "clock_in"
  | "lunch_start"
  | "lunch_end"
  | "clock_out";

export type ZoneId =
  | "reception"
  | "work_zone"
  | "meeting_a"
  | "meeting_b"
  | "lounge";

export type EmoteId = "wave" | "coffee" | "check" | "idea" | "clap";

export type WorkType =
  | "dev"
  | "design"
  | "meeting"
  | "ops"
  | "support"
  | "admin"
  | "general";

export type AvatarAccessory =
  | "none"
  | "glasses"
  | "headphones"
  | "cap"
  | "coffee"
  | "crown"
  | "cat_ears"
  | "vr_headset"
  | "wizard_hat"
  | "halo"
  | "sunglasses"
  | "backpack";

export type InteractableKind =
  | "desk"
  | "coffee"
  | "kiosk"
  | "meeting"
  | "sofa"
  | "pingpong";

export interface InteractableSpot {
  id: string;
  kind: InteractableKind;
  label: string;
  actionLabel: string;
  seatX: number;
  seatY: number;
  facing: Direction;
  emote: EmoteId;
}

export interface BotInfo {
  user_id: string;
  display_name: string;
  department: string;
  state: string;
  zone: string;
  x: number;
  y: number;
}

export interface BotStatusResponse {
  enabled: boolean;
  count: number;
  bots: BotInfo[];
}

export interface User {
  id: string;
  username: string;
  display_name: string;
  role: string;
  department: string;
  work_type?: string;
  avatar_color: string;
  avatar_accessory: string;
}

export interface AttendanceEvent {
  id: number;
  user_id: string;
  display_name?: string;
  event_type: AttendanceEventType;
  work_type?: string;
  work_date: string;
  occurred_at: string;
  note: string | null;
}

export interface DailySummary {
  user_id: string;
  display_name: string;
  department: string;
  work_type?: string;
  work_date: string;
  clock_in_at: string | null;
  lunch_start_at: string | null;
  lunch_end_at: string | null;
  clock_out_at: string | null;
  morning_minutes: number;
  afternoon_minutes: number;
  lunch_minutes: number;
  total_work_minutes: number;
  current_status: WorkStatus;
  allowed_actions: AttendanceEventType[];
}

export interface PlayerPresence {
  user_id: string;
  username: string;
  display_name: string;
  department: string;
  work_type?: string;
  avatar_color: string;
  avatar_accessory: string;
  x: number;
  y: number;
  dir: Direction;
  moving: boolean;
  zone: string;
  work_status: WorkStatus;
  mic_on: boolean;
  screen_sharing: boolean;
  voice_room: string | null;
}

export interface ChatMessage {
  id: number;
  user_id: string;
  display_name: string;
  zone: string;
  content: string;
  created_at: string;
}

export type ClientWsMessage =
  | {
      type: "move";
      x: number;
      y: number;
      dir: Direction;
      moving: boolean;
      zone: string;
    }
  | {
      type: "set_status";
      work_status: WorkStatus;
      work_type?: string;
    }
  | {
      type: "chat";
      zone: string;
      content: string;
    }
  | {
      type: "emote";
      emote: string;
    }
  | {
      type: "media_state";
      mic_on: boolean;
      screen_sharing: boolean;
      voice_room: string | null;
    }
  | {
      type: "rtc_signal";
      to_user_id: string;
      signal: unknown;
    };

export type ServerWsMessage =
  | {
      type: "welcome";
      self_id: string;
      room_code?: string;
      room_name?: string;
      players: PlayerPresence[];
      recent_chat: ChatMessage[];
    }
  | {
      type: "player_joined";
      player: PlayerPresence;
    }
  | {
      type: "player_moved";
      user_id: string;
      x: number;
      y: number;
      dir: Direction;
      moving: boolean;
      zone: string;
    }
  | {
      type: "player_updated";
      player: PlayerPresence;
    }
  | {
      type: "player_left";
      user_id: string;
    }
  | {
      type: "chat_message";
      message: ChatMessage;
    }
  | {
      type: "emote";
      user_id: string;
      emote: string;
    }
  | {
      type: "rtc_signal";
      from_user_id: string;
      signal: unknown;
    }
  | {
      type: "error";
      message: string;
    };

export interface RtcConfigResponse {
  mode: "livekit" | "webrtc_p2p";
  livekit_url: string | null;
}

export interface RtcTokenResponse {
  mode: "livekit" | "webrtc_p2p";
  url: string | null;
  token: string | null;
  room: string;
}

export interface RoomSummary {
  code: string;
  name: string;
  work_type?: string;
  has_passcode: boolean;
  is_public: boolean;
  online_count: number;
  created_by: string | null;
  created_at: string;
}

export interface RoomJoinResponse {
  room: RoomSummary;
  room_token: string;
}

export interface OfficeCallbacks {
  onMove(
    x: number,
    y: number,
    dir: Direction,
    moving: boolean,
    zone: string
  ): void;
  onZoneChange(zoneId: string, zoneLabel: string): void;
  onPlayerClick(userId: string): void;
  onProximityChange(nearbyUserIds: string[]): void;
  onInteractableChange?(spot: InteractableSpot | null): void;
  onInteract?(spot: InteractableSpot): void;
}

export interface IOfficeEngine {
  init(
    container: HTMLElement,
    selfPlayer: PlayerPresence,
    callbacks: OfficeCallbacks
  ): Promise<void>;
  setPlayers(players: PlayerPresence[]): void;
  upsertPlayer(player: PlayerPresence): void;
  updatePlayerPosition(
    userId: string,
    x: number,
    y: number,
    dir: Direction,
    moving: boolean,
    zone: string
  ): void;
  removePlayer(userId: string): void;
  triggerEmote(userId: string, emote: string): void;
  triggerAttendanceEffect(userId: string, eventType: string): void;
  focusOnPlayer(userId: string): void;
  teleportToZone(zoneId: string): void;
  setInputEnabled(enabled: boolean): void;
  setReducedMotion(enabled: boolean): void;
  setVirtualMoveVector(vx: number, vy: number): void;
  triggerInteract(): void;
  destroy(): void;
}
