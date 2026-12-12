use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Up,
    Down,
    Left,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkStatus {
    Offline,
    Working,
    Lunch,
    Meeting,
    Away,
    ClockedOut,
}

impl WorkStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            WorkStatus::Offline => "offline",
            WorkStatus::Working => "working",
            WorkStatus::Lunch => "lunch",
            WorkStatus::Meeting => "meeting",
            WorkStatus::Away => "away",
            WorkStatus::ClockedOut => "clocked_out",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AttendanceEventType {
    ClockIn,
    LunchStart,
    LunchEnd,
    ClockOut,
}

impl AttendanceEventType {
    pub fn as_str(&self) -> &'static str {
        match self {
            AttendanceEventType::ClockIn => "clock_in",
            AttendanceEventType::LunchStart => "lunch_start",
            AttendanceEventType::LunchEnd => "lunch_end",
            AttendanceEventType::ClockOut => "clock_out",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "clock_in" => Some(Self::ClockIn),
            "lunch_start" => Some(Self::LunchStart),
            "lunch_end" => Some(Self::LunchEnd),
            "clock_out" => Some(Self::ClockOut),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub role: String,
    pub department: String,
    pub avatar_color: String,
    pub avatar_accessory: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttendanceEvent {
    pub id: i64,
    pub user_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    pub event_type: AttendanceEventType,
    pub work_date: String,
    pub occurred_at: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailySummary {
    pub user_id: String,
    pub display_name: String,
    pub department: String,
    pub work_date: String,
    pub clock_in_at: Option<String>,
    pub lunch_start_at: Option<String>,
    pub lunch_end_at: Option<String>,
    pub clock_out_at: Option<String>,
    pub morning_minutes: i64,
    pub afternoon_minutes: i64,
    pub lunch_minutes: i64,
    pub total_work_minutes: i64,
    pub current_status: WorkStatus,
    pub allowed_actions: Vec<AttendanceEventType>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerPresence {
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub department: String,
    pub avatar_color: String,
    pub avatar_accessory: String,
    pub x: f64,
    pub y: f64,
    pub dir: Direction,
    pub moving: bool,
    pub zone: String,
    pub work_status: WorkStatus,
    pub mic_on: bool,
    pub screen_sharing: bool,
    pub voice_room: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: i64,
    pub user_id: String,
    pub display_name: String,
    pub zone: String,
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientWsMessage {
    Move {
        x: f64,
        y: f64,
        dir: Direction,
        moving: bool,
        zone: String,
    },
    SetStatus {
        work_status: WorkStatus,
    },
    Chat {
        zone: String,
        content: String,
    },
    Emote {
        emote: String,
    },
    MediaState {
        mic_on: bool,
        screen_sharing: bool,
        voice_room: Option<String>,
    },
    RtcSignal {
        to_user_id: String,
        signal: Value,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerWsMessage {
    Welcome {
        self_id: String,
        room_code: String,
        room_name: String,
        players: Vec<PlayerPresence>,
        recent_chat: Vec<ChatMessage>,
    },
    PlayerJoined {
        player: PlayerPresence,
    },
    PlayerMoved {
        user_id: String,
        x: f64,
        y: f64,
        dir: Direction,
        moving: bool,
        zone: String,
    },
    PlayerUpdated {
        player: PlayerPresence,
    },
    PlayerLeft {
        user_id: String,
    },
    ChatMessage {
        message: ChatMessage,
    },
    Emote {
        user_id: String,
        emote: String,
    },
    RtcSignal {
        from_user_id: String,
        signal: Value,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub username: String,
    pub display_name: Option<String>,
    pub password: String,
    pub department: Option<String>,
    pub avatar_color: Option<String>,
    pub avatar_accessory: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct AuthResponse {
    pub token: String,
    pub user: User,
}

#[derive(Debug, Deserialize)]
pub struct UpdateAvatarRequest {
    pub display_name: Option<String>,
    pub avatar_color: Option<String>,
    pub avatar_accessory: Option<String>,
    pub department: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RecordAttendanceRequest {
    pub event_type: AttendanceEventType,
    pub note: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct RtcConfigResponse {
    pub mode: &'static str,
    pub livekit_url: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RtcTokenRequest {
    pub room: String,
}

#[derive(Debug, Serialize)]
pub struct RtcTokenResponse {
    pub mode: &'static str,
    pub url: Option<String>,
    pub token: Option<String>,
    pub room: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomSummary {
    pub code: String,
    pub name: String,
    pub has_passcode: bool,
    pub is_public: bool,
    pub online_count: usize,
    pub created_by: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateRoomRequest {
    pub name: String,
    pub code: Option<String>,
    pub passcode: Option<String>,
    pub is_public: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct JoinRoomRequest {
    pub code: String,
    pub passcode: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct RoomJoinResponse {
    pub room: RoomSummary,
    pub room_token: String,
}
