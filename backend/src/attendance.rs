use std::collections::{BTreeMap, HashMap};

use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;

use crate::auth::AuthUser;
use crate::error::AppError;
use crate::models::{
    normalize_work_type, AttendanceEvent, AttendanceEventType, DailySummary,
    RecordAttendanceRequest, User, WorkStatus,
};
use crate::state::AppState;

pub fn bangkok_offset() -> FixedOffset {
    FixedOffset::east_opt(7 * 3600).expect("UTC+7 is a valid offset")
}

pub fn bangkok_today() -> String {
    bangkok_date_for(Utc::now())
}

pub fn bangkok_date_for(dt: DateTime<Utc>) -> String {
    dt.with_timezone(&bangkok_offset())
        .format("%Y-%m-%d")
        .to_string()
}

pub fn allowed_actions_for_events(events: &[AttendanceEvent]) -> Vec<AttendanceEventType> {
    let has_in = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::ClockIn);
    let has_lunch_start = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::LunchStart);
    let has_lunch_end = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::LunchEnd);
    let has_out = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::ClockOut);

    if !has_in {
        vec![AttendanceEventType::ClockIn]
    } else if has_out {
        vec![]
    } else if has_lunch_start && !has_lunch_end {
        vec![
            AttendanceEventType::LunchEnd,
            AttendanceEventType::ClockOut,
        ]
    } else if !has_lunch_start {
        vec![
            AttendanceEventType::LunchStart,
            AttendanceEventType::ClockOut,
        ]
    } else {
        vec![AttendanceEventType::ClockOut]
    }
}

pub fn validate_transition(
    events: &[AttendanceEvent],
    next: AttendanceEventType,
) -> Result<(), String> {
    let has_in = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::ClockIn);
    let has_lunch_start = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::LunchStart);
    let has_lunch_end = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::LunchEnd);
    let has_out = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::ClockOut);

    if has_out {
        return Err("Already clocked out for today".to_string());
    }

    match next {
        AttendanceEventType::ClockIn => {
            if has_in {
                Err("Already clocked in today".to_string())
            } else {
                Ok(())
            }
        }
        AttendanceEventType::LunchStart => {
            if !has_in {
                Err("Cannot start lunch before clocking in".to_string())
            } else if has_lunch_start {
                Err("Lunch break already started today".to_string())
            } else {
                Ok(())
            }
        }
        AttendanceEventType::LunchEnd => {
            if !has_in {
                Err("Cannot end lunch before clocking in".to_string())
            } else if !has_lunch_start {
                Err("Cannot end lunch before starting lunch".to_string())
            } else if has_lunch_end {
                Err("Lunch break already ended today".to_string())
            } else {
                Ok(())
            }
        }
        AttendanceEventType::ClockOut => {
            if !has_in {
                Err("Cannot clock out before clocking in".to_string())
            } else {
                Ok(())
            }
        }
    }
}

pub fn event_to_work_status(event_type: AttendanceEventType) -> WorkStatus {
    match event_type {
        AttendanceEventType::ClockIn | AttendanceEventType::LunchEnd => WorkStatus::Working,
        AttendanceEventType::LunchStart => WorkStatus::Lunch,
        AttendanceEventType::ClockOut => WorkStatus::ClockedOut,
    }
}

