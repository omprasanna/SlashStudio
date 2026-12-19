# ERD: SlashStudio

> **Document Purpose:** Entity-Relationship Diagram (`erd.md`) for **SlashStudio** v1.0. Designed for SQLite (`better-sqlite3`) + Drizzle ORM and aligned with `PRD.md` Requirement IDs (`FR-01` through `FR-10`).

---

## 1. Visual Entity-Relationship Diagram

```mermaid
erDiagram
    threads ||--o{ messages : "contains"
    threads ||--o{ media_assets : "owns"
    threads ||--o{ jobs : "queues"

    messages ||--o{ media_assets : "attaches_or_generates"
    messages ||--o| jobs : "spawns"

    media_assets ||--o{ media_assets : "animates_from (source_asset_id)"
    media_assets ||--o| jobs : "produced_by"
    media_assets ||--o| share_links : "shared_via"

    threads {
        text id PK "ULID / UUID"
        text title "Auto-generated or user-renamed"
        integer is_showcase "Boolean (0/1), default 0"
        integer created_at "Unix epoch ms"
        integer updated_at "Unix epoch ms"
    }

    messages {
        text id PK "ULID / UUID"
        text thread_id FK "References threads.id (CASCADE)"
        text role "user | assistant | system"
        text command "null | imagine | video | animate"
        text content "Rendered markdown or status text"
        text original_prompt "Raw user prompt"
        text enhanced_prompt "Populated only if Enhance button clicked"
        text flags_json "Parsed --ar, --style, --steps"
        text provider_used "e.g., gemini, groq, cloudflare, hf-zerogpu"
        text model_used "Exact model or Space ID"
        text fallback_reason "Null unless auto-fallback triggered"
        integer created_at "Unix epoch ms"
    }

    media_assets {
        text id PK "ULID / UUID"
        text thread_id FK "Nullable, references threads.id (SET NULL)"
        text message_id FK "Nullable, references messages.id (SET NULL)"
        text source_asset_id FK "Self-FK for /animate I2V source image"
        text type "image | video | upload"
        text file_path "Relative path under /app/data/media"
        text poster_path "Optional static frame for Low-Data Mode"
        text mime_type "image/png, image/webp, video/mp4"
        integer file_size_bytes "Used for Admin disk meter"
        integer width "Pixel width"
        integer height "Pixel height"
        real duration_sec "Nullable, videos only"
        text prompt "Final prompt used"
        text enhanced_prompt "Nullable, for Showcase/Share display"
        text provider_used "Provider that generated the asset"
        text model_used "Model or Space ID"
        integer is_pinned "Boolean (0/1), protects from 24h cron"
        integer is_showcase "Boolean (0/1), visible to visitors"
        text status "active | expired | deleted"
        integer expires_at "Nullable Unix epoch ms (unpinned videos)"
        integer created_at "Unix epoch ms"
    }

    jobs {
        text id PK "ULID / UUID"
        text thread_id FK "References threads.id (CASCADE)"
        text message_id FK "Nullable, references messages.id (SET NULL)"
        text media_asset_id FK "Nullable, populated when status=ready"
        text source_asset_id FK "Nullable, input image for i2v"
        text job_type "image | t2v | i2v"
        text status "queued | processing | ready | failed | cancelled"
        text provider_used "Active or final provider"
        text model_used "Active or final model/Space"
        integer queue_position "Nullable, from Gradio SSE"
        text progress_message "Human-readable status for Queue Panel"
        text error_message "Nullable, failure reason"
        text payload_json "Prompt, flags, and retry metadata"
        integer started_at "Nullable Unix epoch ms"
        integer completed_at "Nullable Unix epoch ms"
        integer created_at "Unix epoch ms"
        integer updated_at "Unix epoch ms"
    }

    share_links {
        text id PK "ULID / UUID"
        text slug UK "Short URL-safe slug for /s/[slug]"
        text media_asset_id FK "Unique, references media_assets.id (CASCADE)"
        integer show_prompt "Boolean (0/1), default 1"
        integer view_count "Integer, default 0"
        integer created_at "Unix epoch ms"
    }

    daily_usage {
        text id PK "Composite key: YYYY-MM-DD:provider:modality"
        text usage_date "YYYY-MM-DD (UTC)"
        text provider "gemini | groq | openrouter | cloudflare | hf-zerogpu | pollinations"
        text modality "text | image | video"
        integer request_count "Total calls today"
        real units_used "Neurons, seconds, or tokens estimate"
        text unit_type "requests | neurons | seconds | tokens"
        integer last_error_at "Nullable Unix epoch ms"
        text last_error_code "Nullable, e.g., 429, 503"
        integer updated_at "Unix epoch ms"
    }

    system_settings {
        text key PK "Setting identifier"
        text value "JSON-encoded string value"
        integer updated_at "Unix epoch ms"
    }
```

