# SlashStudio: Database Schema & API Requirements

> **Document Purpose:** Unified technical specification combining `DB_SCHEMA.md` (SQLite + Drizzle ORM) and `API_REQUIREMENTS.md` (REST, SSE, BYOK headers, and error contracts) for **SlashStudio** v1.0. Directly implements `PRD.md` and `erd.md`.

---

# PART 1: DATABASE SCHEMA (`DB_SCHEMA.md`)

## 1.1 SQLite Engine & Connection Configuration

SlashStudio uses a single SQLite file mounted at `/app/data/slashstudio.db` via `better-sqlite3` and Drizzle ORM. On container startup, execute the following PRAGMAs:

```sql
PRAGMA journal_mode = WAL;        -- Concurrent reads during SSE & background job writes
PRAGMA foreign_keys = ON;         -- Enforce CASCADE and SET NULL constraints
PRAGMA synchronous = NORMAL;      -- Fast, crash-safe writes in WAL mode
PRAGMA busy_timeout = 5000;       -- Prevent SQLITE_BUSY during hourly cron + worker writes
```

---

## 1.2 Drizzle ORM Schema (`src/db/schema.ts`)

```typescript
import { sqliteTable, text, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const threads = sqliteTable("threads", {
  id: text("id").primaryKey(), // ULID
  title: text("title").notNull().default("New Chat"),
  isShowcase: integer("is_showcase", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(), // Unix epoch ms
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  index("idx_threads_updated_at").on(t.updatedAt),
  index("idx_threads_showcase").on(t.isShowcase, t.updatedAt),
]);

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(), // ULID
  threadId: text("thread_id")
    .notNull()
    .references(() => threads.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
  command: text("command", { enum: ["imagine", "video", "animate"] }),
  content: text("content").notNull().default(""),
  originalPrompt: text("original_prompt"),
  enhancedPrompt: text("enhanced_prompt"), // Populated ONLY when user clicked Enhance
  flagsJson: text("flags_json"), // JSON: { ar?: string, style?: string, steps?: number }
  providerUsed: text("provider_used"),
  modelUsed: text("model_used"),
  fallbackReason: text("fallback_reason"),
  createdAt: integer("created_at").notNull(),
}, (t) => [
  index("idx_messages_thread_created").on(t.threadId, t.createdAt),
]);

export const mediaAssets = sqliteTable("media_assets", {
  id: text("id").primaryKey(), // ULID
  threadId: text("thread_id").references(() => threads.id, { onDelete: "set null" }),
  messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
  sourceAssetId: text("source_asset_id"), // Self-ref for /animate I2V lineage
  type: text("type", { enum: ["image", "video", "upload"] }).notNull(),
  filePath: text("file_path").notNull(), // Relative to /app/data/media
  posterPath: text("poster_path"), // Static frame for Low-Data Mode
  mimeType: text("mime_type").notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull().default(0),
  width: integer("width"),
  height: integer("height"),
  durationSec: real("duration_sec"),
  prompt: text("prompt"),
  enhancedPrompt: text("enhanced_prompt"),
  providerUsed: text("provider_used"),
  modelUsed: text("model_used"),
  isPinned: integer("is_pinned", { mode: "boolean" }).notNull().default(false),
  isShowcase: integer("is_showcase", { mode: "boolean" }).notNull().default(false),
  status: text("status", { enum: ["active", "expired", "deleted"] }).notNull().default("active"),
  expiresAt: integer("expires_at"), // Nullable Unix epoch ms (unpinned videos)
  createdAt: integer("created_at").notNull(),
}, (t) => [
  index("idx_media_thread").on(t.threadId, t.createdAt),
  index("idx_media_gallery_filter").on(t.type, t.status, t.isPinned, t.createdAt),
  index("idx_media_showcase").on(t.isShowcase, t.status, t.createdAt),
  index("idx_media_expiry_cron").on(t.type, t.status, t.isPinned, t.isShowcase, t.expiresAt),
]);

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(), // ULID
  threadId: text("thread_id")
    .notNull()
    .references(() => threads.id, { onDelete: "cascade" }),
  messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
  mediaAssetId: text("media_asset_id").references(() => mediaAssets.id, { onDelete: "set null" }),
  sourceAssetId: text("source_asset_id").references(() => mediaAssets.id, { onDelete: "set null" }),
  jobType: text("job_type", { enum: ["image", "t2v", "i2v"] }).notNull(),
  status: text("status", {
    enum: ["queued", "processing", "ready", "failed", "cancelled"],
  }).notNull().default("queued"),
  providerUsed: text("provider_used"),
  modelUsed: text("model_used"),
  queuePosition: integer("queue_position"),
  progressMessage: text("progress_message"),
  errorMessage: text("error_message"),
  payloadJson: text("payload_json").notNull(), // JSON: prompt, flags, retryCount
  startedAt: integer("started_at"),
  completedAt: integer("completed_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  index("idx_jobs_status_created").on(t.status, t.createdAt),
  index("idx_jobs_thread").on(t.threadId, t.createdAt),
]);

export const shareLinks = sqliteTable("share_links", {
  id: text("id").primaryKey(), // ULID
  slug: text("slug").notNull(),
  mediaAssetId: text("media_asset_id")
    .notNull()
    .references(() => mediaAssets.id, { onDelete: "cascade" }),
  showPrompt: integer("show_prompt", { mode: "boolean" }).notNull().default(true),
  viewCount: integer("view_count").notNull().default(0),
  createdAt: integer("created_at").notNull(),
}, (t) => [
  uniqueIndex("uidx_share_slug").on(t.slug),
  uniqueIndex("uidx_share_media_asset").on(t.mediaAssetId),
]);

export const dailyUsage = sqliteTable("daily_usage", {
  id: text("id").primaryKey(), // Format: YYYY-MM-DD:provider:modality
  usageDate: text("usage_date").notNull(), // UTC YYYY-MM-DD
  provider: text("provider").notNull(),
  modality: text("modality", { enum: ["text", "image", "video"] }).notNull(),
  requestCount: integer("request_count").notNull().default(0),
  unitsUsed: real("units_used").notNull().default(0),
  unitType: text("unit_type", { enum: ["requests", "neurons", "seconds", "tokens"] }).notNull(),
  lastErrorAt: integer("last_error_at"),
  lastErrorCode: text("last_error_code"),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  index("idx_usage_date").on(t.usageDate),
]);

export const systemSettings = sqliteTable("system_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(), // JSON-encoded value
  updatedAt: integer("updated_at").notNull(),
});
```

