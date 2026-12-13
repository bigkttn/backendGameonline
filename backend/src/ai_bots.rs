use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use axum::{extract::State, Json};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::ai_nav::{zone_at, OfficeNavGrid};
use crate::auth::AuthUser;
use crate::chat;
use crate::error::AppError;
use crate::models::{Direction, PlayerPresence, ServerWsMessage, WorkStatus};
use crate::state::AppState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum BotFsmState {
    WorkingAtDesk,
    GettingCoffee,
    InMeeting,
    RoamingLounge,
    GreetingPlayer,
}

impl BotFsmState {
    pub fn as_str(&self) -> &'static str {
        match self {
            BotFsmState::WorkingAtDesk => "WorkingAtDesk",
            BotFsmState::GettingCoffee => "GettingCoffee",
            BotFsmState::InMeeting => "InMeeting",
            BotFsmState::RoamingLounge => "RoamingLounge",
            BotFsmState::GreetingPlayer => "GreetingPlayer",
        }
    }

    pub fn work_status(&self) -> WorkStatus {
        match self {
            BotFsmState::WorkingAtDesk | BotFsmState::GreetingPlayer => WorkStatus::Working,
            BotFsmState::GettingCoffee | BotFsmState::RoamingLounge => WorkStatus::Lunch,
            BotFsmState::InMeeting => WorkStatus::Meeting,
        }
    }

    pub fn min_hold_secs(&self) -> f64 {
        match self {
            BotFsmState::GreetingPlayer => 2.5,
            _ => 6.0,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct BotProfile {
    pub id: &'static str,
    pub username: &'static str,
    pub display_name: &'static str,
    pub department: &'static str,
    pub work_type: &'static str,
    pub avatar_color: &'static str,
    pub avatar_accessory: &'static str,
    pub desk_pos: (f64, f64),
    pub desk_dir: Direction,
}

pub const BOT_PROFILES: &[BotProfile] = &[
    BotProfile {
        id: "bot_ploy",
        username: "bot_ploy",
        display_name: "พลอย",
        department: "Design",
        work_type: "design",
        avatar_color: "#EC4899",
        avatar_accessory: "glasses",
        desk_pos: (228.0, 228.0),
        desk_dir: Direction::Up,
    },
    BotProfile {
        id: "bot_beam",
        username: "bot_beam",
        display_name: "บีม",
        department: "Dev",
        work_type: "dev",
        avatar_color: "#0EA5E9",
        avatar_accessory: "headphones",
        desk_pos: (228.0, 372.0),
        desk_dir: Direction::Up,
    },
    BotProfile {
        id: "bot_keng",
        username: "bot_keng",
        display_name: "เก่ง",
        department: "PM",
        work_type: "meeting",
        avatar_color: "#8B5CF6",
        avatar_accessory: "cap",
        desk_pos: (636.0, 228.0),
        desk_dir: Direction::Up,
    },
    BotProfile {
        id: "bot_fah",
        username: "bot_fah",
        display_name: "ฟ้า",
        department: "Ops",
        work_type: "ops",
        avatar_color: "#F59E0B",
        avatar_accessory: "coffee",
        desk_pos: (636.0, 548.0),
        desk_dir: Direction::Up,
    },
];

pub const COFFEE_SPOTS: &[(f64, f64)] = &[(1380.0, 760.0), (1460.0, 760.0)];
pub const MEETING_SPOTS: &[(f64, f64)] = &[
    (1150.0, 170.0),
    (1280.0, 240.0),
    (1160.0, 475.0),
    (1288.0, 550.0),
];
pub const LOUNGE_SPOTS: &[(f64, f64)] = &[
    (820.0, 786.0),
    (758.0, 888.0),
    (960.0, 820.0),
    (1150.0, 786.0),
];

const GREET_ENTER_RADIUS: f64 = 150.0;
const GREET_EXIT_RADIUS: f64 = 230.0;
const GREET_COOLDOWN_SECS: f64 = 35.0;
const BOT_MOVE_SPEED: f64 = 112.0;
const STUCK_CHECK_SECS: f64 = 2.0;
const STUCK_MIN_PROGRESS_PX: f64 = 16.0;
const CHAT_REPLY_COOLDOWN_SECS: f64 = 8.0;

#[derive(Debug, Clone)]
pub struct BotAgent {
    pub profile: BotProfile,
    pub state: BotFsmState,
    pub return_state: BotFsmState,
    pub queued_transition: Option<BotFsmState>,
    pub state_elapsed_secs: f64,
    pub greet_cooldown_secs: f64,
    pub dwell_elapsed_secs: f64,
    pub dwell_target_secs: f64,
    pub emote_timer_secs: f64,
    pub x: f64,
    pub y: f64,
    pub dir: Direction,
    pub moving: bool,
    pub zone: String,
    pub goal_pos: (f64, f64),
    pub waypoints: Vec<(f64, f64)>,
    pub stuck_timer_secs: f64,
    pub stuck_anchor: (f64, f64),
    pub repath_attempts: u8,
    pub rng_state: u64,
    pub schedule_step: usize,
}

#[derive(Debug, Default)]
pub struct BotStepOutput {
    pub moved: bool,
    pub status_changed: bool,
    pub emote: Option<String>,
}

impl BotAgent {
    pub fn new(profile: BotProfile, index: usize, nav: &OfficeNavGrid) -> Self {
        let initial_state = match index % 4 {
            0 => BotFsmState::WorkingAtDesk,
            1 => BotFsmState::WorkingAtDesk,
            2 => BotFsmState::InMeeting,
            _ => BotFsmState::RoamingLounge,
        };

        let mut agent = Self {
            profile,
            state: initial_state,
            return_state: BotFsmState::WorkingAtDesk,
            queued_transition: None,
            state_elapsed_secs: 0.0,
            greet_cooldown_secs: 5.0 + (index as f64) * 3.0,
            dwell_elapsed_secs: 0.0,
            dwell_target_secs: 14.0 + (index as f64) * 3.0,
            emote_timer_secs: 8.0 + (index as f64) * 2.0,
            x: profile.desk_pos.0,
            y: profile.desk_pos.1,
            dir: profile.desk_dir,
            moving: false,
            zone: zone_at(profile.desk_pos.0, profile.desk_pos.1).to_string(),
            goal_pos: profile.desk_pos,
            waypoints: Vec::new(),
            stuck_timer_secs: 0.0,
            stuck_anchor: profile.desk_pos,
            repath_attempts: 0,
            rng_state: 0x517C_C1B7_2722_0A95
                ^ (index as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15),
            schedule_step: index,
        };
        agent.enter_state(initial_state, &[], nav);
        agent
    }

    fn next_rand(&mut self) -> u64 {
        let mut x = self.rng_state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng_state = x;
        x
    }

    pub fn to_presence(&self) -> PlayerPresence {
        PlayerPresence {
            user_id: self.profile.id.to_string(),
            username: self.profile.username.to_string(),
            display_name: self.profile.display_name.to_string(),
            department: self.profile.department.to_string(),
            avatar_color: self.profile.avatar_color.to_string(),
            avatar_accessory: self.profile.avatar_accessory.to_string(),
            work_type: self.profile.work_type.to_string(),
            x: self.x,
            y: self.y,
            dir: self.dir,
            moving: self.moving,
            zone: self.zone.clone(),
            work_status: self.state.work_status(),
            mic_on: false,
            screen_sharing: false,
            voice_room: None,
        }
    }

    pub fn to_bot_info(&self) -> BotInfo {
        BotInfo {
            user_id: self.profile.id.to_string(),
            display_name: self.profile.display_name.to_string(),
            department: self.profile.department.to_string(),
            state: self.state.as_str().to_string(),
            zone: self.zone.clone(),
            x: (self.x * 10.0).round() / 10.0,
            y: (self.y * 10.0).round() / 10.0,
        }
    }

    fn target_for_state(&mut self, state: BotFsmState) -> (f64, f64) {
        let r = self.next_rand() as usize;
        match state {
            BotFsmState::WorkingAtDesk => self.profile.desk_pos,
            BotFsmState::GettingCoffee => COFFEE_SPOTS[r % COFFEE_SPOTS.len()],
            BotFsmState::InMeeting => MEETING_SPOTS[r % MEETING_SPOTS.len()],
            BotFsmState::RoamingLounge => LOUNGE_SPOTS[r % LOUNGE_SPOTS.len()],
            BotFsmState::GreetingPlayer => (self.x, self.y),
        }
    }

    fn pick_next_activity(&mut self) -> BotFsmState {
        self.schedule_step = self.schedule_step.wrapping_add(1);
        match self.schedule_step % 5 {
            0 | 2 => BotFsmState::WorkingAtDesk,
            1 => BotFsmState::GettingCoffee,
            3 => BotFsmState::InMeeting,
            _ => BotFsmState::RoamingLounge,
        }
    }

    /// Exit hook — must NEVER trigger or recurse into another transition.
    fn exit_state(&mut self, _old: BotFsmState) {
        self.moving = false;
    }

    /// Enter hook — sets target, computes A* path, and never calls transitions recursively.
    fn enter_state(&mut self, next: BotFsmState, humans: &[(f64, f64)], nav: &OfficeNavGrid) {
        self.state_elapsed_secs = 0.0;
        self.dwell_elapsed_secs = 0.0;
        self.repath_attempts = 0;
        self.stuck_timer_secs = 0.0;
        self.stuck_anchor = (self.x, self.y);
        self.dwell_target_secs = 12.0 + ((self.next_rand() % 11) as f64);

        if next == BotFsmState::GreetingPlayer {
            self.waypoints.clear();
            self.moving = false;
            self.greet_cooldown_secs = GREET_COOLDOWN_SECS;
            if let Some(&(hx, hy)) = humans.first() {
                self.dir = direction_toward(self.x, self.y, hx, hy);
            }
            return;
        }

        let goal = self.target_for_state(next);
        self.goal_pos = goal;
        self.waypoints = nav
            .find_world_path(self.x, self.y, goal.0, goal.1)
            .unwrap_or_default();
    }

    /// Layered AI tick: Perceive -> FSM Decide -> Apply Queued Transition -> Steer with Stuck Guard.
    pub fn step(
        &mut self,
        dt: f64,
        human_positions: &[(f64, f64)],
        nav: &OfficeNavGrid,
    ) -> BotStepOutput {
        let mut out = BotStepOutput::default();
        let prev_status = self.state.work_status();
        let prev_moving = self.moving;

        self.state_elapsed_secs += dt;
        if self.greet_cooldown_secs > 0.0 {
            self.greet_cooldown_secs = (self.greet_cooldown_secs - dt).max(0.0);
        }
        if self.emote_timer_secs > 0.0 {
            self.emote_timer_secs = (self.emote_timer_secs - dt).max(0.0);
        }

        // 1. PERCEIVE nearest human
        let nearest_human = human_positions
            .iter()
            .map(|&(hx, hy)| {
                let d = ((hx - self.x).powi(2) + (hy - self.y).powi(2)).sqrt();
                (hx, hy, d)
            })
            .min_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal));

        // 2. FSM DECIDE (queue transitions only; respect minimum hold times & hysteresis)
        let hold_satisfied = self.state_elapsed_secs >= self.state.min_hold_secs();
        if hold_satisfied && self.queued_transition.is_none() {
            match self.state {
                BotFsmState::GreetingPlayer => {
                    let should_leave = match nearest_human {
                        Some((_, _, d)) => d >= GREET_EXIT_RADIUS || self.state_elapsed_secs >= 5.0,
                        None => true,
                    };
                    if should_leave {
                        self.queued_transition = Some(self.return_state);
                    }
                }
                _ => {
                    if let Some((_, _, d)) = nearest_human {
                        if d <= GREET_ENTER_RADIUS && self.greet_cooldown_secs <= 0.0 {
                            self.return_state = self.state;
                            self.queued_transition = Some(BotFsmState::GreetingPlayer);
                        }
                    }
                    if self.queued_transition.is_none()
                        && self.waypoints.is_empty()
                        && self.dwell_elapsed_secs >= self.dwell_target_secs
                    {
                        let next = self.pick_next_activity();
                        self.queued_transition = Some(next);
                    }
                }
            }
        }

        // 3. APPLY QUEUED TRANSITION after update/decide (never inside enter/exit)
        if let Some(next_state) = self.queued_transition.take() {
            let old_state = self.state;
            self.exit_state(old_state);
            self.state = next_state;
            let ordered_humans: Vec<(f64, f64)> = nearest_human
                .map(|(hx, hy, _)| vec![(hx, hy)])
                .unwrap_or_default();
            self.enter_state(next_state, &ordered_humans, nav);

            if next_state == BotFsmState::GreetingPlayer {
                out.emote = Some("wave".to_string());
            }
        }

        // 4. STEER WITH STUCK GUARD
        if self.state == BotFsmState::GreetingPlayer {
            self.moving = false;
            if let Some((hx, hy, _)) = nearest_human {
                self.dir = direction_toward(self.x, self.y, hx, hy);
            }
        } else if !self.waypoints.is_empty() {
            let mut remaining = BOT_MOVE_SPEED * dt;
            while remaining > 0.0 && !self.waypoints.is_empty() {
                let (wx, wy) = self.waypoints[0];
                let dx = wx - self.x;
                let dy = wy - self.y;
                let dist = (dx * dx + dy * dy).sqrt();
                if dist <= 1e-4 {
                    self.waypoints.remove(0);
                    continue;
                }
                self.dir = direction_toward(self.x, self.y, wx, wy);
                if dist <= remaining {
                    self.x = wx;
                    self.y = wy;
                    remaining -= dist;
                    self.waypoints.remove(0);
                } else {
                    self.x += (dx / dist) * remaining;
                    self.y += (dy / dist) * remaining;
                    remaining = 0.0;
                }
            }

            self.moving = !self.waypoints.is_empty();
            self.zone = zone_at(self.x, self.y).to_string();
            out.moved = true;

            if !self.moving {
                // Reached final waypoint: orient nicely
                if self.state == BotFsmState::WorkingAtDesk {
                    self.dir = self.profile.desk_dir;
                }
            } else {
                // Stuck guard check
                self.stuck_timer_secs += dt;
                if self.stuck_timer_secs >= STUCK_CHECK_SECS {
                    let moved_px = ((self.x - self.stuck_anchor.0).powi(2)
                        + (self.y - self.stuck_anchor.1).powi(2))
                    .sqrt();
                    self.stuck_timer_secs = 0.0;
                    self.stuck_anchor = (self.x, self.y);

                    if moved_px < STUCK_MIN_PROGRESS_PX {
                        self.repath_attempts = self.repath_attempts.saturating_add(1);
                        if self.repath_attempts <= 2 {
                            if let Some(new_path) =
                                nav.find_world_path(self.x, self.y, self.goal_pos.0, self.goal_pos.1)
                            {
                                self.waypoints = new_path;
                            } else {
                                self.waypoints.clear();
                            }
                        } else {
                            let fresh = self.pick_next_activity();
                            self.queued_transition = Some(fresh);
                            self.waypoints.clear();
                            self.repath_attempts = 0;
                        }
                    } else {
                        self.repath_attempts = 0;
                    }
                }
            }
        } else {
            self.moving = false;
            if prev_moving {
                out.moved = true;
            }
            self.dwell_elapsed_secs += dt;
            if self.emote_timer_secs <= 0.0 {
                self.emote_timer_secs = 14.0 + ((self.next_rand() % 10) as f64);
                out.emote = Some(match self.state {
                    BotFsmState::WorkingAtDesk => "idea".to_string(),
                    BotFsmState::GettingCoffee => "coffee".to_string(),
                    BotFsmState::InMeeting => "clap".to_string(),
                    BotFsmState::RoamingLounge => "wave".to_string(),
                    BotFsmState::GreetingPlayer => "wave".to_string(),
                });
            }
        }

        if self.state.work_status() != prev_status {
            out.status_changed = true;
        }

        out
    }
}