fn parse_utc(ts: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(ts)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

pub fn compute_daily_summary(
    user: &User,
    work_date: &str,
    events: &[AttendanceEvent],
    today_bangkok: &str,
    now_utc: DateTime<Utc>,
    online_status: Option<WorkStatus>,
) -> DailySummary {
    let mut clock_in_at: Option<String> = None;
    let mut lunch_start_at: Option<String> = None;
    let mut lunch_end_at: Option<String> = None;
    let mut clock_out_at: Option<String> = None;

    for ev in events {
        match ev.event_type {
            AttendanceEventType::ClockIn if clock_in_at.is_none() => {
                clock_in_at = Some(ev.occurred_at.clone());
            }
            AttendanceEventType::LunchStart if lunch_start_at.is_none() => {
                lunch_start_at = Some(ev.occurred_at.clone());
            }
            AttendanceEventType::LunchEnd if lunch_end_at.is_none() => {
                lunch_end_at = Some(ev.occurred_at.clone());
            }
            AttendanceEventType::ClockOut if clock_out_at.is_none() => {
                clock_out_at = Some(ev.occurred_at.clone());
            }
            _ => {}
        }
    }

    let ci_dt = clock_in_at.as_deref().and_then(parse_utc);
    let ls_dt = lunch_start_at.as_deref().and_then(parse_utc);
    let le_dt = lunch_end_at.as_deref().and_then(parse_utc);
    let co_dt = clock_out_at.as_deref().and_then(parse_utc);

    let is_today = work_date == today_bangkok;

    let morning_minutes = match ci_dt {
        Some(ci) => {
            let end = ls_dt.or(co_dt).or(if is_today { Some(now_utc) } else { None });
            end.map(|e| (e - ci).num_minutes().max(0)).unwrap_or(0)
        }
        None => 0,
    };

    let lunch_minutes = match ls_dt {
        Some(ls) => {
            let end = le_dt.or(co_dt).or(if is_today { Some(now_utc) } else { None });
            end.map(|e| (e - ls).num_minutes().max(0)).unwrap_or(0)
        }
        None => 0,
    };

    let afternoon_minutes = match le_dt {
        Some(le) => {
            let end = co_dt.or(if is_today { Some(now_utc) } else { None });
            end.map(|e| (e - le).num_minutes().max(0)).unwrap_or(0)
        }
        None => 0,
    };

    let total_work_minutes = morning_minutes + afternoon_minutes;

    let current_status = if co_dt.is_some() {
        WorkStatus::ClockedOut
    } else if ls_dt.is_some() && le_dt.is_none() {
        WorkStatus::Lunch
    } else if ci_dt.is_some() {
        if is_today {
            match online_status {
                Some(s @ (WorkStatus::Meeting | WorkStatus::Away | WorkStatus::Working)) => s,
                _ => WorkStatus::Working,
            }
        } else {
            WorkStatus::Working
        }
    } else if is_today {
        online_status.unwrap_or(WorkStatus::Offline)
    } else {
        WorkStatus::Offline
    };

    let allowed_actions = allowed_actions_for_events(events);
    let work_type = events
        .last()
        .map(|ev| ev.work_type.clone())
        .filter(|wt| !wt.is_empty())
        .unwrap_or_else(|| user.work_type.clone());

    DailySummary {
        user_id: user.id.clone(),
        display_name: user.display_name.clone(),
        department: user.department.clone(),
        work_type,
        work_date: work_date.to_string(),
        clock_in_at,
        lunch_start_at,
        lunch_end_at,
        clock_out_at,
        morning_minutes,
        afternoon_minutes,
        lunch_minutes,
        total_work_minutes,
        current_status,
        allowed_actions,
    }
}

pub fn attendance_status_for_spawn(events: &[AttendanceEvent]) -> WorkStatus {
    let has_in = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::ClockIn);
    let has_lunch_start = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::LunchStart);
    let has_lunch_end = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::LunchEnd);
    let has_out = events
        .iter()
        .any(|e| e.event_type == AttendanceEventType::ClockOut);

    if has_out {
        WorkStatus::ClockedOut
    } else if has_lunch_start && !has_lunch_end {
        WorkStatus::Lunch
    } else if has_in {
        WorkStatus::Working
    } else {
        WorkStatus::Away
    }
}

pub async fn fetch_user_events_for_date(
    pool: &sqlx::SqlitePool,
    user_id: &str,
    work_date: &str,
) -> Result<Vec<AttendanceEvent>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT ae.id, ae.user_id, u.display_name, ae.event_type, ae.work_date, ae.occurred_at, ae.note, ae.work_type
        FROM attendance_events ae
        JOIN users u ON u.id = ae.user_id
        WHERE ae.user_id = ? AND ae.work_date = ?
        ORDER BY ae.occurred_at ASC, ae.id ASC
        "#,
    )
    .bind(user_id)
    .bind(work_date)
    .fetch_all(pool)
    .await?;

    Ok(rows_to_events(rows))
}

