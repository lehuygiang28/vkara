# Docker deployment

Docker images and Compose profiles for vkara. For a product overview and local dev without Docker, see the [repository README](../README.md).

**Fastest path:** `docker compose --profile aio up --build` → http://localhost:3000

## Layout

```
vkara/
├── apps/
│   ├── api/Dockerfile       # API only (distroless, compiled Bun binary)
│   └── web/Dockerfile       # Web only (Next.js standalone on Node)
├── containers/
│   ├── aio/                 # All-in-one: Redis + API + Web + Caddy (:3000)
│   ├── api-redis/           # API + Redis (no web)
│   └── stt/                 # Optional server STT (:7860), TinyASR self-host
└── docker-compose.yml       # Profiles: api | web | bundle | aio | stt
```

| Image                          | Dockerfile                          | Exposed ports | Use when                                                         |
| ------------------------------ | ----------------------------------- | ------------- | ---------------------------------------------------------------- |
| `lehuygiang28/vkara-api`       | `apps/api/Dockerfile`               | `8000`        | API behind your own Redis / reverse proxy                        |
| `lehuygiang28/vkara-web`       | `apps/web/Dockerfile`               | `3000`        | Frontend only; point env at external API                         |
| `lehuygiang28/vkara-api-redis` | `containers/api-redis/Dockerfile`   | `8000`        | Backend bundle without Next.js; Redis stays inside the container |
| `lehuygiang28/vkara-aio`       | `containers/aio/Dockerfile`         | `3000`        | Single container, one public port                                |
| _(local)_                      | `containers/stt/Dockerfile`         | `7860`        | Optional voice search STT (build context = repository root)      |

Build context is the **repository root** (`.`) for vkara app/bundle images, including monorepo `packages/*`. The `stt` image also builds from the repository root.

---

## Quick start

### All-in-one (recommended for self-host)

```bash
cp containers/aio/.env.example containers/aio/.env
# edit PUBLIC_APP_URL if not localhost

docker compose --profile aio up --build
# → http://localhost:3000
```

### Split stack (api + web)

Terminal A - API (needs Redis reachable via env):

```bash
cp apps/api/.env.example apps/api/.env
docker compose --profile api up --build
```

Terminal B - Web:

```bash
cp apps/web/.env.example apps/web/.env.local
# set NEXT_PUBLIC_API_URL / NEXT_PUBLIC_WS_URL to your API origin

docker compose --profile web up --build
```

### API + Redis bundle

```bash
cp containers/api-redis/.env.example containers/api-redis/.env
docker compose --profile bundle up --build
# API → localhost:8000 (Redis is not exposed)
```

### Optional server STT

```bash
docker compose --profile stt up --build
# → http://localhost:7860/health

# apps/web/.env.local or containers/aio/.env:
# STT_URL=http://host.docker.internal:7860   (web in Docker)
# STT_URL=http://localhost:7860              (web on host)
# STT_API_KEY=your-shared-secret
```

See [stt/README.md](./stt/README.md). Contract tests: `bun run test:stt`.

---

## Docker Compose profiles

| Profile   | Services      | Command                               |
| --------- | ------------- | ------------------------------------- |
| `api`     | `vkara_api`   | `docker compose --profile api up`     |
| `web`     | `vkara_web`   | `docker compose --profile web up`     |
| `bundle`  | `api_redis`   | `docker compose --profile bundle up`  |
| `aio`     | `vkara_aio`   | `docker compose --profile aio up`     |
| `stt`     | `stt`         | `docker compose --profile stt up`     |
| `stt-test`| `stt`, `stt-test` | `bun run test:stt`                |

Optional env for compose (shell or `.env` at repo root):

