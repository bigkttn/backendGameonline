use std::net::SocketAddr;

use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use chrono::{TimeZone, Utc};
use futures_util::{SinkExt, StreamExt};
use http_body_util::BodyExt;
use jsonwebtoken::{decode, DecodingKey, Validation};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tower::ServiceExt;

use workspace_town_backend::{
    attendance::{bangkok_date_for, compute_daily_summary, validate_transition},
    build_app,
    config::Config,
    db,
    models::{AttendanceEvent, AttendanceEventType, User, WorkStatus},
    rtc::LiveKitClaims,
    state::AppState,
};

fn test_config(livekit: bool) -> Config {
    Config {
        port: 0,
        database_url: "sqlite::memory:".to_string(),
        jwt_secret: "test-jwt-secret-123456".to_string(),
        frontend_dist: "../frontend/dist".to_string(),
        cors_origin: "*".to_string(),
        livekit_url: if livekit {
            Some("wss://livekit.example.com".to_string())
        } else {
            None
        },
        livekit_api_key: if livekit {
            Some("lk_key_123".to_string())
        } else {
            None
        },
        livekit_api_secret: if livekit {
            Some("lk_secret_super_secret_123456".to_string())
        } else {
            None
        },
        ai_bots_enabled: false,
    }
}

async fn setup_state(livekit: bool) -> AppState {
    let pool = db::init_pool("sqlite::memory:")
        .await
        .expect("in-memory sqlite init");
    AppState::new(pool, test_config(livekit))
}

async fn json_response(app: &axum::Router, req: Request<Body>) -> (StatusCode, Value) {
    let res = app.clone().oneshot(req).await.expect("oneshot request");
    let status = res.status();
    let bytes = res
        .into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes();
    let val: Value = serde_json::from_slice(&bytes).expect("valid json response");
    (status, val)
}

async fn register_user(
    app: &axum::Router,
    username: &str,
    display_name: &str,
    department: &str,
) -> (String, Value) {
    let req = Request::builder()
        .method("POST")
        .uri("/api/auth/register")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "username": username,
                "display_name": display_name,
                "password": "password123",
                "department": department,
                "avatar_color": "#6366F1",
                "avatar_accessory": "glasses"
            })
            .to_string(),
        ))
        .unwrap();
    let (status, body) = json_response(app, req).await;
    assert_eq!(status, StatusCode::CREATED, "register body={body}");
    let token = body["token"].as_str().unwrap().to_string();
    (token, body["user"].clone())
}

#[test]
fn unit_bangkok_work_date_rollover() {
    let before_midnight_bkk = Utc.with_ymd_and_hms(2026, 12, 12, 16, 59, 59).unwrap();
    let after_midnight_bkk = Utc.with_ymd_and_hms(2026, 12, 12, 17, 0, 0).unwrap();
    assert_eq!(bangkok_date_for(before_midnight_bkk), "2026-12-12");
    assert_eq!(bangkok_date_for(after_midnight_bkk), "2026-12-13");
}

