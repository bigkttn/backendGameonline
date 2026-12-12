pub mod ai_bots;
pub mod ai_nav;
pub mod attendance;
pub mod auth;
pub mod chat;
pub mod config;
pub mod db;
pub mod error;
pub mod models;
pub mod rooms;
pub mod rtc;
pub mod state;
pub mod ws;

use std::path::PathBuf;

use axum::{
    http::{header, HeaderValue, Method, StatusCode},
    routing::{get, patch, post},
    Json, Router,
};
use serde_json::{json, Value};
use tower_http::{
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

use crate::state::AppState;

pub async fn health() -> Json<Value> {
    Json(json!({
        "ok": true,
        "service": "workspace-town",
        "version": "0.1.0"
    }))
}

async fn api_not_found() -> (StatusCode, Json<Value>) {
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": "API endpoint not found" })),
    )
}

fn build_cors(cors_origin: &str) -> CorsLayer {
    let trimmed = cors_origin.trim();
    if trimmed.is_empty() || trimmed == "*" {
        return CorsLayer::permissive();
    }

    let origins: Vec<HeaderValue> = trimmed
        .split(',')
        .filter_map(|s| HeaderValue::from_str(s.trim()).ok())
        .collect();

    if origins.is_empty() {
        CorsLayer::permissive()
    } else {
        CorsLayer::new()
            .allow_origin(origins)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PATCH,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, header::ACCEPT])
            .allow_credentials(true)
            .expose_headers(Any)
    }
}

pub fn build_app(state: AppState) -> Router {
    let dist_dir = PathBuf::from(&state.config.frontend_dist);
    let index_file = dist_dir.join("index.html");
    let static_service = ServeDir::new(dist_dir).not_found_service(ServeFile::new(index_file));

    let cors = build_cors(&state.config.cors_origin);

    let api_router = Router::new()
        .route("/health", get(health))
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/me", get(auth::me))
        .route("/auth/avatar", patch(auth::update_avatar))
        .route("/attendance/event", post(attendance::record_event))
        .route("/attendance/today", get(attendance::get_today))
        .route("/attendance/history", get(attendance::get_history))
        .route("/attendance/export.csv", get(attendance::export_csv))
        .route("/chat/recent", get(chat::get_recent))
        .route("/rtc/config", get(rtc::get_config))
        .route("/rtc/token", post(rtc::create_token))
        .route("/bots/status", get(ai_bots::get_status))
        .route("/bots/toggle", post(ai_bots::toggle))
        .route("/rooms", get(rooms::list_rooms).post(rooms::create_room))
        .route("/rooms/join", post(rooms::join_room))
        .route("/rooms/{code}", get(rooms::get_room))
        .fallback(api_not_found);

    Router::new()
        .nest("/api", api_router)
        .route("/ws", get(ws::ws_handler))
        .fallback_service(static_service)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