fn direction_toward(ax: f64, ay: f64, bx: f64, by: f64) -> Direction {
    let dx = bx - ax;
    let dy = by - ay;
    if dx.abs() >= dy.abs() {
        if dx >= 0.0 {
            Direction::Right
        } else {
            Direction::Left
        }
    } else if dy >= 0.0 {
        Direction::Down
    } else {
        Direction::Up
    }
}

pub fn is_bot_id_or_username(id: &str, username: &str) -> bool {
    id.starts_with("bot_") || username.starts_with("bot_")
}

#[derive(Debug, Clone, Serialize)]
pub struct BotInfo {
    pub user_id: String,
    pub display_name: String,
    pub department: String,
    pub state: String,
    pub zone: String,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BotStatusResponse {
    pub enabled: bool,
    pub count: usize,
    pub bots: Vec<BotInfo>,
}

#[derive(Debug, Deserialize)]
pub struct ToggleBotsRequest {
    pub enabled: bool,
    pub count: Option<usize>,
}

struct BotInner {
    enabled: bool,
    desired_count: usize,
    agents: Vec<BotAgent>,
    nav: OfficeNavGrid,
    last_chat_reply_at: Option<Instant>,
    chat_reply_cursor: usize,
}

pub struct BotManager {
    inner: Mutex<BotInner>,
    ticker_started: AtomicBool,
}

impl Default for BotManager {
    fn default() -> Self {
        Self::new()
    }
}

impl BotManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(BotInner {
                enabled: false,
                desired_count: 0,
                agents: Vec::new(),
                nav: OfficeNavGrid::new(),
                last_chat_reply_at: None,
                chat_reply_cursor: 0,
            }),
            ticker_started: AtomicBool::new(false),
        }
    }

    pub async fn status(&self) -> BotStatusResponse {
        let guard = self.inner.lock().await;
        BotStatusResponse {
            enabled: guard.enabled,
            count: guard.agents.len(),
            bots: guard.agents.iter().map(BotAgent::to_bot_info).collect(),
        }
    }

    pub async fn set_enabled(
        &self,
        state: &AppState,
        enabled: bool,
        count: Option<usize>,
    ) -> Result<BotStatusResponse, AppError> {
        let target_count = if enabled {
            count.unwrap_or(BOT_PROFILES.len()).min(BOT_PROFILES.len())
        } else {
            0
        };

        if enabled && target_count > 0 {
            ensure_bot_users_in_db(&state.pool, target_count).await?;
        }

        let (joined, left, response) = {
            let mut guard = self.inner.lock().await;
            guard.enabled = enabled && target_count > 0;
            guard.desired_count = target_count;

            let existing_map: HashMap<String, BotAgent> = guard
                .agents
                .drain(..)
                .map(|a| (a.profile.id.to_string(), a))
                .collect();

            let mut next_agents = Vec::with_capacity(target_count);
            let mut newly_joined = Vec::new();

            for (idx, profile) in BOT_PROFILES.iter().take(target_count).enumerate() {
                if let Some(existing) = existing_map.get(profile.id) {
                    next_agents.push(existing.clone());
                } else {
                    let agent = BotAgent::new(*profile, idx, &guard.nav);
                    newly_joined.push(agent.to_presence());
                    next_agents.push(agent);
                }
            }

            let mut removed_ids = Vec::new();
            for (old_id, _) in existing_map {
                if !next_agents.iter().any(|a| a.profile.id == old_id) {
                    removed_ids.push(old_id);
                }
            }

            guard.agents = next_agents;
            let resp = BotStatusResponse {
                enabled: guard.enabled,
                count: guard.agents.len(),
                bots: guard.agents.iter().map(BotAgent::to_bot_info).collect(),
            };
            (newly_joined, removed_ids, resp)
        };

        // Sync online presence map + broadcast join/leave
        if !left.is_empty() {
            {
                let mut players = state.players.write().await;
                for uid in &left {
                    players.remove(uid);
                }
            }
            for uid in left {
                state
                    .broadcast(&ServerWsMessage::PlayerLeft { user_id: uid }, None)
                    .await;
            }
        }

        if !joined.is_empty() {
            {
                let mut players = state.players.write().await;
                for p in &joined {
                    players.insert(p.user_id.clone(), crate::state::PlayerSession::bot(p.clone()));
                }
            }
            for p in joined {
                state
                    .broadcast(&ServerWsMessage::PlayerJoined { player: p }, None)
                    .await;
            }
        }

        if response.enabled {
            self.ensure_ticker_running(state.clone());
        }

        Ok(response)
    }

    fn ensure_ticker_running(&self, state: AppState) {
        if self
            .ticker_started
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            tokio::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_millis(100));
                loop {
                    interval.tick().await;
                    tick_bots(&state, 0.1).await;
                }
            });
        }
    }

    pub async fn maybe_reply_to_human_chat(
        &self,
        state: &AppState,
        sender_id: &str,
        sender_username: &str,
        sender_name: &str,
        zone: &str,
        content: &str,
    ) {
        if is_bot_id_or_username(sender_id, sender_username) {
            return;
        }

        let chosen_bot = {
            let mut guard = self.inner.lock().await;
            if !guard.enabled || guard.agents.is_empty() {
                return;
            }
            if let Some(last) = guard.last_chat_reply_at {
                if last.elapsed().as_secs_f64() < CHAT_REPLY_COOLDOWN_SECS {
                    return;
                }
            }
            let idx = guard.chat_reply_cursor % guard.agents.len();
            guard.chat_reply_cursor = guard.chat_reply_cursor.wrapping_add(1);
            guard.last_chat_reply_at = Some(Instant::now());
            guard.agents[idx].profile
        };

        let reply_text = pick_thai_reply(chosen_bot.display_name, sender_name, content);
        if let Ok(saved) = chat::save_chat_message(
            &state.pool,
            crate::rooms::DEFAULT_ROOM_CODE,
            chosen_bot.id,
            chosen_bot.display_name,
            zone,
            &reply_text,
        )
        .await
        {
            state
                .broadcast(&ServerWsMessage::ChatMessage { message: saved }, None)
                .await;
        }
    }
}