---

## 2. Entity Responsibilities & PRD Alignment

| Entity | Purpose | Mapped PRD Requirements |
|---|---|---|
| **`threads`** | Groups chat conversations in the left sidebar and controls which threads appear in Visitor Read-Only Showcase mode (`is_showcase`). | `FR-02.5`, `FR-09.1`, `FR-09.2` |
| **`messages`** | Stores user prompts, slash commands, parsed CLI flags, assistant text responses, optional on-demand enhanced prompt diffs, and provider failover metadata. | `FR-02`, `FR-03`, `FR-06.2` |
| **`media_assets`** | Central registry for all generated images, generated videos, and uploaded I2V reference images stored on `/app/data/media`. Tracks retention (`expires_at`, `status`), protection (`is_pinned`, `is_showcase`), and lineage (`source_asset_id`). | `FR-04`, `FR-05.4`, `FR-08`, `FR-09` |
| **`jobs`** | Backs the in-process async worker and `/api/jobs/stream` SSE feed. Persists queue state across browser refreshes and container restarts. | `FR-05`, `FR-06.2` |
| **`share_links`** | Maps short public URLs (`/s/[slug]`) to a single `media_asset`. Creating a row triggers automatic pinning on `media_assets` when `auto_pin_shared_links` is enabled. | `FR-08.6` |
| **`daily_usage`** | Powers the top Provider Status & Quota HUD by tracking daily Admin Pool consumption (e.g., Cloudflare Neurons, HF ZeroGPU seconds, Gemini/Groq calls) and recent `429`/`503` failovers. | `FR-06.2`, `FR-07` |
| **`system_settings`** | Stores Admin-only Tab 4 settings (`video_retention_hours`, `auto_pin_shared_links`, `showcase_enabled`). | `FR-08.3`, `FR-10 (Tab 4)` |

---

## 3. Key Relationships & Referential Integrity Rules

1. **Thread Deletion (`threads` → `messages`, `jobs`, `media_assets`):**
   * Deleting a thread **cascades** (`ON DELETE CASCADE`) to its `messages` and `jobs`.
   * `media_assets.thread_id` uses `ON DELETE SET NULL` so pinned, showcased, or publicly shared assets in `/gallery` and `/s/[slug]` are **not accidentally destroyed** when cleaning up old chat threads.
2. **Image-to-Video Lineage (`media_assets` → `media_assets`):**
   * Self-referencing `source_asset_id` links an `/animate` video back to either a previously generated `/imagine` asset or an uploaded external image (`type = 'upload'`). Uses `ON DELETE SET NULL`.
3. **Auto-Pin on Public Share (`share_links` → `media_assets`):**
   * Enforced in a single SQLite transaction: inserting into `share_links` checks `system_settings['auto_pin_shared_links']`. If `true`, it updates the target `media_assets` row to set `is_pinned = 1` and `expires_at = NULL`.
   * If a `media_asset` is permanently deleted by the Admin, its `share_links` row cascades (`ON DELETE CASCADE`) so `/s/[slug]` cleanly returns `404`.
4. **24h Video Expiry Cron (`media_assets`):**
   * Hourly cron queries:
     `WHERE type = 'video' AND status = 'active' AND is_pinned = 0 AND is_showcase = 0 AND expires_at IS NOT NULL AND expires_at <= :now`
   * Deletes the file from `/app/data/media/videos`, sets `status = 'expired'`, and retains the row so chat history renders a clean "Video expired to save storage" placeholder.

---

## 4. Explicitly Excluded from Database (Zero-Storage Boundaries)

To enforce the hard security and architecture constraints in `PRD.md`, the following data **must never** have tables or columns in SQLite:

* **BYOK API Keys:** Stored exclusively in browser `localStorage` and transmitted per request via HTTPS headers (`x-byok-provider`, `x-byok-key`). Never persisted to SQLite or logged.
* **User Compatibility Preferences (Settings Tabs 1–3):** Theme, density, reduced motion, font scale, send keybinding, default `--ar`/`--style`/`--steps`, Low-Data Mode, and Enhance button mode are stored in browser `localStorage` so visitors and BYOK users get full customization without database writes.
* **Admin Credentials / Users Table:** Single-admin authentication validates directly against `ADMIN_PASSPHRASE` in `.env` with a stateless HMAC-signed `HttpOnly` cookie—no `users` or `sessions` table is required.