---

## 1.3 Default Seed Values (`system_settings`)

Seeded automatically on first boot if absent:

| `key` | Default `value` (JSON) | Description |
|---|---|---|
| `video_retention_hours` | `24` | Unpinned video expiry window (`12`, `24`, `48`, `72`, or `null` for Never) |
| `auto_pin_shared_links` | `true` | Automatically sets `is_pinned = true` and `expires_at = null` when `/s/[slug]` is created |
| `showcase_enabled` | `true` | Master toggle for Visitor Read-Only Showcase mode |

---

## 1.4 Critical Database Transactions

1. **Auto-Pin on Share Creation:**
   When `POST /api/share` runs, execute inside a single SQLite transaction:
   * Check if a `share_links` row already exists for `mediaAssetId`; if so, return it.
   * Insert new `share_links` row with an 8-char URL-safe `slug`.
   * If `system_settings['auto_pin_shared_links'] === true`, update `media_assets` setting `is_pinned = 1` and `expires_at = NULL`.
2. **Hourly Video Expiry Cron:**
   * Query `media_assets` where `type = 'video' AND status = 'active' AND is_pinned = 0 AND is_showcase = 0 AND expires_at IS NOT NULL AND expires_at <= Date.now()`.
   * Unlink the video file from `/app/data/media/videos` (ignore `ENOENT` if already removed).
   * Update row `status = 'expired'` and `file_size_bytes = 0`. Keep `poster_path` if present or clear it.

---

# PART 2: API REQUIREMENTS (`API_REQUIREMENTS.md`)

## 2.1 Runtime Mode & Security Middleware

Every `/api/*` request passes through a unified auth/mode resolver:

| Mode | Detection | Permissions |
|---|---|---|
| `admin` | Valid HMAC-signed `slashstudio_session` `HttpOnly` cookie | Full read/write, Admin `.env` free API pool, Settings Tab 4, Showcase management, Share creation |
| `byok` | Unauthenticated + valid `x-byok-provider` & `x-byok-key` headers | Live generation endpoints (`/api/chat/stream`, `/api/enhance`, `/api/generate/*`, `/api/byok/test`) using **only** the supplied header key; no Admin pool access; no DB writes to Admin threads |
| `showcase` | Unauthenticated + no BYOK headers | Read-only access to `is_showcase = true` threads/media and `/api/share/[slug]`; all generation endpoints return `401` |

### Zero-Storage BYOK Header Contract
* `x-byok-provider`: `gemini | groq | openrouter | cloudflare | hf | fal | replicate | openai`
* `x-byok-key`: Raw API key read from browser `localStorage` (sent over HTTPS only).
* `x-byok-account-id`: Optional (required only when `x-byok-provider: cloudflare`).
* **Hard Rule:** Middleware must strip `x-byok-*` headers before any logger, error reporter, or telemetry hook runs.

