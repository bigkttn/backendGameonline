use std::time::Duration;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::Response,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::attendance;
use crate::auth;
use crate::chat;
use crate::error::AppError;
use crate::models::{
    normalize_work_type, ClientWsMessage, Direction, PlayerPresence, ServerWsMessage, User,
};
use crate::rooms::{self, DEFAULT_ROOM_CODE};
use crate::state::{AppState, PlayerSession};

#[derive(Debug, Deserialize)]
pub struct WsQuery {
    pub token: String,
    pub room: Option<String>,
    pub room_token: Option<String>,
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(q): Query<WsQuery>,
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    let user = auth::verify_jwt_and_load_user(&state, q.token.trim()).await?;

    let room_code = match q.room.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => rooms::normalize_room_code(raw)?,
        None => DEFAULT_ROOM_CODE.to_string(),
    };

    let room_row = rooms::fetch_room_row(&state.pool, &room_code)
        .await?
        .ok_or_else(|| AppError::new(axum::http::StatusCode::NOT_FOUND, "ไม่พบรหัสห้องนี้"))?;

    if room_row.passcode_hash.is_some() {
        let rt = q.room_token.as_deref().unwrap_or("").trim();
        if rt.is_empty()
            || !rooms::verify_room_token(rt, &user.id, &room_row.code, &state.config.jwt_secret)
        {
            return Err(AppError::new(
                axum::http::StatusCode::FORBIDDEN,
                "ต้องใส่รหัสผ่านห้องก่อนเข้าใช้งาน",
            ));
        }
    }

    let room_name = room_row.name;
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state, user, room_code, room_name)))
}