fn pick_thai_reply(bot_name: &str, sender_name: &str, content: &str) -> String {
    let lower = content.to_lowercase();
    if lower.contains("กาแฟ") || lower.contains("coffee") || lower.contains("พัก") {
        format!("กำลังชงกาแฟอยู่พอดีเลยครับคุณ{sender_name} แวะมาที่โซนคาเฟ่ได้นะ!")
    } else if lower.contains("ประชุม") || lower.contains("meeting") || lower.contains("standup") {
        format!("รับทราบครับคุณ{sender_name} เดี๋ยว{bot_name}ตามเข้าไปห้องประชุมครับ")
    } else if lower.contains("สวัสดี") || lower.contains("hello") || lower.contains("hi") || lower.contains("ดีจ้า") {
        format!("สวัสดีครับคุณ{sender_name}! วันนี้ลุยงานกันเต็มที่เลยนะครับ")
    } else {
        format!("รับทราบครับคุณ{sender_name} ({bot_name}กำลังช่วยดูงานอยู่นะครับ)")
    }
}

async fn ensure_bot_users_in_db(pool: &sqlx::SqlitePool, count: usize) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    for profile in BOT_PROFILES.iter().take(count) {
        // Remove any legacy pre-Phase-2 bot row that claimed the same username under a random UUID
        sqlx::query("DELETE FROM users WHERE username = ? AND id != ?")
            .bind(profile.username)
            .bind(profile.id)
            .execute(pool)
            .await?;

        sqlx::query(
            r#"
            INSERT INTO users (id, username, display_name, password_hash, role, department, avatar_color, avatar_accessory, work_type, created_at)
            VALUES (?, ?, ?, '!bot_no_login!', 'ai_coworker', ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                display_name = excluded.display_name,
                department = excluded.department,
                avatar_color = excluded.avatar_color,
                avatar_accessory = excluded.avatar_accessory,
                work_type = excluded.work_type
            "#,
        )
        .bind(profile.id)
        .bind(profile.username)
        .bind(profile.display_name)
        .bind(profile.department)
        .bind(profile.avatar_color)
        .bind(profile.avatar_accessory)
        .bind(profile.work_type)
        .bind(&now)
        .execute(pool)
        .await?;
    }
    Ok(())
}

