use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{FromRequestParts, State},
    http::{header, request::Parts, StatusCode},
    Json,
};
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::attendance;
use crate::error::AppError;
use crate::models::{
    normalize_work_type, AuthResponse, LoginRequest, RegisterRequest, UpdateAvatarRequest, User,
};
use crate::state::AppState;

#[derive(Debug, Serialize, Deserialize)]
pub struct JwtClaims {
    pub sub: String,
    pub username: String,
    pub exp: usize,
}

pub fn hash_password(password: &str) -> Result<String, AppError> {
    let salt = SaltString::encode_b64(Uuid::new_v4().as_bytes()).map_err(|e| {
        tracing::error!("Salt generation error: {e}");
        AppError::internal("Failed to process password")
    })?;
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| {
            tracing::error!("Password hash error: {e}");
            AppError::internal("Failed to process password")
        })
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn mint_jwt(user: &User, secret: &str) -> Result<String, AppError> {
    let exp = (Utc::now() + Duration::days(7)).timestamp().max(0) as usize;
    let claims = JwtClaims {
        sub: user.id.clone(),
        username: user.username.clone(),
        exp,
    };
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| {
        tracing::error!("JWT encode error: {e}");
        AppError::internal("Failed to issue auth token")
    })
}

pub fn decode_jwt(token: &str, secret: &str) -> Result<JwtClaims, AppError> {
    decode::<JwtClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .map(|data| data.claims)
    .map_err(|_| AppError::unauthorized("Invalid or expired token"))
}

pub async fn load_user_by_id(state: &AppState, user_id: &str) -> Result<Option<User>, AppError> {
    let row = sqlx::query(
        r#"
        SELECT id, username, display_name, role, department, avatar_color, avatar_accessory, work_type
        FROM users
        WHERE id = ?
        "#,
    )
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?;

    Ok(row.map(|r| User {
        id: r.get("id"),
        username: r.get("username"),
        display_name: r.get("display_name"),
        role: r.get("role"),
        department: r.get("department"),
        avatar_color: r.get("avatar_color"),
        avatar_accessory: r.get("avatar_accessory"),
        work_type: normalize_work_type(r.try_get::<String, _>("work_type").ok().as_deref()),
    }))
}

pub async fn verify_jwt_and_load_user(state: &AppState, token: &str) -> Result<User, AppError> {
    let claims = decode_jwt(token, &state.config.jwt_secret)?;
    load_user_by_id(state, &claims.sub)
        .await?
        .ok_or_else(|| AppError::unauthorized("User account not found"))
}

pub struct AuthUser(pub User);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let auth_header = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| AppError::unauthorized("Missing Authorization header"))?;

        let token = auth_header
            .strip_prefix("Bearer ")
            .or_else(|| auth_header.strip_prefix("bearer "))
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .ok_or_else(|| AppError::unauthorized("Invalid Authorization header"))?;

        let user = verify_jwt_and_load_user(state, token).await?;
        Ok(AuthUser(user))
    }
}

pub async fn register(
    State(state): State<AppState>,
    Json(req): Json<RegisterRequest>,
) -> Result<(StatusCode, Json<AuthResponse>), AppError> {
    let username = req.username.trim().to_string();
    if username.len() < 2 || username.len() > 32 {
        return Err(AppError::bad_request(
            "Username must be between 2 and 32 characters",
        ));
    }
    if req.password.len() < 4 {
        return Err(AppError::bad_request(
            "Password must be at least 4 characters",
        ));
    }

    let existing = sqlx::query("SELECT id FROM users WHERE LOWER(username) = LOWER(?)")
        .bind(&username)
        .fetch_optional(&state.pool)
        .await?;
    if existing.is_some() {
        return Err(AppError::conflict("Username already exists"));
    }

    let display_name = req
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&username)
        .to_string();

    let department = req
        .department
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Engineering")
        .to_string();

    let avatar_color = req
        .avatar_color
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("#6366F1")
        .to_string();

    let avatar_accessory = req
        .avatar_accessory
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("none")
        .to_string();

    let work_type = normalize_work_type(req.work_type.as_deref());

    let user = User {
        id: Uuid::new_v4().to_string(),
        username,
        display_name,
        role: "member".to_string(),
        department,
        avatar_color,
        avatar_accessory,
        work_type,
    };

    let password_hash = hash_password(&req.password)?;
    let now = Utc::now().to_rfc3339();

    sqlx::query(
        r#"
        INSERT INTO users (id, username, display_name, password_hash, role, department, avatar_color, avatar_accessory, work_type, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&user.id)
    .bind(&user.username)
    .bind(&user.display_name)
    .bind(&password_hash)
    .bind(&user.role)
    .bind(&user.department)
    .bind(&user.avatar_color)
    .bind(&user.avatar_accessory)
    .bind(&user.work_type)
    .bind(&now)
    .execute(&state.pool)
    .await?;

    let token = mint_jwt(&user, &state.config.jwt_secret)?;
    Ok((StatusCode::CREATED, Json(AuthResponse { token, user })))
}