async fn handle_socket(
    socket: WebSocket,
    state: AppState,
    user: User,
    room_code: String,
    room_name: String,
) {
    let conn_id = Uuid::new_v4();
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<ServerWsMessage>();

    let today = attendance::bangkok_today();
    let today_events = attendance::fetch_user_events_for_date(&state.pool, &user.id, &today)
        .await
        .unwrap_or_default();
    let initial_status = attendance::attendance_status_for_spawn(&today_events);

    let spawn_player = PlayerPresence {
        user_id: user.id.clone(),
        username: user.username.clone(),
        display_name: user.display_name.clone(),
        department: user.department.clone(),
        avatar_color: user.avatar_color.clone(),
        avatar_accessory: user.avatar_accessory.clone(),
        work_type: user.work_type.clone(),
        x: 240.0,
        y: 840.0,
        dir: Direction::Down,
        moving: false,
        zone: "reception".to_string(),
        work_status: initial_status,
        mic_on: false,
        screen_sharing: false,
        voice_room: None,
    };

    let (players_snapshot, prev_room_if_moved, replaced_same_room) = {
        let mut guard = state.players.write().await;
        let prev = guard.insert(
            user.id.clone(),
            PlayerSession {
                conn_id,
                room_code: room_code.clone(),
                presence: spawn_player.clone(),
                tx: Some(tx.clone()),
            },
        );
        let prev_room = prev.as_ref().map(|p| p.room_code.clone());
        let replaced_same = prev_room.as_deref() == Some(room_code.as_str());
        let moved_from = prev_room.filter(|r| r != &room_code);
        let list: Vec<PlayerPresence> = guard
            .values()
            .filter(|s| s.room_code == room_code)
            .map(|s| s.presence.clone())
            .collect();
        (list, moved_from, replaced_same)
    };

    if let Some(old_room) = prev_room_if_moved {
        state
            .broadcast_room(
                &old_room,
                &ServerWsMessage::PlayerLeft {
                    user_id: user.id.clone(),
                },
                Some(&user.id),
            )
            .await;
    }

    let recent_chat = chat::fetch_recent_chat(&state.pool, &room_code, None, 50)
        .await
        .unwrap_or_default();

    let _ = tx.send(ServerWsMessage::Welcome {
        self_id: user.id.clone(),
        room_code: room_code.clone(),
        room_name,
        players: players_snapshot,
        recent_chat,
    });

    if replaced_same_room {
        state
            .broadcast_room(
                &room_code,
                &ServerWsMessage::PlayerUpdated {
                    player: spawn_player.clone(),
                },
                Some(&user.id),
            )
            .await;
    } else {
        state
            .broadcast_room(
                &room_code,
                &ServerWsMessage::PlayerJoined {
                    player: spawn_player.clone(),
                },
                Some(&user.id),
            )
            .await;
    }

    let send_task = tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(Duration::from_secs(25));
        ping_interval.tick().await;
        loop {
            tokio::select! {
                maybe_msg = rx.recv() => {
                    match maybe_msg {
                        Some(msg) => {
                            match serde_json::to_string(&msg) {
                                Ok(text) => {
                                    if ws_sender.send(Message::Text(text.into())).await.is_err() {
                                        break;
                                    }
                                }
                                Err(e) => {
                                    tracing::error!("Failed to serialize WS message: {e}");
                                }
                            }
                        }
                        None => break,
                    }
                }
                _ = ping_interval.tick() => {
                    if ws_sender.send(Message::Ping(Vec::new().into())).await.is_err() {
                        break;
                    }
                }
            }
        }
    });

    while let Some(Ok(frame)) = ws_receiver.next().await {
        match frame {
            Message::Text(text) => {
                let parsed: Result<ClientWsMessage, _> = serde_json::from_str(&text);
                match parsed {
                    Ok(client_msg) => {
                        handle_client_message(&state, &user.id, conn_id, &room_code, &tx, client_msg).await;
                    }
                    Err(e) => {
                        let _ = tx.send(ServerWsMessage::Error {
                            message: format!("Invalid message payload: {e}"),
                        });
                    }
                }
            }
            Message::Close(_) => break,
            Message::Ping(_) | Message::Pong(_) | Message::Binary(_) => {}
        }
    }

    // Disconnect cleanup: ONLY remove if conn_id matches this connection,
    // and NEVER auto clock_out the user (WFH disconnect protection!).
    let removed = {
        let mut guard = state.players.write().await;
        if let Some(existing) = guard.get(&user.id) {
            if existing.conn_id == conn_id {
                guard.remove(&user.id);
                true
            } else {
                false
            }
        } else {
            false
        }
    };

    if removed {
        state
            .broadcast_room(
                &room_code,
                &ServerWsMessage::PlayerLeft {
                    user_id: user.id.clone(),
                },
                Some(&user.id),
            )
            .await;
    }

    drop(tx);
    let _ = send_task.await;
}

