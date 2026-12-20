# SlashStudio

Self-hosted, zero-credit-card multimodal AI workspace combining **streaming text chat**, **image generation (`/imagine`)**, **text-to-video (`/video`)**, and **image-to-video animation (`/animate`)** in a clean split-screen UI backed by SQLite and local disk storage.

SlashStudio automatically routes across free-tier AI providers with failover on rate limits or errors, supports a **Browser BYOK** (Bring Your Own Key) mode so visitors can run live generations without consuming your quotas, and ships with a **Read-Only Visitor Showcase** for public portfolio sharing.

---

## Features

- **Slash Commands & Inline Autocomplete**: Run `/imagine`, `/video`, and `/animate` with `--ar`, `--style`, and `--steps` flags directly from the chat composer, plus drag-and-drop / paste / file-upload image attachments for `/animate`.
- **Explicit On-Demand Prompt Enhancer**: Click **Enhance** beside Send (never fires automatically on submit) to expand prompts using either an editable **Original vs. Enhanced** preview card or Direct Replace with Undo.
- **Context-Aware Model Chooser**: Built into the composer action bar, automatically switching presets between Text Chat, `/imagine`, `/video` (T2V), and `/animate` (I2V), with optional custom model / Hugging Face Space IDs.
- **Auto-Fallback Router & Live Quota HUD**: Automatically fails over on HTTP `429`, `503`, timeout, or exhausted daily cap while tracking Admin Pool health and remaining daily quotas in the top bar.
- **Three Isolated Access Modes**:
  - **Admin Mode** (`/login`): Single-admin `.env` passphrase checked with timing-safe comparison, HMAC-signed `HttpOnly` session cookie, and IP-based login rate limiting.
  - **Browser BYOK Mode**: Visitors can add their own API keys in `/settings?tab=providers`. Keys are stored exclusively in an **AES-256-GCM encrypted `HttpOnly` cookie vault** — never written to SQLite, `.env`, or `localStorage`, and never counted against Admin daily quota.
  - **Read-Only Showcase Mode**: Unauthenticated visitors without BYOK keys can browse curated threads and media with generation locked.
- **Adjustable Split-Screen Workspace**: Drag the vertical divider left or right (or use keyboard arrows) to resize the **Live Gallery / Async SSE Job Queue** pane. Custom widths persist in `localStorage`, gallery columns adapt automatically with CSS container queries, and videos support Low-Data poster mode plus HTTP `206` byte-range scrubbing.
- **Media Library & Public Share Links**: Filter/search/pin/delete assets in `/gallery`, create short public URLs at `/s/[slug]` (with Open Graph previews and automatic pinning so shared videos survive cleanup), and automatically expire unpinned videos via an hourly `node-cron` job.

---

## Tech Stack

- **Framework**: Next.js (App Router, Turbopack, `standalone` output), React, TypeScript
- **Styling**: Tailwind CSS v4, Lucide icons, Inter & JetBrains Mono fonts, System/Dark/Light themes
- **Database & Storage**: SQLite via `better-sqlite3` and Drizzle ORM, local disk storage under `./data/media`
- **AI Clients & Workers**: `@google/genai`, `@gradio/client`, `node-cron`, in-process SSE video job queue
- **Deployment**: Two-container Docker Compose stack (`app` + `caddy:2-alpine`)

---

## Supported Providers & Fallback Chains

| Modality | Free-Tier Admin Pool Chain | Optional BYOK Providers |
| :--- | :--- | :--- |
| **Text & Enhance** | Google AI Studio (Gemini Flash / Flash-Lite + Vision) → Groq → OpenRouter (`:free`) | OpenAI |
| **Image (`/imagine`)** | Cloudflare Workers AI (`flux-1-schnell`, `flux-2-dev`, SDXL Lightning) → Hugging Face ZeroGPU → Pollinations | Fal.ai, Replicate, OpenAI |
| **Video (`/video` & `/animate`)** | Hugging Face ZeroGPU Spaces (T2V & I2V, configurable via `.env`) | Fal.ai, Replicate |