| Variable      | Default  | Meaning                            |
| ------------- | -------- | ---------------------------------- |
| `COMPOSE_TAG` | `latest` | Image tag                          |
| `WEB_PORT`    | `3000`   | Host port for web profile          |
| `AIO_PORT`    | `3000`   | Host port for aio profile          |
| `BUNDLE_PORT` | `8000`   | Host port for api-redis bundle API |
| `STT_PORT`    | `7860`   | Host port for STT (localhost only) |
| `STT_PACKS`   | `vi,en-es-it-pt` | ASR packs loaded by the STT container |
| `STT_LID_MIN_PROB` | `0.5` | tinylid confidence floor before UI-locale fallback |

---

## Build manually

From repo root:

```bash
docker build -f apps/api/Dockerfile -t vkara-api:local .
docker build -f apps/web/Dockerfile -t vkara-web:local .
docker build -f containers/api-redis/Dockerfile -t vkara-api-redis:local .
docker build -f containers/aio/Dockerfile -t vkara-aio:local .
docker build -f containers/stt/Dockerfile -t vkara-stt:local .
```

Pull published images:

```bash
docker pull lehuygiang28/vkara-aio:latest
docker run --rm -p 3000:3000 lehuygiang28/vkara-aio:latest
```

CI builds and pushes **api**, **api-redis**, and **aio** on push to `main` / `dev` (see `.github/workflows/build-push-docker.yml`). **Web** is not pushed in CI — `NEXT_PUBLIC_*` must be baked in at `next build` per domain (use Vercel or a local `docker build` with `--build-arg`). Commit with `[skip docker]` to skip the workflow.

---

## AIO architecture

Single public port **3000** (Caddy). Internal services are not exposed.

```
Client :3000
    │
    ▼
  Caddy
    ├─ /api/vkara/*  → API :8000   (strip prefix)
    ├─ /ws*          → API :8000   (WebSocket)
    ├─ /vi*          → 301 → /     (legacy locale URLs)
    └─ /*            → Next.js :3001
```

Build-time (in `containers/aio/Dockerfile`):

- `NEXT_PUBLIC_API_URL=/api/vkara` - browser calls same-origin REST
- `NEXT_PUBLIC_TIKTOK_API_URL` - optional; defaults to `NEXT_PUBLIC_API_URL` (same `/api/vkara` in AIO)
- `VKARA_AIO=1` - middleware skips `/vi` redirect (Caddy handles it at the edge)

Runtime processes (supervisord): `redis` → `api` → `web` → `caddy`.

Health check:

```bash
curl http://localhost:3000/api/vkara/health
curl -I http://localhost:3000/
```

---

## FAQ

**Which Docker image should I use?**  
`lehuygiang28/vkara-aio` for single-container self-hosting. Split `vkara-api` and `vkara-web` when you run your own reverse proxy or scale components separately. Use `vkara-api-redis` for backend-only.

**Why set `PUBLIC_APP_URL`?**  
The API checks YouTube embed permissions against your site origin. In production, set it to the exact URL users open in the browser (including `https://`).

**Does AIO or api-redis expose Redis on the host?**  
No. Redis listens on `127.0.0.1` inside those containers. Only the API port is published (`8000` for `api-redis`, `3000` for aio via Caddy).

**When do I rebuild the web image?**  
Whenever `NEXT_PUBLIC_*` values change. They are baked into the Next.js bundle at build time.

---

## Environment variables

### `apps/api` (standalone API)

See `apps/api/.env.example`. Required for production:

| Variable                                       | Description                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| `PORT`                                         | Listen port (default `8000`)                                           |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | Redis connection                                                       |
| `PUBLIC_APP_URL`                               | Web origin for YouTube embed checks (e.g. `https://vkara.example.com`) |
| `CORS_ORIGINS`                                 | Comma-separated browser origins for API CORS (unset = allow all)       |

Leave `API_BIND_HOST` unset for the default listener. To restrict the API to loopback, set it to `127.0.0.1` or `::1`.
Any other value, including an empty string or `0.0.0.0`, stops startup so a typo cannot expose the API on other interfaces.

### `apps/web` (standalone web)

See `apps/web/.env.example`. Client vars must be set **at build time** for production images:

