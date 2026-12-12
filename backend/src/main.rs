use std::net::SocketAddr;

use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

use workspace_town_backend::{build_app, config::Config, db, state::AppState};

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();

    tracing_subscriber::registry()
        .with(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,workspace_town_backend=debug")),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = Config::from_env();
    let pool = db::init_pool(&config.database_url)
        .await
        .expect("Failed to initialize SQLite database");

    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    tracing::info!(
        "WorkSpace Town backend listening on http://{} (frontend_dist={})",
        addr,
        config.frontend_dist
    );

    let state = AppState::new(pool, config);
    if state.config.ai_bots_enabled {
        if let Err(err) = state.bot_manager.set_enabled(&state, true, Some(4)).await {
            tracing::warn!("Failed to initialize AI coworkers: {:?}", err);
        }
    }
    let app = build_app(state);

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");

    axum::serve(listener, app)
        .await
        .expect("Server exited with error");
}