fn rows_to_events(rows: Vec<sqlx::sqlite::SqliteRow>) -> Vec<AttendanceEvent> {
    rows.into_iter()
        .filter_map(|r| {
            let et_str: String = r.get("event_type");
            let event_type = AttendanceEventType::parse(&et_str)?;
            Some(AttendanceEvent {
                id: r.get("id"),
                user_id: r.get("user_id"),
                display_name: r.try_get("display_name").ok(),
                event_type,
                work_date: r.get("work_date"),
                occurred_at: r.get("occurred_at"),
                note: r.get("note"),
                work_type: normalize_work_type(r.try_get::<String, _>("work_type").ok().as_deref()),
            })
        })
        .collect()
}

pub async fn get_user_today_summary(
    state: &AppState,
    user: &User,
) -> Result<DailySummary, AppError> {
    let today = bangkok_today();
    let events = fetch_user_events_for_date(&state.pool, &user.id, &today).await?;
    let online_status = state.online_statuses_map().await.get(&user.id).copied();
    Ok(compute_daily_summary(
        user,
        &today,
        &events,
        &today,
        Utc::now(),
        online_status,
    ))
}

pub async fn record_event(
    State(state): State<AppState>,
    AuthUser(mut user): AuthUser,
    Json(req): Json<RecordAttendanceRequest>,
) -> Result<Json<Value>, AppError> {
    let now_utc = Utc::now();
    let work_date = bangkok_date_for(now_utc);
    let occurred_at = now_utc.to_rfc3339();
    let note = req
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let explicit_work_type = req
        .work_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| normalize_work_type(Some(s)));
    let effective_work_type = explicit_work_type
        .clone()
        .unwrap_or_else(|| user.work_type.clone());

    let mut tx = state.pool.begin().await?;

    let rows = sqlx::query(
        r#"
        SELECT id, user_id, event_type, work_date, occurred_at, note, work_type
        FROM attendance_events
        WHERE user_id = ? AND work_date = ?
        ORDER BY occurred_at ASC, id ASC
        "#,
    )
    .bind(&user.id)
    .bind(&work_date)
    .fetch_all(&mut *tx)
    .await?;

    let mut existing = rows_to_events(rows);
    if let Err(msg) = validate_transition(&existing, req.event_type) {
        return Err(AppError::bad_request(msg));
    }

    let result = sqlx::query(
        r#"
        INSERT INTO attendance_events (user_id, event_type, work_date, occurred_at, note, work_type)
        VALUES (?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&user.id)
    .bind(req.event_type.as_str())
    .bind(&work_date)
    .bind(&occurred_at)
    .bind(&note)
    .bind(&effective_work_type)
    .execute(&mut *tx)
    .await?;

    if let Some(ref wt) = explicit_work_type {
        sqlx::query("UPDATE users SET work_type = ? WHERE id = ?")
            .bind(wt)
            .bind(&user.id)
            .execute(&mut *tx)
            .await?;
        user.work_type = wt.clone();
    }

    let event = AttendanceEvent {
        id: result.last_insert_rowid(),
        user_id: user.id.clone(),
        display_name: Some(user.display_name.clone()),
        event_type: req.event_type,
        work_date: work_date.clone(),
        occurred_at,
        note,
        work_type: effective_work_type.clone(),
    };

    tx.commit().await?;

    let new_status = event_to_work_status(req.event_type);
    state
        .update_online_work_status_and_type(
            &user.id,
            new_status,
            explicit_work_type.as_deref(),
        )
        .await;

    existing.push(event.clone());
    let online_status = state.online_statuses_map().await.get(&user.id).copied();
    let attendance_today = compute_daily_summary(
        &user,
        &work_date,
        &existing,
        &work_date,
        now_utc,
        online_status,
    );

    Ok(Json(json!({
        "event": event,
        "attendance_today": attendance_today
    })))
}