| Variable                     | Standalone example                   | AIO (set in Dockerfile)       |
| ---------------------------- | ------------------------------------ | ----------------------------- |
| `NEXT_PUBLIC_API_URL`        | `http://localhost:8000/`             | `/api/vkara`                  |
| `NEXT_PUBLIC_TIKTOK_API_URL` | _(optional → `NEXT_PUBLIC_API_URL`)_ | _(optional → `/api/vkara`)_   |
| `NEXT_PUBLIC_WS_URL`         | `ws://localhost:8000/`               | _(empty → same-origin `/ws`)_ |
| `NEXT_PUBLIC_APP_URL`        | Public site URL                      | Same as `PUBLIC_APP_URL`      |

Server-only (optional): `STT_URL`, `STT_API_KEY`, and `HF_TOKEN` for speech routes under `/api/speech/*`.

### `containers/api-redis`

See `containers/api-redis/.env.example`. Redis password defaults to `giang` in supervisord (change for production).

### `containers/aio`

See `containers/aio/.env.example`:

| Variable         | Description                                  |
| ---------------- | -------------------------------------------- |
| `PUBLIC_APP_URL` | Public URL (default `http://localhost:3000`) |
| `VKARA_AIO`      | Must stay `1` in this image                  |

Redis credentials are fixed inside the image (`127.0.0.1:6379`, password `giang`).

---

## Production notes

1. **Set `PUBLIC_APP_URL`** (aio / api) to your real domain so YouTube embed checks pass.
2. **Change Redis password** inside bundle/aio images before production (Redis is not exposed on the host, but still protect the in-container instance).
3. **HTTPS**: put aio behind a reverse proxy (Traefik, Caddy, nginx) or terminate TLS at the host; aio Caddy listens on plain HTTP `:3000`.
4. **Web + API split**: rebuild web when changing `NEXT_PUBLIC_*`; they are baked into the Next.js bundle.
5. **Monorepo builds**: do not run `docker build` from `apps/api` or `apps/web` alone - context must be repo root.

---

## Troubleshooting

| Symptom                                | Check                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| Web cannot reach API                   | `NEXT_PUBLIC_API_URL` / WS URL; add web origin to `CORS_ORIGINS` on API        |
| AIO `/` errors                         | Hard-refresh browser (old redirects may be cached)                             |
| Build fails on `npm` / TypeScript      | Build from repo root; aio Dockerfile installs workspace filters + `typescript` |
| Redis connection refused (api profile) | API image has no Redis - use `bundle` or external Redis                        |

For local development without Docker, use `bun run dev` from the repo root ([README](../README.md#quick-start)).

---

## Experiments (`VKARA_EXPERIMENTS`)

TikTok search is gated behind `VKARA_EXPERIMENTS=1` on the **API**. The web UI reads `GET /config` at runtime (`experimentsEnabled`) and does not require a frontend rebuild when toggling the flag (see issue #12). When off, the TikTok route is not mounted and the Settings experiments section stays hidden.

**AIO / Docker:** set `VKARA_EXPERIMENTS=1` in the container environment and restart the API process (or the whole stack). Refresh the browser — no web image rebuild needed.

**Local dev (API on host):** install Playwright Chromium once:

```bash
cd apps/api && bunx playwright install chromium
```

**Docker (bundle / aio):** images copy the external `playwright` npm package beside the compiled API binary and use Alpine system Chromium (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser`). Set `VKARA_EXPERIMENTS=1` on the API.

**Docker (`api-redis` / bundle profile):** includes `cloudflared`. Set `CF_PROXY_TUNNEL_HOSTNAME` + `PLAYWRIGHT_PROXY_USERNAME` / `PLAYWRIGHT_PROXY_PASSWORD` to route TikTok Playwright traffic through a home gost proxy via Cloudflare Tunnel TCP. See [api-redis/README.md](./api-redis/README.md).

**Docker (standalone `apps/api` distroless):** copies the external `playwright` package beside the compiled binary, but has no Chromium. Use profile `bundle` or `aio` for TikTok search.
