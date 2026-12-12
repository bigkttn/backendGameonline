# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage 1: Build Frontend (Vite + TypeScript + PixiJS v8 + Tailwind CSS)
# ---------------------------------------------------------------------------
FROM node:24-alpine AS frontend-builder

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------------------
# Stage 2: Build Backend (Rust Axum + SQLx SQLite)
# ---------------------------------------------------------------------------
FROM rust:1-bookworm AS backend-builder

WORKDIR /app/backend

COPY backend/Cargo.toml backend/Cargo.lock* ./
RUN mkdir -p src \
    && printf 'fn main() {}\n' > src/main.rs \
    && cargo build --release \
    && rm -rf src target/release/workspace-town-backend* target/release/deps/workspace_town_backend*

COPY backend/ ./
RUN cargo build --release

# ---------------------------------------------------------------------------
# Stage 3: Minimal Debian Runtime
# ---------------------------------------------------------------------------
FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN mkdir -p /data /app/frontend/dist

COPY --from=backend-builder /app/backend/target/release/workspace-town-backend /app/workspace-town-backend
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

ENV PORT=3001 \
    DATABASE_URL=sqlite:///data/workspace.db \
    FRONTEND_DIST=/app/frontend/dist

VOLUME ["/data"]
EXPOSE 3001

CMD ["/app/workspace-town-backend"]