> When a preferred model or provider hits a rate limit (`429`) or error, the router fails over to the next configured provider in the chain using that provider's own default model.

---

## Prerequisites

For **local development / Node.js**:
- **Node.js 22+** and `npm`
- Native build tools (`python3`, `make`, `g++` on Linux/macOS, or Build Tools on Windows) if `better-sqlite3` compiles from source
- Optional: **`ffmpeg`** installed on `PATH` for extracting poster frames from generated videos (used in Low-Data Mode)

For **Docker Compose deployment**:
- **Docker** and **Docker Compose**

---

## Quick Start (Run Locally)

1. **Clone the repository**

   ```bash
   git clone https://github.com/omprasanna/SlashStudio.git
   cd SlashStudio
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Create your `.env` file**

   On macOS / Linux:
   ```bash
   cp .env.example .env
   ```

   On Windows (PowerShell):
   ```powershell
   Copy-Item .env.example .env
   ```

4. **Configure required secrets and provider keys in `.env`**

   Generate a random 32-byte hex string for `SESSION_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Set `ADMIN_PASSPHRASE` and `SESSION_SECRET`, then fill in whichever zero-card provider keys you want to enable for Admin Mode (for example `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`, or `HF_TOKEN`). Visitors can also add their own keys at `/settings?tab=providers` without any Admin keys configured.

5. **Initialize the SQLite database and media directories**

   ```bash
   npm run db:push
   npm run db:seed
   ```

   This creates `./data/slashstudio.db`, seeds default `system_settings`, and creates `./data/media/images`, `./data/media/videos`, and `./data/media/uploads`.

6. **Start the app**

   Development server:
   ```bash
   npm run dev
   ```

   Or run a production build locally:
   ```bash
   npm run build
   npm run start
   ```

7. **Open SlashStudio**

   - Workspace / Showcase: `http://localhost:3000`
   - Admin Login: `http://localhost:3000/login`
   - Settings & BYOK Vault: `http://localhost:3000/settings`
   - Media Library: `http://localhost:3000/gallery`

---

## Quick Start with Docker Hub

Run SlashStudio in a single container from Docker Hub (`omprasannasahoo181/slashstudio`, multi-arch `linux/amd64` + `linux/arm64`). SQLite and media directories initialize automatically on first boot, and visitors can use **Browser BYOK** right away even if no Admin provider keys are set.

**macOS / Linux (Bash):**

```bash
SESSION_SECRET=$(openssl rand -hex 32)

docker run -d \
  --name slashstudio \
  --restart unless-stopped \
  -p 3000:3000 \
  -v slashstudio_data:/app/data \
  -e ADMIN_PASSPHRASE="change-me-to-a-strong-passphrase" \
  -e SESSION_SECRET="$SESSION_SECRET" \
  omprasannasahoo181/slashstudio:latest
```

**Windows (PowerShell):**

```powershell
$SessionSecret = -join ((1..32) | ForEach-Object { "{0:x2}" -f (Get-Random -Maximum 256) })

docker run -d `
  --name slashstudio `
  --restart unless-stopped `
  -p 3000:3000 `
  -v slashstudio_data:/app/data `
  -e ADMIN_PASSPHRASE="change-me-to-a-strong-passphrase" `
  -e SESSION_SECRET="$SessionSecret" `
  omprasannasahoo181/slashstudio:latest
```

Then open `http://localhost:3000`. To enable Admin Pool generations, pass your provider keys (such as `-e GEMINI_API_KEY=...`, `-e GROQ_API_KEY=...`, `-e CLOUDFLARE_API_TOKEN=...`, `-e CLOUDFLARE_ACCOUNT_ID=...`, or `-e HF_TOKEN=...`).

> **Note on HTTPS & cookies:** `http://localhost:3000` works directly in modern browsers. For public or LAN deployments, run behind HTTPS (for example using the Caddy Docker Compose stack below), which is required for `Secure` `HttpOnly` cookies (Admin session & BYOK vault).

---

## Deploy with Docker Compose (App + Caddy)