pub async fn login(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> Result<Json<AuthResponse>, AppError> {
    let username = req.username.trim();
    if username.is_empty() || req.password.is_empty() {
        return Err(AppError::bad_request("Username and password are required"));
    }

    let row = sqlx::query(
        r#"
        SELECT id, username, display_name, password_hash, role, department, avatar_color, avatar_accessory, work_type
        FROM users
        WHERE LOWER(username) = LOWER(?)
        "#,
    )
    .bind(username)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::unauthorized("Invalid username or password"))?;

    let password_hash: String = row.get("password_hash");
    if !verify_password(&req.password, &password_hash) {
        return Err(AppError::unauthorized("Invalid username or password"));
    }

    let user = User {
        id: row.get("id"),
        username: row.get("username"),
        display_name: row.get("display_name"),
        role: row.get("role"),
        department: row.get("department"),
        avatar_color: row.get("avatar_color"),
        avatar_accessory: row.get("avatar_accessory"),
        work_type: normalize_work_type(row.try_get::<String, _>("work_type").ok().as_deref()),
    };

    let token = mint_jwt(&user, &state.config.jwt_secret)?;
    Ok(Json(AuthResponse { token, user }))
}

pub async fn me(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<Value>, AppError> {
    let attendance_today = attendance::get_user_today_summary(&state, &user).await?;
    Ok(Json(json!({
        "user": user,
        "attendance_today": attendance_today
    })))
}

pub async fn update_avatar(
    State(state): State<AppState>,
    AuthUser(mut user): AuthUser,
    Json(req): Json<UpdateAvatarRequest>,
) -> Result<Json<Value>, AppError> {
    if let Some(dn) = req.display_name.as_deref().map(str::trim) {
        if dn.is_empty() {
            return Err(AppError::bad_request("display_name cannot be empty"));
        }
        user.display_name = dn.to_string();
    }
    if let Some(color) = req.avatar_color.as_deref().map(str::trim) {
        if !color.is_empty() {
            user.avatar_color = color.to_string();
        }
    }
    if let Some(acc) = req.avatar_accessory.as_deref().map(str::trim) {
        if !acc.is_empty() {
            user.avatar_accessory = acc.to_string();
        }
    }
    if let Some(dept) = req.department.as_deref().map(str::trim) {
        if !dept.is_empty() {
            user.department = dept.to_string();
        }
    }
    if let Some(wt) = req.work_type.as_deref().map(str::trim) {
        if !wt.is_empty() {
            user.work_type = normalize_work_type(Some(wt));
        }
    }

    sqlx::query(
        r#"
        UPDATE users
        SET display_name = ?, avatar_color = ?, avatar_accessory = ?, department = ?, work_type = ?
        WHERE id = ?
        "#,
    )
    .bind(&user.display_name)
    .bind(&user.avatar_color)
    .bind(&user.avatar_accessory)
    .bind(&user.department)
    .bind(&user.work_type)
    .bind(&user.id)
    .execute(&state.pool)
    .await?;

    state.update_online_profile(&user).await;

    Ok(Json(json!({ "user": user })))
}
