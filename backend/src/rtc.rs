use axum::{extract::State, Json};
use chrono::Utc;
use jsonwebtoken::{encode, EncodingKey, Header};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::error::AppError;
use crate::models::{RtcConfigResponse, RtcTokenRequest, RtcTokenResponse};
use crate::state::AppState;

#[derive(Debug, Serialize, Deserialize)]
pub struct LiveKitVideoGrant {
    #[serde(rename = "roomJoin")]
    pub room_join: bool,
    pub room: String,
    #[serde(rename = "canPublish")]
    pub can_publish: bool,
    #[serde(rename = "canSubscribe")]
    pub can_subscribe: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LiveKitClaims {
    pub iss: String,
    pub sub: String,
    pub name: String,
    pub nbf: usize,
    pub exp: usize,
    pub video: LiveKitVideoGrant,
}

pub fn mint_livekit_token(
    api_key: &str,
    api_secret: &str,
    user_id: &str,
    display_name: &str,
    room: &str,
) -> Result<String, AppError> {
    let now = Utc::now().timestamp().max(0) as usize;
    let claims = LiveKitClaims {
        iss: api_key.to_string(),
        sub: user_id.to_string(),
        name: display_name.to_string(),
        nbf: now,
        exp: now + 6 * 3600,
        video: LiveKitVideoGrant {
            room_join: true,
            room: room.to_string(),
            can_publish: true,
            can_subscribe: true,
        },
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(api_secret.as_bytes()),
    )
    .map_err(|e| {
        tracing::error!("LiveKit JWT encode error: {e}");
        AppError::internal("Failed to mint LiveKit token")
    })
}

pub async fn get_config(
    State(state): State<AppState>,
    AuthUser(_user): AuthUser,
) -> Json<RtcConfigResponse> {
    if let Some((url, _, _)) = state.config.livekit_credentials() {
        Json(RtcConfigResponse {
            mode: "livekit",
            livekit_url: Some(url.to_string()),
        })
    } else {
        Json(RtcConfigResponse {
            mode: "webrtc_p2p",
            livekit_url: None,
        })
    }
}

pub async fn create_token(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<RtcTokenRequest>,
) -> Result<Json<RtcTokenResponse>, AppError> {
    let room = req.room.trim();
    if room.is_empty() {
        return Err(AppError::bad_request("room is required"));
    }

    if let Some((url, key, secret)) = state.config.livekit_credentials() {
        let token = mint_livekit_token(key, secret, &user.id, &user.display_name, room)?;
        Ok(Json(RtcTokenResponse {
            mode: "livekit",
            url: Some(url.to_string()),
            token: Some(token),
            room: room.to_string(),
        }))
    } else {
        Ok(Json(RtcTokenResponse {
            mode: "webrtc_p2p",
            url: None,
            token: None,
            room: room.to_string(),
        }))
    }
}
