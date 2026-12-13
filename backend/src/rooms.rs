use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::auth::{self, AuthUser};
use crate::error::AppError;
use crate::models::{
    normalize_work_type, CreateRoomRequest, JoinRoomRequest, RoomJoinResponse, RoomSummary,
};
use crate::state::AppState;

pub const DEFAULT_ROOM_CODE: &str = "MAIN";
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

#[derive(Debug, Serialize, Deserialize)]
pub struct RoomAccessClaims {
    pub sub: String,
    pub room: String,
    pub kind: String,
    pub exp: usize,
}

#[derive(Debug, Clone)]
pub struct RoomRow {
    pub code: String,
    pub name: String,
    pub passcode_hash: Option<String>,
    pub created_by: Option<String>,
    pub is_public: bool,
    pub work_type: String,
    pub created_at: String,
}

pub fn normalize_room_code(raw: &str) -> Result<String, AppError> {
    let cleaned: String = raw
        .trim()
        .to_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if cleaned.len() < 3 || cleaned.len() > 16 {
        return Err(AppError::bad_request(
            "รหัสห้องต้องมี 3–16 ตัวอักษร (A-Z, 0-9, -, _)",
        ));
    }
    Ok(cleaned)
}

fn generate_random_code() -> String {
    let bytes = Uuid::new_v4();
    let raw = bytes.as_bytes();
    (0..6)
        .map(|i| {
            let idx = (raw[i] as usize) % CODE_ALPHABET.len();
            CODE_ALPHABET[idx] as char
        })
        .collect()
}

pub fn mint_room_token(user_id: &str, room_code: &str, secret: &str) -> Result<String, AppError> {
    let exp = (Utc::now() + Duration::days(1)).timestamp().max(0) as usize;
    let claims = RoomAccessClaims {
        sub: user_id.to_string(),
        room: room_code.to_string(),
        kind: "room_access".to_string(),
        exp,
    };
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|_| AppError::internal("Failed to issue room access token"))
}

pub fn verify_room_token(token: &str, user_id: &str, room_code: &str, secret: &str) -> bool {
    let Ok(data) = decode::<RoomAccessClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) else {
        return false;
    };
    data.claims.kind == "room_access"
        && data.claims.sub == user_id
        && data.claims.room == room_code
}

pub async fn fetch_room_row(pool: &SqlitePool, code: &str) -> Result<Option<RoomRow>, AppError> {
    let row = sqlx::query(
        r#"
        SELECT code, name, passcode_hash, created_by, is_public, work_type, created_at
        FROM rooms
        WHERE code = ?
        "#,
    )
    .bind(code)
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|r| RoomRow {
        code: r.get("code"),
        name: r.get("name"),
        passcode_hash: r.get("passcode_hash"),
        created_by: r.get("created_by"),
        is_public: r.get::<i64, _>("is_public") != 0,
        work_type: normalize_work_type(r.try_get::<String, _>("work_type").ok().as_deref()),
        created_at: r.get("created_at"),
    }))
}

fn to_summary(row: &RoomRow, online_count: usize) -> RoomSummary {
    RoomSummary {
        code: row.code.clone(),
        name: row.name.clone(),
        has_passcode: row.passcode_hash.is_some(),
        is_public: row.is_public,
        work_type: row.work_type.clone(),
        online_count,
        created_by: row.created_by.clone(),
        created_at: row.created_at.clone(),
    }
}

pub async fn list_rooms(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<Value>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT code, name, passcode_hash, created_by, is_public, work_type, created_at
        FROM rooms
        WHERE is_public = 1 OR created_by = ? OR code = 'MAIN'
        ORDER BY CASE WHEN code = 'MAIN' THEN 0 ELSE 1 END, created_at DESC
        "#,
    )
    .bind(&user.id)
    .fetch_all(&state.pool)
    .await?;

    let counts = state.room_online_counts().await;
    let rooms: Vec<RoomSummary> = rows
        .into_iter()
        .map(|r| {
            let row = RoomRow {
                code: r.get("code"),
                name: r.get("name"),
                passcode_hash: r.get("passcode_hash"),
                created_by: r.get("created_by"),
                is_public: r.get::<i64, _>("is_public") != 0,
                work_type: normalize_work_type(
                    r.try_get::<String, _>("work_type").ok().as_deref(),
                ),
                created_at: r.get("created_at"),
            };
            let online = *counts.get(&row.code).unwrap_or(&0);
            to_summary(&row, online)
        })
        .collect();

    Ok(Json(json!({ "rooms": rooms })))
}

