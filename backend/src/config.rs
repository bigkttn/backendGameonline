use std::env;

#[derive(Debug, Clone)]
pub struct Config {
    pub port: u16,
    pub database_url: String,
    pub jwt_secret: String,
    pub frontend_dist: String,
    pub cors_origin: String,
    pub livekit_url: Option<String>,
    pub livekit_api_key: Option<String>,
    pub livekit_api_secret: Option<String>,
    pub ai_bots_enabled: bool,
}

fn non_empty_env(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

impl Config {
    pub fn from_env() -> Self {
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.trim().parse::<u16>().ok())
            .unwrap_or(3001);

        let database_url = non_empty_env("DATABASE_URL")
            .unwrap_or_else(|| "sqlite://./data/workspace.db".to_string());

        let jwt_secret = non_empty_env("JWT_SECRET")
            .unwrap_or_else(|| "workspace-town-dev-secret-change-in-prod".to_string());

        let frontend_dist =
            non_empty_env("FRONTEND_DIST").unwrap_or_else(|| "../frontend/dist".to_string());

        let cors_origin = non_empty_env("CORS_ORIGIN").unwrap_or_else(|| "*".to_string());

        let ai_bots_enabled = env::var("AI_BOTS_ENABLED")
            .ok()
            .map(|v| {
                let l = v.trim().to_ascii_lowercase();
                !(l == "false" || l == "0" || l == "no" || l == "off")
            })
            .unwrap_or(true);

        Self {
            port,
            database_url,
            jwt_secret,
            frontend_dist,
            cors_origin,
            livekit_url: non_empty_env("LIVEKIT_URL"),
            livekit_api_key: non_empty_env("LIVEKIT_API_KEY"),
            livekit_api_secret: non_empty_env("LIVEKIT_API_SECRET"),
            ai_bots_enabled,
        }
    }

    pub fn livekit_credentials(&self) -> Option<(&str, &str, &str)> {
        match (
            self.livekit_url.as_deref(),
            self.livekit_api_key.as_deref(),
            self.livekit_api_secret.as_deref(),
        ) {
            (Some(url), Some(key), Some(secret))
                if !url.is_empty() && !key.is_empty() && !secret.is_empty() =>
            {
                Some((url, key, secret))
            }
            _ => None,
        }
    }
}