async fn handle_client_message(
    state: &AppState,
    user_id: &str,
    conn_id: Uuid,
    room_code: &str,
    tx: &mpsc::UnboundedSender<ServerWsMessage>,
    msg: ClientWsMessage,
) {
    match msg {
        ClientWsMessage::Move {
            x,
            y,
            dir,
            moving,
            zone,
        } => {
            if !x.is_finite() || !y.is_finite() {
                return;
            }
            let updated = {
                let mut guard = state.players.write().await;
                if let Some(session) = guard.get_mut(user_id) {
                    if session.conn_id != conn_id || session.room_code != room_code {
                        false
                    } else {
                        session.presence.x = x;
                        session.presence.y = y;
                        session.presence.dir = dir;
                        session.presence.moving = moving;
                        session.presence.zone = zone.clone();
                        true
                    }
                } else {
                    false
                }
            };
            if updated {
                state
                    .broadcast_room(
                        room_code,
                        &ServerWsMessage::PlayerMoved {
                            user_id: user_id.to_string(),
                            x,
                            y,
                            dir,
                            moving,
                            zone,
                        },
                        Some(user_id),
                    )
                    .await;
            }
        }
        ClientWsMessage::SetStatus {
            work_status,
            work_type,
        } => {
            let normalized_wt = work_type
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| normalize_work_type(Some(s)));

            if let Some(ref wt) = normalized_wt {
                let _ = sqlx::query("UPDATE users SET work_type = ? WHERE id = ?")
                    .bind(wt)
                    .bind(user_id)
                    .execute(&state.pool)
                    .await;
            }

            let updated_player = {
                let mut guard = state.players.write().await;
                if let Some(session) = guard.get_mut(user_id) {
                    if session.conn_id == conn_id && session.room_code == room_code {
                        session.presence.work_status = work_status;
                        if let Some(ref wt) = normalized_wt {
                            session.presence.work_type = wt.clone();
                        }
                        Some(session.presence.clone())
                    } else {
                        None
                    }
                } else {
                    None
                }
            };

            if let Some(player) = updated_player {
                state
                    .broadcast_room(room_code, &ServerWsMessage::PlayerUpdated { player }, None)
                    .await;
            }
        }
        ClientWsMessage::Chat { zone, content } => {
            let trimmed = content.trim();
            if trimmed.is_empty() {
                return;
            }
            let content_safe: String = trimmed.chars().take(1000).collect();
            let zone_clean = {
                let z = zone.trim();
                if z.is_empty() {
                    "global".to_string()
                } else {
                    z.to_string()
                }
            };

            let (username, display_name) = {
                let guard = state.players.read().await;
                guard
                    .get(user_id)
                    .map(|s| {
                        (
                            s.presence.username.clone(),
                            s.presence.display_name.clone(),
                        )
                    })
                    .unwrap_or_else(|| ("unknown".to_string(), "Unknown".to_string()))
            };

            match chat::save_chat_message(
                &state.pool,
                room_code,
                user_id,
                &display_name,
                &zone_clean,
                &content_safe,
            )
            .await
            {
                Ok(saved) => {
                    state
                        .broadcast_room(room_code, &ServerWsMessage::ChatMessage { message: saved }, None)
                        .await;
                    if room_code == DEFAULT_ROOM_CODE {
                        state
                            .bot_manager
                            .maybe_reply_to_human_chat(
                                state,
                                user_id,
                                &username,
                                &display_name,
                                &zone_clean,
                                &content_safe,
                            )
                            .await;
                    }
                }
                Err(_) => {
                    let _ = tx.send(ServerWsMessage::Error {
                        message: "Failed to save chat message".to_string(),
                    });
                }
            }
        }
        ClientWsMessage::Emote { emote } => {
            let trimmed = emote.trim();
            if trimmed.is_empty() {
                return;
            }
            state
                .broadcast_room(
                    room_code,
                    &ServerWsMessage::Emote {
                        user_id: user_id.to_string(),
                        emote: trimmed.to_string(),
                    },
                    None,
                )
                .await;
        }
        ClientWsMessage::MediaState {
            mic_on,
            screen_sharing,
            voice_room,
        } => {
            let updated_player = {
                let mut guard = state.players.write().await;
                if let Some(session) = guard.get_mut(user_id) {
                    if session.conn_id == conn_id && session.room_code == room_code {
                        session.presence.mic_on = mic_on;
                        session.presence.screen_sharing = screen_sharing;
                        session.presence.voice_room = voice_room;
                        Some(session.presence.clone())
                    } else {
                        None
                    }
                } else {
                    None
                }
            };

            if let Some(player) = updated_player {
                state
                    .broadcast_room(room_code, &ServerWsMessage::PlayerUpdated { player }, None)
                    .await;
            }
        }
        ClientWsMessage::RtcSignal { to_user_id, signal } => {
            let target = to_user_id.trim();
            if target.is_empty() || target == user_id {
                return;
            }
            let _ = state
                .send_to_user_in_room(
                    room_code,
                    target,
                    ServerWsMessage::RtcSignal {
                        from_user_id: user_id.to_string(),
                        signal,
                    },
                )
                .await;
        }
    }
}