pub async fn get_room(
    State(state): State<AppState>,
    AuthUser(_user): AuthUser,
    Path(raw_code): Path<String>,
) -> Result<Json<Value>, AppError> {
    let code = normalize_room_code(&raw_code)?;
    let row = fetch_room_row(&state.pool, &code)
        .await?
        .ok_or_else(|| AppError::new(StatusCode::NOT_FOUND, "ไม่พบห้องนี้"))?;
    let counts = state.room_online_counts().await;
    let online = *counts.get(&row.code).unwrap_or(&0);
    Ok(Json(json!({ "room": to_summary(&row, online) })))
}

pub async fn create_room(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<CreateRoomRequest>,
) -> Result<(StatusCode, Json<RoomJoinResponse>), AppError> {
    let name: String = req.name.trim().chars().take(60).collect();
    if name.len() < 2 {
        return Err(AppError::bad_request("ชื่อห้องต้องมีอย่างน้อย 2 ตัวอักษร"));
    }

    let code = match req.code.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => {
            let norm = normalize_room_code(custom)?;
            if fetch_room_row(&state.pool, &norm).await?.is_some() {
                return Err(AppError::conflict("รหัสห้องนี้ถูกใช้งานแล้ว กรุณาใช้รหัสอื่น"));
            }
            norm
        }
        None => {
            let mut candidate = generate_random_code();
            for _ in 0..8 {
                if fetch_room_row(&state.pool, &candidate).await?.is_none() {
                    break;
                }
                candidate = generate_random_code();
            }
            candidate
        }
    };

    let passcode_clean = req
        .passcode
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let passcode_hash = match passcode_clean {
        Some(pw) => {
            if pw.len() < 3 {
                return Err(AppError::bad_request(
                    "รหัสผ่านห้องต้องมีอย่างน้อย 3 ตัวอักษร (หรือเว้นว่างเพื่อเปิดสาธารณะ)",
                ));
            }
            Some(auth::hash_password(pw)?)
        }
        None => None,
    };

    let is_public = req.is_public.unwrap_or(true);
    let work_type = normalize_work_type(req.work_type.as_deref());
    let created_at = Utc::now().to_rfc3339();

    sqlx::query(
        r#"
        INSERT INTO rooms (code, name, passcode_hash, created_by, is_public, work_type, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&code)
    .bind(&name)
    .bind(&passcode_hash)
    .bind(&user.id)
    .bind(if is_public { 1 } else { 0 })
    .bind(&work_type)
    .bind(&created_at)
    .execute(&state.pool)
    .await?;

    let room_token = mint_room_token(&user.id, &code, &state.config.jwt_secret)?;
    let room = RoomSummary {
        code,
        name,
        has_passcode: passcode_hash.is_some(),
        is_public,
        work_type,
        online_count: 0,
        created_by: Some(user.id),
        created_at,
    };

    Ok((StatusCode::CREATED, Json(RoomJoinResponse { room, room_token })))
}

pub async fn join_room(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<JoinRoomRequest>,
) -> Result<Json<RoomJoinResponse>, AppError> {
    let code = normalize_room_code(&req.code)?;
    let row = fetch_room_row(&state.pool, &code)
        .await?
        .ok_or_else(|| AppError::new(StatusCode::NOT_FOUND, "ไม่พบรหัสห้องนี้ กรุณาตรวจสอบอีกครั้ง"))?;

    if let Some(hash) = &row.passcode_hash {
        let provided = req.passcode.as_deref().unwrap_or("").trim();
        if provided.is_empty() || !auth::verify_password(provided, hash) {
            return Err(AppError::new(
                StatusCode::FORBIDDEN,
                "รหัสผ่านห้องไม่ถูกต้อง",
            ));
        }
    }

    let room_token = mint_room_token(&user.id, &row.code, &state.config.jwt_secret)?;
    let counts = state.room_online_counts().await;
    let online = *counts.get(&row.code).unwrap_or(&0);

    Ok(Json(RoomJoinResponse {
        room: to_summary(&row, online),
        room_token,
    }))
}