SlashStudio includes a two-service stack: `app` (pulls `omprasannasahoo181/slashstudio:latest` from Docker Hub by default, Node 22 Alpine with `ffmpeg`) and `caddy` (Caddy 2 Alpine reverse proxy with automatic HTTPS, zero-buffering SSE via `flush_interval -1`, and a 15 MB upload limit for `/animate` images).

1. **Copy the Docker environment template**

   ```bash
   cp .env.docker.example .env
   ```

2. **Edit `.env`**

   Set `SITE_ADDRESS` (use `localhost` for local testing or your domain for automatic Let's Encrypt HTTPS), `ADMIN_PASSPHRASE`, `SESSION_SECRET`, and your provider API keys. Keep `TRUSTED_PROXY_HOPS=1` so Caddy's overwritten forwarding headers are used for rate limiting.

   Optionally pin a specific Docker Hub tag by setting `SLASHSTUDIO_IMAGE=omprasannasahoo181/slashstudio:1.0.0` in `.env`.

3. **Prepare writable data directory (Linux hosts)**

   The `app` container runs as non-root UID/GID `1001`:
   ```bash
   mkdir -p ./data && chown -R 1001:1001 ./data
   ```

4. **Pull and start from Docker Hub**

   ```bash
   docker compose pull && docker compose up -d
   ```

   To build locally from source instead of pulling from Docker Hub:
   ```bash
   docker compose up -d --build
   ```

5. **Verify health**

   The `app` container exposes a healthcheck at `/api/health`. Check status with:
   ```bash
   docker compose ps
   ```

### Publishing to Docker Hub (Maintainers)

`.github/workflows/docker-publish.yml` automatically builds and publishes multi-arch (`linux/amd64`, `linux/arm64`) images to `omprasannasahoo181/slashstudio` on every push to `main` (`latest` and `sha-<short>`) and on version tags matching `v*.*.*` (`1.2.3` and `1.2`). Pull requests targeting `main` run a `linux/amd64` build check without pushing.

To enable publishing in your fork or repository, add these two secrets under **GitHub → Settings → Secrets and variables → Actions**:

| Secret | Value |
| :--- | :--- |
| `DOCKERHUB_USERNAME` | Your Docker Hub username (`omprasannasahoo181`) |
| `DOCKERHUB_TOKEN` | A Docker Hub Personal Access Token with **Read & Write** scope |

You can also trigger a manual build & push from the **Actions** tab (`workflow_dispatch`). Pushing to `main` also syncs this `README.md` to the Docker Hub repository description.

---

## Environment Variables Reference

### App, Storage & Security

| Variable | Default | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | `development` locally, `production` in Docker |
| `SITE_ADDRESS` | `localhost` | Domain served by Caddy (Docker Compose only) |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Base URL for canonical/OG links (leave blank in Docker to derive from Caddy headers) |
| `DATABASE_PATH` | `./data/slashstudio.db` | SQLite database file path (`/app/data/slashstudio.db` in Docker) |
| `MEDIA_DIR` | `./data/media` | Root directory for `images/`, `videos/`, and `uploads/` |
| `ADMIN_PASSPHRASE` | — | Passphrase used on `/login` to unlock Admin Mode |
| `SESSION_SECRET` | — | 32+ byte secret used to HMAC-sign the Admin session cookie |
| `BYOK_VAULT_SECRET` | *(derived)* | Optional dedicated secret for AES-256-GCM BYOK cookie vault (falls back to HKDF from `SESSION_SECRET`) |
| `TRUSTED_PROXY_HOPS` | `0` (`1` in Docker) | Number of trusted reverse proxies appending `X-Forwarded-For` |
| `TRUSTED_CLIENT_IP_HEADER` | *(empty)* | Optional trusted single-IP header (e.g. `cf-connecting-ip`); leave blank for Caddy |

### Provider Keys & Spaces (Admin Pool)

| Variable | Default / Notes | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Optional | Google AI Studio key (Gemini Flash / Flash-Lite + Vision for `/animate`) |
| `GROQ_API_KEY` | Optional | Groq API key for fast open-weight text models |
| `OPENROUTER_API_KEY` | Optional | OpenRouter key for `:free` routed text models |
| `CLOUDFLARE_API_TOKEN` | Optional | Cloudflare Workers AI token (used with `CLOUDFLARE_ACCOUNT_ID`) |
| `CLOUDFLARE_ACCOUNT_ID` | Optional | Cloudflare Account ID for Workers AI image generation |
| `HF_TOKEN` | Optional | Hugging Face token for ZeroGPU Image & Video Spaces |
| `HF_IMAGE_SPACE_ID` | `black-forest-labs/FLUX.1-schnell` | Hugging Face Space ID for image generation fallback |
| `POLLINATIONS_API_KEY` | Optional | Optional key if using Pollinations authenticated tier |
| `HF_VIDEO_T2V_SPACES` | `Lightricks/ltx-video-distilled,DeepRat/LTX-Video-ZeroGPU-Optimized` | Comma-separated HF Space IDs for `/video` (Text-to-Video) |
| `HF_VIDEO_I2V_SPACES` | `zerogpu-aoti/wan2-2-fp8da-aoti-faster,multimodalart/wan2-1-fast,Lightricks/ltx-video-distilled` | Comma-separated HF Space IDs for `/animate` (Image-to-Video) |

---

## Slash Commands & Workspace Controls

### Slash Commands

| Command | Purpose | Example |
| :--- | :--- | :--- |
| *(plain text)* | Streaming Markdown chat with syntax-highlighted code blocks | `Explain Drizzle relations in SQLite` |
| `/imagine` | Generate an image | `/imagine neon Tokyo alley in rain --ar 16:9 --style cinematic --steps 4` |
| `/video` | Queue an async Text-to-Video job | `/video ocean waves at golden hour --ar 16:9` |
| `/animate` | Animate an attached or generated image (Image-to-Video) | `/animate slow camera push forward` |

Supported flags:
- `--ar`: `1:1`, `16:9`, `9:16`, `4:3`
- `--style`: `none`, `cinematic`, `photorealistic`, `anime`, `illustration`
- `--steps`: `4` or `8`

### Split-Pane Resize Controls (Desktop)

The divider between the chat pane and the **Live Gallery / Job Queue** pane supports:
- **Mouse / Pointer drag**: Left or right to adjust width (persisted in `localStorage`)
- **Double-click** (or **`Enter`** / **`0`** when focused): Reset to the Settings preset (`50/50` or `65/35`)
- **Keyboard** (when divider is focused): `ArrowLeft` / `ArrowRight` (`±24px`), `Shift` + Arrow (`±64px`), `Home` (min), `End` (max)

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Next.js development server |
| `npm run build` | Build production bundle (`standalone`) |
| `npm run start` | Run production server |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint |
| `npm run db:push` | Push Drizzle schema to SQLite |
| `npm run db:seed` | Seed default `system_settings` and create `./data/media/*` folders |
| `npm run db:generate` | Generate Drizzle SQL migration files |
| `npm run db:migrate` | Apply Drizzle SQL migrations |
| `npm run db:studio` | Open Drizzle Studio database inspector |

---

## Routes

| Route | Purpose |
| :--- | :--- |
| `/` | Main split workspace (Admin, Browser BYOK, or Read-Only Showcase) |
| `/login` | Admin passphrase sign-in |
| `/settings` | Appearance, generation defaults, BYOK encrypted vault, and Admin retention/storage panel |
| `/gallery` | Full searchable/filterable media library with pin, share, download, animate, and delete actions |
| `/s/[slug]` | Public read-only share page with Open Graph / Twitter Card previews |
| `/api/health` | Healthcheck endpoint used by Docker |

---

## Security Notes

- **Never commit `.env`**: Only commit `.env.example` and `.env.docker.example`.
- **BYOK Isolation**: User-supplied BYOK keys live only inside an AES-256-GCM encrypted `HttpOnly` cookie vault and are redacted from errors and logs.
- **No Auto-Enhancement**: SlashStudio never modifies or enhances prompts silently on submit; enhancement only runs when you explicitly click **Enhance**.

---

## License

Licensed under the [MIT License](LICENSE) — © 2026 Om prasanna sahoo.