### Standard Error Response Envelope
All non-2xx JSON responses follow:
```json
{
  "error": {
    "code": "RATE_LIMIT_EXHAUSTED | UNAUTHORIZED | VALIDATION_ERROR | PROVIDER_ERROR | NOT_FOUND",
    "message": "Human-readable explanation",
    "provider": "cloudflare",
    "fallbackExhausted": true
  }
}
```

---

## 2.2 Authentication Endpoints

| Method & Path | Mode | Request Body / Params | Response |
|---|---|---|---|
| `POST /api/auth/login` | Public | `{ "passphrase": "..." }` | `200 { "ok": true }` + sets `HttpOnly`, `SameSite=Lax` cookie. Timing-safe check against `process.env.ADMIN_PASSPHRASE`. Rate-limited: 5 failed attempts / 15 min per IP (`429`). |
| `POST /api/auth/logout` | Admin | None | `200 { "ok": true }` + clears session cookie. |
| `GET /api/auth/session` | Public | None | `200 { "mode": "admin" \| "showcase", "showcaseEnabled": boolean }` |

---

## 2.3 Threads & Messages Endpoints

| Method & Path | Mode | Request Body / Params | Response |
|---|---|---|---|
| `GET /api/threads` | Admin / Showcase | `?showcaseOnly=true` | Admin: all threads ordered by `updatedAt DESC`. Showcase: only `isShowcase = true` threads. |
| `POST /api/threads` | Admin | `{ "title"?: string }` | `201` created thread object. |
| `PATCH /api/threads/[id]` | Admin | `{ "title"?: string, "isShowcase"?: boolean }` | `200` updated thread object. |
| `DELETE /api/threads/[id]` | Admin | None | `200 { "deleted": true }` (cascades messages & jobs; preserves media via `SET NULL`). |
| `GET /api/threads/[id]/messages` | Admin / Showcase | None | `200` ordered array of messages with joined `mediaAssets` & active `jobs`. Returns `403` if Showcase visitor requests a non-showcase thread. |

---

## 2.4 Generation, Streaming & On-Demand Enhancer Endpoints