#[test]
fn unit_attendance_minute_math_and_transitions() {
    let user = User {
        id: "u1".to_string(),
        username: "alice".to_string(),
        display_name: "Alice".to_string(),
        role: "member".to_string(),
        department: "Engineering".to_string(),
        avatar_color: "#6366F1".to_string(),
        avatar_accessory: "none".to_string(),
        work_type: "dev".to_string(),
    };

    let empty: Vec<AttendanceEvent> = vec![];
    assert!(validate_transition(&empty, AttendanceEventType::LunchStart).is_err());
    assert!(validate_transition(&empty, AttendanceEventType::LunchEnd).is_err());
    assert!(validate_transition(&empty, AttendanceEventType::ClockOut).is_err());
    assert!(validate_transition(&empty, AttendanceEventType::ClockIn).is_ok());

    let events = vec![
        AttendanceEvent {
            id: 1,
            user_id: "u1".to_string(),
            display_name: Some("Alice".to_string()),
            event_type: AttendanceEventType::ClockIn,
            work_date: "2026-12-12".to_string(),
            occurred_at: "2026-12-12T02:00:00Z".to_string(), // 09:00 BKK
            note: None,
            work_type: "dev".to_string(),
        },
        AttendanceEvent {
            id: 2,
            user_id: "u1".to_string(),
            display_name: Some("Alice".to_string()),
            event_type: AttendanceEventType::LunchStart,
            work_date: "2026-12-12".to_string(),
            occurred_at: "2026-12-12T05:00:00Z".to_string(), // 12:00 BKK
            note: None,
            work_type: "dev".to_string(),
        },
        AttendanceEvent {
            id: 3,
            user_id: "u1".to_string(),
            display_name: Some("Alice".to_string()),
            event_type: AttendanceEventType::LunchEnd,
            work_date: "2026-12-12".to_string(),
            occurred_at: "2026-12-12T06:00:00Z".to_string(), // 13:00 BKK
            note: None,
            work_type: "dev".to_string(),
        },
        AttendanceEvent {
            id: 4,
            user_id: "u1".to_string(),
            display_name: Some("Alice".to_string()),
            event_type: AttendanceEventType::ClockOut,
            work_date: "2026-12-12".to_string(),
            occurred_at: "2026-12-12T11:00:00Z".to_string(), // 18:00 BKK
            note: None,
            work_type: "dev".to_string(),
        },
    ];

    assert!(validate_transition(&events, AttendanceEventType::ClockIn).is_err());
    assert!(validate_transition(&events, AttendanceEventType::LunchStart).is_err());
    assert!(validate_transition(&events, AttendanceEventType::ClockOut).is_err());

    let summary = compute_daily_summary(
        &user,
        "2026-12-12",
        &events,
        "2026-12-12",
        Utc.with_ymd_and_hms(2026, 12, 12, 12, 0, 0).unwrap(),
        None,
    );

    assert_eq!(summary.morning_minutes, 180);
    assert_eq!(summary.lunch_minutes, 60);
    assert_eq!(summary.afternoon_minutes, 300);
    assert_eq!(summary.total_work_minutes, 480);
    assert_eq!(summary.current_status, WorkStatus::ClockedOut);
    assert!(summary.allowed_actions.is_empty());
}