async fn tick_bots(state: &AppState, dt: f64) {
    let human_positions: Vec<(f64, f64)> = {
        let guard = state.players.read().await;
        guard
            .values()
            .filter(|s| {
                s.room_code == crate::rooms::DEFAULT_ROOM_CODE
                    && !is_bot_id_or_username(&s.presence.user_id, &s.presence.username)
            })
            .map(|s| (s.presence.x, s.presence.y))
            .collect()
    };

    let mut moved_msgs = Vec::new();
    let mut updated_presences = Vec::new();
    let mut emote_msgs = Vec::new();

    {
        let mut guard = state.bot_manager.inner.lock().await;
        if !guard.enabled || guard.agents.is_empty() {
            return;
        }
        let BotInner { agents, nav, .. } = &mut *guard;
        for agent in agents.iter_mut() {
            let step_out = agent.step(dt, &human_positions, nav);
            if step_out.status_changed {
                updated_presences.push(agent.to_presence());
            } else if step_out.moved {
                moved_msgs.push(ServerWsMessage::PlayerMoved {
                    user_id: agent.profile.id.to_string(),
                    x: agent.x,
                    y: agent.y,
                    dir: agent.dir,
                    moving: agent.moving,
                    zone: agent.zone.clone(),
                });
            }
            if let Some(emote) = step_out.emote {
                emote_msgs.push(ServerWsMessage::Emote {
                    user_id: agent.profile.id.to_string(),
                    emote,
                });
            }
        }
    }

    if moved_msgs.is_empty() && updated_presences.is_empty() && emote_msgs.is_empty() {
        return;
    }

    // Update bot presences inside state.players
    {
        let mut players = state.players.write().await;
        for msg in &moved_msgs {
            if let ServerWsMessage::PlayerMoved {
                user_id,
                x,
                y,
                dir,
                moving,
                zone,
            } = msg
            {
                if let Some(sess) = players.get_mut(user_id) {
                    sess.presence.x = *x;
                    sess.presence.y = *y;
                    sess.presence.dir = *dir;
                    sess.presence.moving = *moving;
                    sess.presence.zone = zone.clone();
                }
            }
        }
        for p in &updated_presences {
            if let Some(sess) = players.get_mut(&p.user_id) {
                sess.presence = p.clone();
            }
        }
    }

    for msg in moved_msgs {
        state.broadcast(&msg, None).await;
    }
    for player in updated_presences {
        state
            .broadcast(&ServerWsMessage::PlayerUpdated { player }, None)
            .await;
    }
    for msg in emote_msgs {
        state.broadcast(&msg, None).await;
    }
}

