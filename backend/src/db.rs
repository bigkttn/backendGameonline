use std::path::Path;
use std::str::FromStr;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::SqlitePool;

pub async fn init_pool(database_url: &str) -> Result<SqlitePool, sqlx::Error> {
    ensure_sqlite_parent_dir(database_url);

    let options = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true);

    let max_connections = if database_url.contains(":memory:") {
        1
    } else {
        8
    };

    let pool = SqlitePoolOptions::new()
        .max_connections(max_connections)
        .connect_with(options)
        .await?;

    run_migrations(&pool).await?;
    Ok(pool)
}

fn ensure_sqlite_parent_dir(database_url: &str) {
    if database_url.contains(":memory:") {
        return;
    }

    let raw_path = database_url
        .strip_prefix("sqlite://")
        .or_else(|| database_url.strip_prefix("sqlite:"))
        .unwrap_or(database_url);
    let path_without_query = raw_path.split('?').next().unwrap_or(raw_path);
    if path_without_query.is_empty() {
        return;
    }

    if let Some(parent) = Path::new(path_without_query).parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
}

pub async fn run_migrations(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'member',
            department TEXT NOT NULL DEFAULT 'Engineering',
            avatar_color TEXT NOT NULL DEFAULT '#6366F1',
            avatar_accessory TEXT NOT NULL DEFAULT 'none',
            work_type TEXT NOT NULL DEFAULT 'general',
            created_at TEXT NOT NULL
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS attendance_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            work_date TEXT NOT NULL,
            occurred_at TEXT NOT NULL,
            note TEXT,
            work_type TEXT NOT NULL DEFAULT 'general',
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE INDEX IF NOT EXISTS idx_attendance_user_date
        ON attendance_events(user_id, work_date, occurred_at);
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE INDEX IF NOT EXISTS idx_attendance_work_date
        ON attendance_events(work_date, occurred_at);
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS rooms (
            code TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            passcode_hash TEXT,
            created_by TEXT,
            is_public INTEGER NOT NULL DEFAULT 1,
            work_type TEXT NOT NULL DEFAULT 'general',
            created_at TEXT NOT NULL
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        INSERT OR IGNORE INTO rooms (code, name, passcode_hash, created_by, is_public, created_at)
        VALUES ('MAIN', 'ออฟฟิศหลัก (Main Office)', NULL, NULL, 1, '2026-01-01T00:00:00Z');
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            zone TEXT NOT NULL DEFAULT 'global',
            room_code TEXT NOT NULL DEFAULT 'MAIN',
            content TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        "#,
    )
    .execute(pool)
    .await?;

    // Safe migrations for pre-existing databases lacking new columns
    ensure_column_exists(pool, "users", "work_type", "TEXT NOT NULL DEFAULT 'general'").await?;
    ensure_column_exists(
        pool,
        "attendance_events",
        "work_type",
        "TEXT NOT NULL DEFAULT 'general'",
    )
    .await?;
    ensure_column_exists(pool, "rooms", "work_type", "TEXT NOT NULL DEFAULT 'general'").await?;
    ensure_column_exists(
        pool,
        "chat_messages",
        "room_code",
        "TEXT NOT NULL DEFAULT 'MAIN'",
    )
    .await?;

    sqlx::query(
        r#"
        CREATE INDEX IF NOT EXISTS idx_chat_zone_created
        ON chat_messages(room_code, zone, id);
        "#,
    )
    .execute(pool)
    .await?;

    Ok(())
}

async fn ensure_column_exists(
    pool: &SqlitePool,
    table: &str,
    column: &str,
    definition: &str,
) -> Result<(), sqlx::Error> {
    let check_sql = format!(
        "SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = '{column}'"
    );
    let count: i64 = sqlx::query_scalar(&check_sql).fetch_one(pool).await?;
    if count == 0 {
        let alter_sql = format!("ALTER TABLE {table} ADD COLUMN {column} {definition}");
        sqlx::query(&alter_sql).execute(pool).await?;
    }
    Ok(())
}
