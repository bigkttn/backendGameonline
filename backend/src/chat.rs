use axum::{
    extract::{Query, State},
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Row, SqlitePool};

use crate::auth::AuthUser;
use crate::error::AppError;
use crate::models::ChatMessage;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct RecentChatQuery {
    pub zone: Option<String>,
    pub room: Option<String>,
    pub limit: Option<i64>,
}

pub async fn save_chat_message(
    pool: &SqlitePool,
    room_code: &str,
    user_id: &str,
    display_name: &str,
    zone: &str,
    content: &str,
) -> Result<ChatMessage, AppError> {
    let created_at = Utc::now().to_rfc3339();
    let res = sqlx::query(
        r#"
        INSERT INTO chat_messages (user_id, display_name, zone, room_code, content, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(user_id)
    .bind(display_name)
    .bind(zone)
    .bind(room_code)
    .bind(content)
    .bind(&created_at)
    .execute(pool)
    .await?;

    Ok(ChatMessage {
        id: res.last_insert_rowid(),
        user_id: user_id.to_string(),
        display_name: display_name.to_string(),
        zone: zone.to_string(),
        content: content.to_string(),
        created_at,
    })
}

pub async fn fetch_recent_chat(
    pool: &SqlitePool,
    room_code: &str,
    zone: Option<&str>,
    limit: i64,
) -> Result<Vec<ChatMessage>, AppError> {
    let limit = limit.clamp(1, 200);
    let rows = match zone.map(str::trim).filter(|z| !z.is_empty() && *z != "all") {
        Some(z) => {
            sqlx::query(
                r#"
                SELECT id, user_id, display_name, zone, content, created_at
                FROM chat_messages
                WHERE room_code = ? AND zone = ?
                ORDER BY id DESC
                LIMIT ?
                "#,
            )
            .bind(room_code)
            .bind(z)
            .bind(limit)
            .fetch_all(pool)
            .await?
        }
        None => {
            sqlx::query(
                r#"
                SELECT id, user_id, display_name, zone, content, created_at
                FROM chat_messages
                WHERE room_code = ?
                ORDER BY id DESC
                LIMIT ?
                "#,
            )
            .bind(room_code)
            .bind(limit)
            .fetch_all(pool)
            .await?
        }
    };

    let mut messages: Vec<ChatMessage> = rows
        .into_iter()
        .map(|r| ChatMessage {
            id: r.get("id"),
            user_id: r.get("user_id"),
            display_name: r.get("display_name"),
            zone: r.get("zone"),
            content: r.get("content"),
            created_at: r.get("created_at"),
        })
        .collect();

    messages.reverse();
    Ok(messages)
}

pub async fn get_recent(
    State(state): State<AppState>,
    AuthUser(_user): AuthUser,
    Query(q): Query<RecentChatQuery>,
) -> Result<Json<Value>, AppError> {
    let room_code = q
        .room
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_uppercase())
        .unwrap_or_else(|| crate::rooms::DEFAULT_ROOM_CODE.to_string());
    let zone = q.zone.as_deref().unwrap_or("global");
    let limit = q.limit.unwrap_or(50);
    let messages = fetch_recent_chat(&state.pool, &room_code, Some(zone), limit).await?;
    Ok(Json(json!({ "messages": messages })))
}