pub async fn get_status(
    State(state): State<AppState>,
    AuthUser(_user): AuthUser,
) -> Json<BotStatusResponse> {
    Json(state.bot_manager.status().await)
}

pub async fn toggle(
    State(state): State<AppState>,
    AuthUser(_user): AuthUser,
    Json(req): Json<ToggleBotsRequest>,
) -> Result<Json<BotStatusResponse>, AppError> {
    let resp = state
        .bot_manager
        .set_enabled(&state, req.enabled, req.count)
        .await?;
    Ok(Json(resp))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai_nav::collides_at;
    use crate::ai_nav::PLAYER_RADIUS;

    #[test]
    fn unit_bot_station_coordinates_are_walkable() {
        for p in BOT_PROFILES {
            assert!(
                !collides_at(p.desk_pos.0, p.desk_pos.1, PLAYER_RADIUS),
                "desk for {} at {:?} must be walkable",
                p.id,
                p.desk_pos
            );
        }
        for &(x, y) in COFFEE_SPOTS.iter().chain(MEETING_SPOTS).chain(LOUNGE_SPOTS) {
            assert!(
                !collides_at(x, y, PLAYER_RADIUS),
                "station ({x}, {y}) must be walkable"
            );
        }
    }

    #[test]
    fn unit_fsm_no_flicker_hold_time_and_hysteresis() {
        let nav = OfficeNavGrid::new();
        let mut bot = BotAgent::new(BOT_PROFILES[0], 0, &nav);
        assert_eq!(bot.state, BotFsmState::WorkingAtDesk);
        bot.greet_cooldown_secs = 0.0;

        // Human walks right next to bot (100px <= 150px) BEFORE 6s normal hold time -> must NOT flicker
        let near_human = vec![(bot.x + 100.0, bot.y)];
        for _ in 0..30 {
            bot.step(0.1, &near_human, &nav); // 3.0s elapsed
        }
        assert_eq!(
            bot.state,
            BotFsmState::WorkingAtDesk,
            "FSM must hold normal state >= 6.0s"
        );

        // Advance past 6.0s -> enters GreetingPlayer
        for _ in 0..35 {
            bot.step(0.1, &near_human, &nav); // total 6.5s
        }
        assert_eq!(bot.state, BotFsmState::GreetingPlayer);

        // Human immediately steps to 190px (between 150 and 230 hysteresis band) -> must remain GreetingPlayer!
        let mid_human = vec![(bot.x + 190.0, bot.y)];
        for _ in 0..20 {
            bot.step(0.1, &mid_human, &nav); // 2.0s < 2.5s min hold
        }
        assert_eq!(
            bot.state,
            BotFsmState::GreetingPlayer,
            "GreetingPlayer must hold >= 2.5s and respect 230px hysteresis"
        );

        // Even at 2.6s while at 190px (< 230px), still stays GreetingPlayer until >= 230px or timeout
        for _ in 0..6 {
            bot.step(0.1, &mid_human, &nav); // 2.6s
        }
        assert_eq!(bot.state, BotFsmState::GreetingPlayer);

        // Human leaves beyond 230px -> cleanly transitions back to WorkingAtDesk
        let far_human = vec![(bot.x + 250.0, bot.y)];
        bot.step(0.1, &far_human, &nav);
        assert_eq!(bot.state, BotFsmState::WorkingAtDesk);
    }
}