### `POST /api/chat/stream` *(SSE — Text Chat)*
* **Access:** `admin` or `byok`.
* **Request Body:** `{ "threadId"?: string, "message": string, "history"?: Array<{ role, content }>, "preferredProvider"?: string }`
* **Response:** `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.
* **SSE Events:**
  * `event: meta` → `{ "messageId": "...", "provider": "gemini", "model": "gemini-flash", "fallbackReason": null }`
  * `event: token` → `{ "delta": "Hello " }`
  * `event: done` → `{ "messageId": "...", "usage": { "tokens": 142 } }`
  * `event: error` → Standard Error Envelope.

### `POST /api/enhance` *(On-Demand Prompt Enhancer)*
* **Access:** `admin` or `byok`.
* **Trigger:** Invoked **strictly** when the user clicks the **Enhance** button in the input bar.
* **Request Body:**
  ```json
  {
    "prompt": "cyberpunk cat",
    "command": "imagine | video | animate | null",
    "flags": { "ar": "16:9", "style": "anime", "steps": 4 },
    "sourceAssetId": "optional-ulid-for-animate",
    "sourceImageBase64": "optional-for-byok-animate"
  }
  ```
* **Response (`200`):**
  ```json
  {
    "originalPrompt": "cyberpunk cat",
    "enhancedPrompt": "Neon-lit cyberpunk alley at night, sleek cybernetic cat...",
    "provider": "gemini",
    "model": "gemini-flash"
  }
  ```

### `POST /api/generate/image` *(`/imagine`)*
* **Access:** `admin` or `byok`.
* **Request Body:** `{ "threadId"?: string, "prompt": string, "originalPrompt"?: string, "enhancedPrompt"?: string, "flags": { "ar": "16:9", "style": "anime", "steps": 4 }, "preferredProvider"?: string }`
* **Behavior:** Runs Image Auto-Fallback Chain (`cloudflare` → `hf-zerogpu-image` → `pollinations`). Saves image to `/app/data/media/images` (Admin) or returns base64/ephemeral URL (BYOK).
* **Response (`201`):** `{ "message": {...}, "asset": {...}, "provider": "cloudflare", "fallbackReason": null }`

### `POST /api/generate/video` *(`/video` & `/animate`)*
* **Access:** `admin` or `byok`.
* **Request Body:**
  ```json
  {
    "threadId": "ulid",
    "mode": "t2v | i2v",
    "prompt": "slow camera pan across neon rain",
    "originalPrompt": "neon rain",
    "enhancedPrompt": "slow camera pan across neon rain",
    "sourceAssetId": "required-if-i2v",
    "flags": { "ar": "16:9", "style": "cinematic" },
    "preferredProvider": "auto"
  }
  ```
* **Behavior:** Inserts `jobs` row (`status: 'queued'`), wakes the in-process worker, and returns immediately (`202 Accepted`) without blocking on Gradio/ZeroGPU compute.
* **Response (`202`):** `{ "job": {...}, "message": {...} }`

---

## 2.5 Async Job Queue & SSE Stream Endpoints

| Method & Path | Mode | Description & Contract |
|---|---|---|
| `GET /api/jobs` | Admin | Returns active jobs (`queued`, `processing`) + last 20 completed/failed jobs for the Right Queue Panel. |
| `GET /api/jobs/stream` | Admin | Persistent SSE stream pushing real-time job updates. Sends `event: job_update` with `{ id, status, providerUsed, queuePosition, progressMessage, mediaAssetId, errorMessage }` and a `: heartbeat\n\n` comment every 20s to keep Caddy/proxy connections alive. |
| `POST /api/jobs/[id]/cancel` | Admin | Aborts an in-flight `queued` or `processing` job and sets `status = 'cancelled'`. |
| `POST /api/jobs/[id]/retry` | Admin | Clones payload from a `failed` job into a fresh `queued` job. |

---

## 2.6 Media, Uploads & Public Share Endpoints

| Method & Path | Mode | Description & Contract |
|---|---|---|
| `GET /api/media` | Admin / Showcase | Query params: `?type=all\|image\|video&filter=all\|pinned\|expiring&threadId=...&q=...&page=1`. Showcase visitors only receive `isShowcase = true` assets. |
| `POST /api/media/upload` | Admin / BYOK | `multipart/form-data` (`file`). Validates MIME + magic bytes (`image/png`, `image/jpeg`, `image/webp`), max **10 MB**. Saves to `/app/data/media/uploads` and returns `{ "asset": {...} }` for `/animate`. |
| `GET /api/media/[id]` | Admin / Showcase / Share | Streams file from `/app/data/media`. **Must support HTTP `Range` (`206 Partial Content`)** for MP4 video scrubbing. Query `?poster=1` serves the static poster frame for Low-Data Mode. |
| `PATCH /api/media/[id]` | Admin | `{ "isPinned"?: boolean, "isShowcase"?: boolean }`. Setting `isPinned: true` clears `expiresAt`; unpinning a video recalculates `expiresAt` from `video_retention_hours`. |
| `DELETE /api/media/[id]` | Admin | Deletes file from disk, sets `status = 'deleted'`, and cascades any linked `share_links`. |
| `POST /api/share` | Admin | `{ "mediaAssetId": "ulid", "showPrompt"?: boolean }` → Returns `{ "slug": "a8f3k9p2", "url": "/s/a8f3k9p2", "autoPinned": true }`. |
| `GET /api/share/[slug]` | Public | Returns public asset metadata (only safe fields: `type`, `mediaUrl`, `posterUrl`, `prompt` if `showPrompt=true`, `providerUsed`, `modelUsed`, `width`, `height`, `createdAt`) and increments `viewCount`. |

---

## 2.7 Provider Status HUD, BYOK Test & Admin Settings Endpoints

| Method & Path | Mode | Description & Contract |
|---|---|---|
| `GET /api/status/providers` | Public | Returns sanitized health & estimated remaining daily quotas for the top HUD (`text`, `image`, `video` status: `ready \| fallback \| exhausted`, remaining Cloudflare Neurons, remaining HF ZeroGPU seconds, reset timestamps). Never exposes keys. |
| `POST /api/byok/test` | Public (BYOK) | Reads `x-byok-provider` & `x-byok-key` headers, runs a lightweight ping (e.g., models list or 1-token check), and returns `{ "ok": true, "latencyMs": 180 }` or `{ "ok": false, "message": "Invalid API key" }`. |
| `GET /api/admin/settings` | Admin | Returns all `system_settings` keys plus live `/app/data/media` disk usage (`totalBytes`, `videoBytes`, `imageBytes`, `expiringVideoCount`). |
| `PATCH /api/admin/settings` | Admin | Updates `video_retention_hours`, `auto_pin_shared_links`, or `showcase_enabled`. |
| `POST /api/admin/cleanup` | Admin | Immediately executes the expired-video cleanup job and returns `{ "deletedCount": 3, "freedBytes": 48201920 }`. |