async fn load_all_users(pool: &sqlx::SqlitePool) -> Result<Vec<User>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT id, username, display_name, role, department, avatar_color, avatar_accessory, work_type
        FROM users
        ORDER BY display_name ASC, username ASC
        "#,
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| User {
            id: r.get("id"),
            username: r.get("username"),
            display_name: r.get("display_name"),
            role: r.get("role"),
            department: r.get("department"),
            avatar_color: r.get("avatar_color"),
            avatar_accessory: r.get("avatar_accessory"),
            work_type: normalize_work_type(r.try_get::<String, _>("work_type").ok().as_deref()),
        })
        .collect())
}

pub async fn get_today(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<Value>, AppError> {
    let today = bangkok_today();
    let now_utc = Utc::now();
    let users = load_all_users(&state.pool).await?;
    let online_map = state.online_statuses_map().await;

    let rows = sqlx::query(
        r#"
        SELECT ae.id, ae.user_id, u.display_name, ae.event_type, ae.work_date, ae.occurred_at, ae.note, ae.work_type
        FROM attendance_events ae
        JOIN users u ON u.id = ae.user_id
        WHERE ae.work_date = ?
        ORDER BY ae.occurred_at ASC, ae.id ASC
        "#,
    )
    .bind(&today)
    .fetch_all(&state.pool)
    .await?;

    let mut events_by_user: HashMap<String, Vec<AttendanceEvent>> = HashMap::new();
    for ev in rows_to_events(rows) {
        events_by_user
            .entry(ev.user_id.clone())
            .or_default()
            .push(ev);
    }

    let mut team_today = Vec::with_capacity(users.len());
    let mut my_today = None;

    for u in &users {
        let user_events = events_by_user
            .get(&u.id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let summary = compute_daily_summary(
            u,
            &today,
            user_events,
            &today,
            now_utc,
            online_map.get(&u.id).copied(),
        );
        if u.id == user.id {
            my_today = Some(summary.clone());
        }
        team_today.push(summary);
    }

    let my_today = match my_today {
        Some(s) => s,
        None => get_user_today_summary(&state, &user).await?,
    };

    Ok(Json(json!({
        "my_today": my_today,
        "team_today": team_today
    })))
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    pub from: Option<String>,
    pub to: Option<String>,
    pub scope: Option<String>,
}

fn validate_date_param(raw: Option<&str>, default_val: &str) -> Result<String, AppError> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(default_val.to_string()),
        Some(val) => {
            NaiveDate::parse_from_str(val, "%Y-%m-%d").map_err(|_| {
                AppError::bad_request(format!("Invalid date format '{val}', expected YYYY-MM-DD"))
            })?;
            Ok(val.to_string())
        }
    }
}

