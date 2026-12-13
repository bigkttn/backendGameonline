use std::collections::HashMap;
use std::sync::Arc;

use sqlx::SqlitePool;
use tokio::sync::{mpsc, RwLock};
use uuid::Uuid;

use crate::ai_bots::BotManager;
use crate::config::Config;
use crate::models::{PlayerPresence, ServerWsMessage};

#[derive(Debug, Clone)]
pub struct PlayerSession {
    pub conn_id: Uuid,
    pub room_code: String,
    pub presence: PlayerPresence,
    pub tx: Option<mpsc::UnboundedSender<ServerWsMessage>>,
}

impl PlayerSession {
    pub fn bot(presence: PlayerPresence) -> Self {
        Self {
            conn_id: Uuid::new_v4(),
            room_code: crate::rooms::DEFAULT_ROOM_CODE.to_string(),
            presence,
            tx: None,
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: Arc<Config>,
    pub players: Arc<RwLock<HashMap<String, PlayerSession>>>,
    pub bot_manager: Arc<BotManager>,
}

impl AppState {
    pub fn new(pool: SqlitePool, config: Config) -> Self {
        Self {
            pool,
            config: Arc::new(config),
            players: Arc::new(RwLock::new(HashMap::new())),
            bot_manager: Arc::new(BotManager::new()),
        }
    }

    pub async fn broadcast(&self, msg: &ServerWsMessage, exclude_user_id: Option<&str>) {
        self.broadcast_room(crate::rooms::DEFAULT_ROOM_CODE, msg, exclude_user_id)
            .await;
    }

    pub async fn broadcast_room(
        &self,
        room_code: &str,
        msg: &ServerWsMessage,
        exclude_user_id: Option<&str>,
    ) {
        let guard = self.players.read().await;
        for (uid, session) in guard.iter() {
            if session.room_code != room_code {
                continue;
            }
            if exclude_user_id == Some(uid.as_str()) {
                continue;
            }
            if let Some(tx) = &session.tx {
                let _ = tx.send(msg.clone());
            }
        }
    }

    pub async fn send_to_user(&self, user_id: &str, msg: ServerWsMessage) -> bool {
        let guard = self.players.read().await;
        if let Some(session) = guard.get(user_id) {
            if let Some(tx) = &session.tx {
                return tx.send(msg).is_ok();
            }
        }
        false
    }

    pub async fn send_to_user_in_room(
        &self,
        room_code: &str,
        user_id: &str,
        msg: ServerWsMessage,
    ) -> bool {
        let guard = self.players.read().await;
        if let Some(session) = guard.get(user_id) {
            if session.room_code == room_code {
                if let Some(tx) = &session.tx {
                    return tx.send(msg).is_ok();
                }
            }
        }
        false
    }

    pub async fn room_online_counts(&self) -> HashMap<String, usize> {
        let guard = self.players.read().await;
        let mut counts = HashMap::new();
        for session in guard.values() {
            *counts.entry(session.room_code.clone()).or_insert(0) += 1;
        }
        counts
    }

    pub async fn update_online_work_status_and_type(
        &self,
        user_id: &str,
        status: crate::models::WorkStatus,
        work_type: Option<&str>,
    ) {
        let updated = {
            let mut guard = self.players.write().await;
            if let Some(session) = guard.get_mut(user_id) {
                session.presence.work_status = status;
                if let Some(wt) = work_type {
                    session.presence.work_type = wt.to_string();
                }
                Some((session.room_code.clone(), session.presence.clone()))
            } else {
                None
            }
        };

        if let Some((room_code, player)) = updated {
            self.broadcast_room(&room_code, &ServerWsMessage::PlayerUpdated { player }, None)
                .await;
        }
    }

    pub async fn update_online_work_status(&self, user_id: &str, status: crate::models::WorkStatus) {
        self.update_online_work_status_and_type(user_id, status, None)
            .await;
    }

    pub async fn update_online_profile(&self, user: &crate::models::User) {
        let updated = {
            let mut guard = self.players.write().await;
            if let Some(session) = guard.get_mut(&user.id) {
                session.presence.display_name = user.display_name.clone();
                session.presence.department = user.department.clone();
                session.presence.avatar_color = user.avatar_color.clone();
                session.presence.avatar_accessory = user.avatar_accessory.clone();
                session.presence.work_type = user.work_type.clone();
                Some((session.room_code.clone(), session.presence.clone()))
            } else {
                None
            }
        };

        if let Some((room_code, player)) = updated {
            self.broadcast_room(&room_code, &ServerWsMessage::PlayerUpdated { player }, None)
                .await;
        }
    }

    pub async fn online_statuses_map(&self) -> HashMap<String, crate::models::WorkStatus> {
        let guard = self.players.read().await;
        guard
            .iter()
            .map(|(uid, s)| (uid.clone(), s.presence.work_status))
            .collect()
    }
}