#[tokio::test]
async fn integration_health_and_auth_flow() {
    let state = setup_state(false).await;
    let app = build_app(state);

    // Health
    let (status, body) = json_response(
        &app,
        Request::builder()
            .uri("/api/health")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["ok"], true);
    assert_eq!(body["service"], "workspace-town");

    // Register
    let (token, user) = register_user(&app, "somchai", "Somchai Dev", "Engineering").await;
    assert_eq!(user["username"], "somchai");
    assert_eq!(user["display_name"], "Somchai Dev");

    // Duplicate register rejected
    let (dup_status, _) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/auth/register")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "username": "somchai",
                    "display_name": "Another",
                    "password": "password123"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(dup_status, StatusCode::CONFLICT);

    // Wrong password rejected
    let (bad_login_status, _) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "username": "somchai", "password": "wrong" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(bad_login_status, StatusCode::UNAUTHORIZED);

    // Login succeeds
    let (login_status, login_body) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "username": "somchai", "password": "password123" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(login_status, StatusCode::OK);
    assert!(login_body["token"].as_str().is_some());

    // GET /api/auth/me
    let (me_status, me_body) = json_response(
        &app,
        Request::builder()
            .uri("/api/auth/me")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(me_status, StatusCode::OK);
    assert_eq!(me_body["user"]["username"], "somchai");
    assert_eq!(me_body["attendance_today"]["allowed_actions"], json!(["clock_in"]));

    // PATCH /api/auth/avatar
    let (patch_status, patch_body) = json_response(
        &app,
        Request::builder()
            .method("PATCH")
            .uri("/api/auth/avatar")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "display_name": "Somchai Updated",
                    "avatar_color": "#059669",
                    "avatar_accessory": "headphones"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(patch_status, StatusCode::OK);
    assert_eq!(patch_body["user"]["display_name"], "Somchai Updated");
    assert_eq!(patch_body["user"]["avatar_accessory"], "headphones");
}

#[tokio::test]
async fn integration_attendance_full_cycle_invalid_transitions_and_csv_bom() {
    let state = setup_state(false).await;
    let app = build_app(state);

    let (token_a, _) = register_user(&app, "alice", "Alice", "Engineering").await;
    let (_token_b, _) = register_user(&app, "bob", "Bob", "Design").await;

    // Invalid: lunch_start before clock_in
    let (status, err_body) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/attendance/event")
            .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "event_type": "lunch_start" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(err_body["error"].as_str().is_some());

    // Valid cycle: clock_in -> lunch_start -> lunch_end -> clock_out
    for (ev, expected_status) in [
        ("clock_in", "working"),
        ("lunch_start", "lunch"),
        ("lunch_end", "working"),
        ("clock_out", "clocked_out"),
    ] {
        let (st, body) = json_response(
            &app,
            Request::builder()
                .method("POST")
                .uri("/api/attendance/event")
                .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "event_type": ev, "note": "WFH" }).to_string(),
                ))
                .unwrap(),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "event {ev} failed: {body}");
        assert_eq!(body["event"]["event_type"], ev);
        assert_eq!(body["attendance_today"]["current_status"], expected_status);
    }

    // Invalid: clock_in after clock_out
    let (after_out_st, _) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/attendance/event")
            .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "event_type": "clock_in" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(after_out_st, StatusCode::BAD_REQUEST);

    // GET /api/attendance/today includes both alice and bob
    let (today_st, today_body) = json_response(
        &app,
        Request::builder()
            .uri("/api/attendance/today")
            .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(today_st, StatusCode::OK);
    assert_eq!(today_body["my_today"]["current_status"], "clocked_out");
    assert_eq!(today_body["team_today"].as_array().unwrap().len(), 2);

    // GET /api/attendance/history?scope=team
    let (hist_st, hist_body) = json_response(
        &app,
        Request::builder()
            .uri("/api/attendance/history?scope=team")
            .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(hist_st, StatusCode::OK);
    assert_eq!(hist_body["summaries"].as_array().unwrap().len(), 1);
    assert_eq!(hist_body["events"].as_array().unwrap().len(), 4);

    // GET /api/attendance/export.csv starts with UTF-8 BOM
    let csv_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/attendance/export.csv?scope=me")
                .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(csv_res.status(), StatusCode::OK);
    assert_eq!(
        csv_res.headers().get(header::CONTENT_TYPE).unwrap(),
        "text/csv; charset=utf-8"
    );
    assert_eq!(
        csv_res.headers().get(header::CONTENT_DISPOSITION).unwrap(),
        "attachment; filename=\"attendance.csv\""
    );
    let csv_bytes = csv_res.into_body().collect().await.unwrap().to_bytes();
    assert!(csv_bytes.starts_with(&[0xEF, 0xBB, 0xBF]), "CSV must start with UTF-8 BOM");
    let csv_text = std::str::from_utf8(&csv_bytes).unwrap();
    assert!(csv_text.contains("Alice"));
    assert!(csv_text.contains("clocked_out"));
}

#[tokio::test]
async fn integration_rtc_p2p_and_livekit_token_minting() {
    // Mode 1: WebRTC P2P fallback
    let app_p2p = build_app(setup_state(false).await);
    let (token, _) = register_user(&app_p2p, "rtcuser", "RTC User", "Product").await;

    let (st, cfg) = json_response(
        &app_p2p,
        Request::builder()
            .uri("/api/rtc/config")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cfg["mode"], "webrtc_p2p");
    assert!(cfg["livekit_url"].is_null());

    let (st, tok_res) = json_response(
        &app_p2p,
        Request::builder()
            .method("POST")
            .uri("/api/rtc/token")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "room": "meeting_a" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(tok_res["mode"], "webrtc_p2p");
    assert!(tok_res["token"].is_null());

    // Mode 2: LiveKit enabled
    let app_lk = build_app(setup_state(true).await);
    let (token_lk, user_lk) = register_user(&app_lk, "lkuser", "LK Display", "Product").await;

    let (st, cfg_lk) = json_response(
        &app_lk,
        Request::builder()
            .uri("/api/rtc/config")
            .header(header::AUTHORIZATION, format!("Bearer {token_lk}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cfg_lk["mode"], "livekit");
    assert_eq!(cfg_lk["livekit_url"], "wss://livekit.example.com");

    let (st, lk_res) = json_response(
        &app_lk,
        Request::builder()
            .method("POST")
            .uri("/api/rtc/token")
            .header(header::AUTHORIZATION, format!("Bearer {token_lk}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "room": "meeting_a" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(lk_res["mode"], "livekit");
    assert_eq!(lk_res["url"], "wss://livekit.example.com");
    assert_eq!(lk_res["room"], "meeting_a");

    let jwt = lk_res["token"].as_str().unwrap();
    let decoded = decode::<LiveKitClaims>(
        jwt,
        &DecodingKey::from_secret(b"lk_secret_super_secret_123456"),
        &Validation::default(),
    )
    .expect("valid LiveKit HS256 JWT");
    assert_eq!(decoded.claims.iss, "lk_key_123");
    assert_eq!(decoded.claims.sub, user_lk["id"].as_str().unwrap());
    assert_eq!(decoded.claims.name, "LK Display");
    assert!(decoded.claims.video.room_join);
    assert_eq!(decoded.claims.video.room, "meeting_a");
    assert!(decoded.claims.video.can_publish);
    assert!(decoded.claims.video.can_subscribe);
}

#[tokio::test]
async fn integration_ws_presence_chat_rtc_signal_and_disconnect_protection() {
    let state = setup_state(false).await;
    let app = build_app(state);

    let (token_a, user_a) = register_user(&app, "usera", "User A", "Engineering").await;
    let (token_b, user_b) = register_user(&app, "userb", "User B", "Design").await;
    let (token_c, _user_c) = register_user(&app, "userc", "User C", "Ops").await;

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let (mut ws_a, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_a}"))
            .await
            .unwrap();
    let welcome_a: Value =
        serde_json::from_str(&ws_a.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(welcome_a["type"], "welcome");
    assert_eq!(welcome_a["self_id"], user_a["id"]);
    assert_eq!(welcome_a["players"][0]["x"], 240.0);
    assert_eq!(welcome_a["players"][0]["y"], 840.0);
    assert_eq!(welcome_a["players"][0]["zone"], "reception");
    assert_eq!(welcome_a["players"][0]["work_status"], "away");

    let (mut ws_b, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_b}"))
            .await
            .unwrap();
    let welcome_b: Value =
        serde_json::from_str(&ws_b.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(welcome_b["type"], "welcome");
    assert_eq!(welcome_b["players"].as_array().unwrap().len(), 2);

    // User A receives player_joined for User B
    let joined_msg: Value =
        serde_json::from_str(&ws_a.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(joined_msg["type"], "player_joined");
    assert_eq!(joined_msg["player"]["user_id"], user_b["id"]);

    // Connect User C to verify rtc_signal is targeted ONLY to B
    let (mut ws_c, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_c}"))
            .await
            .unwrap();
    let _welcome_c = ws_c.next().await.unwrap().unwrap();
    let _joined_c_on_a = ws_a.next().await.unwrap().unwrap();
    let _joined_c_on_b = ws_b.next().await.unwrap().unwrap();

    // Targeted rtc_signal from A -> B
    ws_a.send(WsMessage::Text(
        json!({
            "type": "rtc_signal",
            "to_user_id": user_b["id"],
            "signal": { "sdp": "fake-offer" }
        })
        .to_string()
        .into(),
    ))
    .await
    .unwrap();

    let sig_on_b: Value =
        serde_json::from_str(&ws_b.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(sig_on_b["type"], "rtc_signal");
    assert_eq!(sig_on_b["from_user_id"], user_a["id"]);
    assert_eq!(sig_on_b["signal"]["sdp"], "fake-offer");

    // Chat from A -> persisted and received by A, B, C
    ws_a.send(WsMessage::Text(
        json!({
            "type": "chat",
            "zone": "global",
            "content": "สวัสดีทีม WorkSpace Town!"
        })
        .to_string()
        .into(),
    ))
    .await
    .unwrap();

    let chat_on_c: Value =
        serde_json::from_str(&ws_c.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(chat_on_c["type"], "chat_message");
    assert_eq!(chat_on_c["message"]["content"], "สวัสดีทีม WorkSpace Town!");

    // User A clocks in via REST while online -> broadcast player_updated & disconnecting WS does NOT clock out
    let http_client = reqwest_like_clock_in(addr, &token_a).await;
    assert_eq!(http_client["attendance_today"]["current_status"], "working");

    // Close A's WebSocket
    ws_a.close(None).await.unwrap();
    // Wait briefly for server disconnect handling
    let mut got_left = false;
    for _ in 0..5 {
        if let Some(Ok(WsMessage::Text(t))) = ws_b.next().await {
            let v: Value = serde_json::from_str(&t).unwrap();
            if v["type"] == "player_left" && v["user_id"] == user_a["id"] {
                got_left = true;
                break;
            }
        }
    }
    assert!(got_left, "User B should receive player_left for User A");

    // Verify User A is STILL working (not auto clocked_out!)
    let me_after = reqwest_like_me(addr, &token_a).await;
    assert_eq!(me_after["attendance_today"]["current_status"], "working");
    assert!(me_after["attendance_today"]["clock_out_at"].is_null());
}

async fn reqwest_like_clock_in(addr: SocketAddr, token: &str) -> Value {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let body = r#"{"event_type":"clock_in"}"#;
    let raw = format!(
        "POST /api/attendance/event HTTP/1.0\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(raw.as_bytes()).await.unwrap();
    let mut resp = String::new();
    stream.read_to_string(&mut resp).await.unwrap();
    let json_part = resp.split("\r\n\r\n").nth(1).unwrap();
    serde_json::from_str(json_part).unwrap()
}

async fn reqwest_like_me(addr: SocketAddr, token: &str) -> Value {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let raw = format!(
        "GET /api/auth/me HTTP/1.0\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\n\r\n"
    );
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(raw.as_bytes()).await.unwrap();
    let mut resp = String::new();
    stream.read_to_string(&mut resp).await.unwrap();
    let json_part = resp.split("\r\n\r\n").nth(1).unwrap();
    serde_json::from_str(json_part).unwrap()
}


async fn reqwest_like_post_json(addr: SocketAddr, path: &str, token: &str, body: &str) -> (u16, Value) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let raw = format!(
        "POST {path} HTTP/1.0\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(raw.as_bytes()).await.unwrap();
    let mut resp = String::new();
    stream.read_to_string(&mut resp).await.unwrap();
    let (head, json_part) = resp.split_once("\r\n\r\n").unwrap();
    let status = head
        .lines()
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse::<u16>()
        .unwrap();
    (status, serde_json::from_str(json_part).unwrap())
}

#[tokio::test]
async fn integration_bots_status_toggle_and_ws_broadcast() {
    let state = setup_state(false).await;
    let app = build_app(state);

    // Unauthenticated rejected
    let (unauth_st, _) = json_response(
        &app,
        Request::builder()
            .uri("/api/bots/status")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(unauth_st, StatusCode::UNAUTHORIZED);

    let (token, _) = register_user(&app, "bottester", "Tester", "Engineering").await;

    // Initially disabled
    let (st, body) = json_response(
        &app,
        Request::builder()
            .uri("/api/bots/status")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["enabled"], false);
    assert_eq!(body["count"], 0);
    assert_eq!(body["bots"].as_array().unwrap().len(), 0);

    // Start live server and connect WS client
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let (mut ws, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token}"))
            .await
            .unwrap();
    let welcome: Value =
        serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(welcome["type"], "welcome");

    // Toggle on with count=99 -> clamped to 4
    let (tog_st, tog_body) =
        reqwest_like_post_json(addr, "/api/bots/toggle", &token, r#"{"enabled":true,"count":99}"#)
            .await;
    assert_eq!(tog_st, 200);
    assert_eq!(tog_body["enabled"], true);
    assert_eq!(tog_body["count"], 4);
    assert_eq!(tog_body["bots"].as_array().unwrap().len(), 4);

    // Expect 4 player_joined broadcasts (ignoring interim player_moved/player_updated ticks)
    let mut joined_ids = Vec::new();
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    while joined_ids.len() < 4 && tokio::time::Instant::now() < deadline {
        if let Ok(Some(Ok(WsMessage::Text(txt)))) =
            tokio::time::timeout(std::time::Duration::from_secs(2), ws.next()).await
        {
            let msg: Value = serde_json::from_str(&txt).unwrap();
            if msg["type"] == "player_joined" {
                joined_ids.push(msg["player"]["user_id"].as_str().unwrap().to_string());
            }
        }
    }
    assert_eq!(joined_ids.len(), 4);

    // Scale down to 2 bots -> 2 player_left broadcasts
    let (scale_st, scale_body) =
        reqwest_like_post_json(addr, "/api/bots/toggle", &token, r#"{"enabled":true,"count":2}"#)
            .await;
    assert_eq!(scale_st, 200);
    assert_eq!(scale_body["enabled"], true);
    assert_eq!(scale_body["count"], 2);

    let mut left_count = 0usize;
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    while left_count < 2 && tokio::time::Instant::now() < deadline {
        if let Ok(Some(Ok(WsMessage::Text(txt)))) =
            tokio::time::timeout(std::time::Duration::from_secs(2), ws.next()).await
        {
            let msg: Value = serde_json::from_str(&txt).unwrap();
            if msg["type"] == "player_left" {
                left_count += 1;
            }
        }
    }
    assert_eq!(left_count, 2);

    // Send human chat -> expect human chat_message + AI bot reply
    ws.send(WsMessage::Text(
        json!({
            "type": "chat",
            "zone": "global",
            "content": "สวัสดีครับทุกคน"
        })
        .to_string()
        .into(),
    ))
    .await
    .unwrap();

    let mut saw_bot_reply = false;
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    while !saw_bot_reply && tokio::time::Instant::now() < deadline {
        if let Ok(Some(Ok(WsMessage::Text(txt)))) =
            tokio::time::timeout(std::time::Duration::from_secs(2), ws.next()).await
        {
            let msg: Value = serde_json::from_str(&txt).unwrap();
            if msg["type"] == "chat_message"
                && msg["message"]["user_id"]
                    .as_str()
                    .unwrap()
                    .starts_with("bot_")
            {
                saw_bot_reply = true;
            }
        }
    }
    assert!(saw_bot_reply, "AI bot should reply to human chat");

    // Disable all bots -> 2 player_left broadcasts
    let (off_st, off_body) =
        reqwest_like_post_json(addr, "/api/bots/toggle", &token, r#"{"enabled":false}"#).await;
    assert_eq!(off_st, 200);
    assert_eq!(off_body["enabled"], false);
    assert_eq!(off_body["count"], 0);
}

#[tokio::test]
async fn integration_rooms_create_passcode_join_and_isolation() {
    let state = setup_state(false).await;
    let app = build_app(state);
    let (token_a, _) = register_user(&app, "room_alice", "Alice", "Engineering").await;
    let (token_b, _) = register_user(&app, "room_bob", "Bob", "Design").await;

    // 1. Default MAIN room exists in GET /api/rooms
    let (list_st, list_body) = json_response(
        &app,
        Request::builder()
            .uri("/api/rooms")
            .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(list_st, StatusCode::OK);
    assert!(list_body["rooms"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["code"] == "MAIN"));

    // 2. Create password-protected room DEV99
    let (create_st, create_body) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/rooms")
            .header(header::AUTHORIZATION, format!("Bearer {token_a}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "name": "ทีม Dev ลับ",
                    "code": "dev99",
                    "passcode": "9999",
                    "is_public": true
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(create_st, StatusCode::CREATED);
    assert_eq!(create_body["room"]["code"], "DEV99");
    assert_eq!(create_body["room"]["has_passcode"], true);
    let room_token_a = create_body["room_token"].as_str().unwrap().to_string();

    // 3. Wrong passcode rejected with 403
    let (bad_st, _) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/rooms/join")
            .header(header::AUTHORIZATION, format!("Bearer {token_b}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "code": "DEV99", "passcode": "0000" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(bad_st, StatusCode::FORBIDDEN);

    // 4. Correct passcode accepted
    let (ok_st, ok_body) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/rooms/join")
            .header(header::AUTHORIZATION, format!("Bearer {token_b}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "code": "DEV99", "passcode": "9999" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(ok_st, StatusCode::OK);
    let room_token_b = ok_body["room_token"].as_str().unwrap().to_string();

    // 5. Real WS isolation: Alice in DEV99, Bob in MAIN -> neither sees the other; then Bob joins DEV99 -> sees Alice
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    // Reject WS to DEV99 without room_token
    let no_tok = tokio_tungstenite::connect_async(format!(
        "ws://{addr}/ws?token={token_b}&room=DEV99"
    ))
    .await;
    assert!(no_tok.is_err(), "Protected room WS without room_token must be rejected");

    let (mut ws_a, _) = tokio_tungstenite::connect_async(format!(
        "ws://{addr}/ws?token={token_a}&room=DEV99&room_token={room_token_a}"
    ))
    .await
    .unwrap();
    let first_a = ws_a.next().await.unwrap().unwrap().into_text().unwrap();
    let welcome_a: Value = serde_json::from_str(&first_a).unwrap();
    assert_eq!(welcome_a["type"], "welcome");
    assert_eq!(welcome_a["room_code"], "DEV99");
    assert_eq!(welcome_a["players"].as_array().unwrap().len(), 1);

    // Bob connects to MAIN -> does NOT see Alice
    let (mut ws_b_main, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_b}&room=MAIN"))
            .await
            .unwrap();
    let first_b = ws_b_main.next().await.unwrap().unwrap().into_text().unwrap();
    let welcome_b: Value = serde_json::from_str(&first_b).unwrap();
    assert_eq!(welcome_b["room_code"], "MAIN");
    assert_eq!(welcome_b["players"].as_array().unwrap().len(), 1);
    drop(ws_b_main);

    // Bob connects to DEV99 with valid room_token -> sees Alice (2 players!)
    let (mut ws_b_dev, _) = tokio_tungstenite::connect_async(format!(
        "ws://{addr}/ws?token={token_b}&room=DEV99&room_token={room_token_b}"
    ))
    .await
    .unwrap();
    let first_b2 = ws_b_dev.next().await.unwrap().unwrap().into_text().unwrap();
    let welcome_b2: Value = serde_json::from_str(&first_b2).unwrap();
    assert_eq!(welcome_b2["room_code"], "DEV99");
    assert_eq!(welcome_b2["players"].as_array().unwrap().len(), 2);
}


#[tokio::test]
async fn integration_late_joiner_receives_and_broadcasts_presence() {
    let state = setup_state(false).await;
    let app = build_app(state);

    let (token_a, user_a) = register_user(&app, "late_a", "Late A", "Engineering").await;
    let (token_b, user_b) = register_user(&app, "late_b", "Late B", "Design").await;

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    // 1. MAIN room: Player A connects first -> receives Welcome (only A)
    let (mut ws_a, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_a}&room=MAIN"))
            .await
            .unwrap();
    let welcome_a: Value =
        serde_json::from_str(&ws_a.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(welcome_a["type"], "welcome");
    assert_eq!(welcome_a["players"].as_array().unwrap().len(), 1);
    assert_eq!(welcome_a["players"][0]["user_id"], user_a["id"]);

    tokio::time::sleep(std::time::Duration::from_millis(150)).await;

    // Player B joins MAIN 150ms later -> Player A immediately receives player_joined(B) + player_moved(B)
    let (mut ws_b, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_b}&room=main"))
            .await
            .unwrap();
    let welcome_b: Value =
        serde_json::from_str(&ws_b.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(welcome_b["type"], "welcome");
    assert_eq!(welcome_b["players"].as_array().unwrap().len(), 2);

    let joined_on_a: Value = serde_json::from_str(
        &tokio::time::timeout(std::time::Duration::from_secs(2), ws_a.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
            .into_text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(joined_on_a["type"], "player_joined");
    assert_eq!(joined_on_a["player"]["user_id"], user_b["id"]);

    ws_b.send(WsMessage::Text(
        json!({
            "type": "move",
            "x": 310.0,
            "y": 790.0,
            "dir": "up",
            "moving": true,
            "zone": "reception"
        })
        .to_string()
        .into(),
    ))
    .await
    .unwrap();

    let moved_on_a: Value = serde_json::from_str(
        &tokio::time::timeout(std::time::Duration::from_secs(2), ws_a.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
            .into_text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(moved_on_a["type"], "player_moved");
    assert_eq!(moved_on_a["user_id"], user_b["id"]);
    assert_eq!(moved_on_a["x"], 310.0);

    // 2. Custom room: Create CUSTOM1, A joins first, B joins 150ms later
    let (create_st, create_body) = reqwest_like_post_json(
        addr,
        "/api/rooms",
        &token_a,
        r#"{"name":"Design Sprint","code":"CUSTOM1","work_type":"design"}"#,
    )
    .await;
    assert_eq!(create_st, 201);
    assert_eq!(create_body["room"]["work_type"], "design");

    drop(ws_a);
    drop(ws_b);
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;

    let (mut ws_a2, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_a}&room=CUSTOM1"))
            .await
            .unwrap();
    let w_a2: Value =
        serde_json::from_str(&ws_a2.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(w_a2["room_code"], "CUSTOM1");
    assert_eq!(w_a2["players"].as_array().unwrap().len(), 1);

    tokio::time::sleep(std::time::Duration::from_millis(150)).await;

    let (mut ws_b2, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token_b}&room=CUSTOM1"))
            .await
            .unwrap();
    let w_b2: Value =
        serde_json::from_str(&ws_b2.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(w_b2["players"].as_array().unwrap().len(), 2);

    let joined_custom: Value = serde_json::from_str(
        &tokio::time::timeout(std::time::Duration::from_secs(2), ws_a2.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
            .into_text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(joined_custom["type"], "player_joined");
    assert_eq!(joined_custom["player"]["user_id"], user_b["id"]);

    ws_b2
        .send(WsMessage::Text(
            json!({
                "type": "move",
                "x": 450.0,
                "y": 320.0,
                "dir": "right",
                "moving": false,
                "zone": "work_zone"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let moved_custom: Value = serde_json::from_str(
        &tokio::time::timeout(std::time::Duration::from_secs(2), ws_a2.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
            .into_text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(moved_custom["type"], "player_moved");
    assert_eq!(moved_custom["user_id"], user_b["id"]);
    assert_eq!(moved_custom["x"], 450.0);
}

#[tokio::test]
async fn integration_work_type_across_auth_rooms_attendance_and_ws() {
    let state = setup_state(false).await;
    let app = build_app(state);

    // Register with work_type and new accessory ("crown")
    let (reg_st, reg_body) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/auth/register")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "username": "wt_user",
                    "display_name": "WT User",
                    "password": "password123",
                    "department": "Design",
                    "avatar_color": "#EC4899",
                    "avatar_accessory": "crown",
                    "work_type": "design"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(reg_st, StatusCode::CREATED);
    assert_eq!(reg_body["user"]["work_type"], "design");
    assert_eq!(reg_body["user"]["avatar_accessory"], "crown");
    let token = reg_body["token"].as_str().unwrap().to_string();

    // Update avatar + unknown work_type normalizes to "general", then set to "dev"
    let (patch_st, patch_body) = json_response(
        &app,
        Request::builder()
            .method("PATCH")
            .uri("/api/auth/avatar")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "avatar_accessory": "vr_headset",
                    "work_type": "unknown_value"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(patch_st, StatusCode::OK);
    assert_eq!(patch_body["user"]["work_type"], "general");
    assert_eq!(patch_body["user"]["avatar_accessory"], "vr_headset");

    // Create room with work_type = "ops"
    let (room_st, room_body) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/rooms")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "name": "Ops War Room",
                    "code": "OPS01",
                    "work_type": "ops"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(room_st, StatusCode::CREATED);
    assert_eq!(room_body["room"]["work_type"], "ops");

    // Attendance event with work_type = "support"
    let (att_st, att_body) = json_response(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/attendance/event")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "event_type": "clock_in",
                    "work_type": "support"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(att_st, StatusCode::OK);
    assert_eq!(att_body["event"]["work_type"], "support");
    assert_eq!(att_body["attendance_today"]["work_type"], "support");

    // CSV export includes work_type header & value
    let csv_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/attendance/export.csv?scope=me")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let csv_bytes = csv_res.into_body().collect().await.unwrap().to_bytes();
    let csv_text = std::str::from_utf8(&csv_bytes).unwrap();
    assert!(csv_text.contains("work_type"));
    assert!(csv_text.contains(",support,"));

    // WS set_status updates work_type & persists to DB
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let (mut ws, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/ws?token={token}&room=MAIN"))
            .await
            .unwrap();
    let welcome: Value =
        serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
    assert_eq!(welcome["players"][0]["work_type"], "support");

    ws.send(WsMessage::Text(
        json!({
            "type": "set_status",
            "work_status": "meeting",
            "work_type": "meeting"
        })
        .to_string()
        .into(),
    ))
    .await
    .unwrap();

    let updated: Value = serde_json::from_str(
        &tokio::time::timeout(std::time::Duration::from_secs(2), ws.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
            .into_text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(updated["type"], "player_updated");
    assert_eq!(updated["player"]["work_status"], "meeting");
    assert_eq!(updated["player"]["work_type"], "meeting");

    let me_after = reqwest_like_me(addr, &token).await;
    assert_eq!(me_after["user"]["work_type"], "meeting");
}