async fn query_history_data(
    state: &AppState,
    user: &User,
    q: &HistoryQuery,
) -> Result<(Vec<DailySummary>, Vec<AttendanceEvent>), AppError> {
    let today = bangkok_today();
    let now_utc = Utc::now();
    let from = validate_date_param(q.from.as_deref(), &today)?;
    let to = validate_date_param(q.to.as_deref(), &today)?;

    let scope = q.scope.as_deref().unwrap_or("me").trim();
    if scope != "me" && scope != "team" {
        return Err(AppError::bad_request("scope must be 'me' or 'team'"));
    }

    let users = load_all_users(&state.pool).await?;
    let user_map: HashMap<String, User> = users.into_iter().map(|u| (u.id.clone(), u)).collect();
    let online_map = state.online_statuses_map().await;

    let rows = if scope == "me" {
        sqlx::query(
            r#"
            SELECT ae.id, ae.user_id, u.display_name, ae.event_type, ae.work_date, ae.occurred_at, ae.note, ae.work_type
            FROM attendance_events ae
            JOIN users u ON u.id = ae.user_id
            WHERE ae.user_id = ? AND ae.work_date >= ? AND ae.work_date <= ?
            ORDER BY ae.occurred_at ASC, ae.id ASC
            "#,
        )
        .bind(&user.id)
        .bind(&from)
        .bind(&to)
        .fetch_all(&state.pool)
        .await?
    } else {
        sqlx::query(
            r#"
            SELECT ae.id, ae.user_id, u.display_name, ae.event_type, ae.work_date, ae.occurred_at, ae.note, ae.work_type
            FROM attendance_events ae
            JOIN users u ON u.id = ae.user_id
            WHERE ae.work_date >= ? AND ae.work_date <= ?
            ORDER BY ae.occurred_at ASC, ae.id ASC
            "#,
        )
        .bind(&from)
        .bind(&to)
        .fetch_all(&state.pool)
        .await?
    };

    let events_asc = rows_to_events(rows);

    let mut grouped: BTreeMap<(String, String), Vec<AttendanceEvent>> = BTreeMap::new();
    for ev in &events_asc {
        grouped
            .entry((ev.work_date.clone(), ev.user_id.clone()))
            .or_default()
            .push(ev.clone());
    }

    let mut summaries = Vec::with_capacity(grouped.len());
    for ((work_date, uid), evs) in grouped.into_iter().rev() {
        if let Some(u) = user_map.get(&uid) {
            summaries.push(compute_daily_summary(
                u,
                &work_date,
                &evs,
                &today,
                now_utc,
                online_map.get(&uid).copied(),
            ));
        }
    }

    let mut events_desc = events_asc;
    events_desc.reverse();

    Ok((summaries, events_desc))
}

pub async fn get_history(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(q): Query<HistoryQuery>,
) -> Result<Json<Value>, AppError> {
    let (summaries, events) = query_history_data(&state, &user, &q).await?;
    Ok(Json(json!({
        "summaries": summaries,
        "events": events
    })))
}

fn csv_escape(val: &str) -> String {
    if val.contains(',') || val.contains('"') || val.contains('\n') || val.contains('\r') {
        format!("\"{}\"", val.replace('"', "\"\""))
    } else {
        val.to_string()
    }
}

fn format_bangkok_opt(ts: Option<&str>) -> String {
    ts.and_then(parse_utc)
        .map(|dt| dt.with_timezone(&bangkok_offset()).to_rfc3339())
        .unwrap_or_default()
}

pub fn build_attendance_csv(summaries: &[DailySummary]) -> String {
    let mut out = String::from("\u{FEFF}work_date,user_id,display_name,department,work_type,clock_in_at,lunch_start_at,lunch_end_at,clock_out_at,morning_minutes,afternoon_minutes,lunch_minutes,total_work_minutes,current_status\r\n");

    for s in summaries {
        let row = [
            csv_escape(&s.work_date),
            csv_escape(&s.user_id),
            csv_escape(&s.display_name),
            csv_escape(&s.department),
            csv_escape(&s.work_type),
            csv_escape(&format_bangkok_opt(s.clock_in_at.as_deref())),
            csv_escape(&format_bangkok_opt(s.lunch_start_at.as_deref())),
            csv_escape(&format_bangkok_opt(s.lunch_end_at.as_deref())),
            csv_escape(&format_bangkok_opt(s.clock_out_at.as_deref())),
            s.morning_minutes.to_string(),
            s.afternoon_minutes.to_string(),
            s.lunch_minutes.to_string(),
            s.total_work_minutes.to_string(),
            csv_escape(s.current_status.as_str()),
        ]
        .join(",");
        out.push_str(&row);
        out.push_str("\r\n");
    }

    out
}

pub async fn export_csv(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(q): Query<HistoryQuery>,
) -> Result<impl IntoResponse, AppError> {
    let (summaries, _) = query_history_data(&state, &user, &q).await?;
    let csv = build_attendance_csv(&summaries);

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        "text/csv; charset=utf-8"
            .parse()
            .expect("valid content-type"),
    );
    headers.insert(
        header::CONTENT_DISPOSITION,
        "attachment; filename=\"attendance.csv\""
            .parse()
            .expect("valid content-disposition"),
    );

    Ok((StatusCode::OK, headers, csv))
}
