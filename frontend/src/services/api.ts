import type {
  AttendanceEvent,
  AttendanceEventType,
  BotStatusResponse,
  ChatMessage,
  DailySummary,
  RoomJoinResponse,
  RoomSummary,
  RtcConfigResponse,
  RtcTokenResponse,
  User,
} from "../types/protocol";

const TOKEN_STORAGE_KEY = "workspace_town_jwt";
const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) || "")
  .trim()
  .replace(/\/+$/, "");

export function apiUrl(path: string): string {
  return API_BASE ? `${API_BASE}${path}` : path;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  requireAuth = true
): Promise<T> {
  const headers = new Headers(options.headers);
  if (
    options.body !== undefined &&
    typeof options.body === "string" &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  if (requireAuth) {
    const token = getStoredToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  const res = await fetch(apiUrl(path), { ...options, headers });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : typeof data === "object" &&
            data !== null &&
            "message" in data &&
            typeof (data as { message?: unknown }).message === "string"
          ? (data as { message: string }).message
          : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status);
  }

  return data as T;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface MeResponse {
  user: User;
  attendance_today: DailySummary;
}

export interface AttendanceEventResponse {
  event: AttendanceEvent;
  attendance_today: DailySummary;
}

export interface AttendanceTodayResponse {
  my_today: DailySummary;
  team_today: DailySummary[];
}

export interface AttendanceHistoryResponse {
  summaries: DailySummary[];
  events: AttendanceEvent[];
}

export const api = {
  async register(payload: {
    username: string;
    display_name: string;
    password: string;
    department?: string;
    work_type?: string;
    avatar_color?: string;
    avatar_accessory?: string;
  }): Promise<AuthResponse> {
    return request<AuthResponse>(
      "/api/auth/register",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      false
    );
  },

  async login(payload: {
    username: string;
    password: string;
  }): Promise<AuthResponse> {
    return request<AuthResponse>(
      "/api/auth/login",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      false
    );
  },

  async me(): Promise<MeResponse> {
    return request<MeResponse>("/api/auth/me");
  },

  async updateAvatar(payload: {
    display_name?: string;
    avatar_color?: string;
    avatar_accessory?: string;
    department?: string;
    work_type?: string;
  }): Promise<{ user: User }> {
    return request<{ user: User }>("/api/auth/avatar", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async postAttendanceEvent(
    event_type: AttendanceEventType,
    note?: string,
    work_type?: string
  ): Promise<AttendanceEventResponse> {
    return request<AttendanceEventResponse>("/api/attendance/event", {
      method: "POST",
      body: JSON.stringify({ event_type, note, work_type }),
    });
  },

  async getAttendanceToday(): Promise<AttendanceTodayResponse> {
    return request<AttendanceTodayResponse>("/api/attendance/today");
  },

  async getAttendanceHistory(params: {
    from: string;
    to: string;
    scope: "me" | "team";
  }): Promise<AttendanceHistoryResponse> {
    const qs = new URLSearchParams({
      from: params.from,
      to: params.to,
      scope: params.scope,
    });
    return request<AttendanceHistoryResponse>(
      `/api/attendance/history?${qs.toString()}`
    );
  },

  async downloadAttendanceCsv(params: {
    from: string;
    to: string;
    scope: "me" | "team";
  }): Promise<void> {
    const qs = new URLSearchParams({
      from: params.from,
      to: params.to,
      scope: params.scope,
    });
    const token = getStoredToken();
    const res = await fetch(apiUrl(`/api/attendance/export.csv?${qs.toString()}`), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new ApiError(`Export failed (${res.status})`, res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `attendance_${params.scope}_${params.from}_${params.to}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },

  async getRecentChat(zone = "global", limit = 50): Promise<{
    messages: ChatMessage[];
  }> {
    const qs = new URLSearchParams({
      zone,
      limit: String(limit),
    });
    return request<{ messages: ChatMessage[] }>(
      `/api/chat/recent?${qs.toString()}`
    );
  },

  async getRtcConfig(): Promise<RtcConfigResponse> {
    return request<RtcConfigResponse>("/api/rtc/config");
  },

  async getRtcToken(room: string): Promise<RtcTokenResponse> {
    return request<RtcTokenResponse>("/api/rtc/token", {
      method: "POST",
      body: JSON.stringify({ room }),
    });
  },

  async getBotsStatus(): Promise<BotStatusResponse> {
    return request<BotStatusResponse>("/api/bots/status");
  },

  async toggleBots(
    enabled: boolean,
    count?: number
  ): Promise<BotStatusResponse> {
    return request<BotStatusResponse>("/api/bots/toggle", {
      method: "POST",
      body: JSON.stringify(
        count === undefined ? { enabled } : { enabled, count }
      ),
    });
  },

  async listRooms(): Promise<{ rooms: RoomSummary[] }> {
    return request<{ rooms: RoomSummary[] }>("/api/rooms");
  },

  async getRoom(code: string): Promise<{ room: RoomSummary }> {
    return request<{ room: RoomSummary }>(
      `/api/rooms/${encodeURIComponent(code)}`
    );
  },

  async createRoom(payload: {
    name: string;
    code?: string;
    passcode?: string;
    is_public?: boolean;
    work_type?: string;
  }): Promise<RoomJoinResponse> {
    return request<RoomJoinResponse>("/api/rooms", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async joinRoom(code: string, passcode?: string): Promise<RoomJoinResponse> {
    return request<RoomJoinResponse>("/api/rooms/join", {
      method: "POST",
      body: JSON.stringify({ code, passcode }),
    });
  },
};
