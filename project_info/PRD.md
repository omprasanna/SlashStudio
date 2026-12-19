# **PRD: SlashStudio**

**Document Purpose:** Primary Product Requirements Document (PRD.md) for **SlashStudio**, written for engineering implementation and agentic development in Antigravity. Companion specifications (ERD.md, DB\_SCHEMA.md, and API\_REQUIREMENTS.md) will build directly on the Requirement IDs (FR-XX, NFR-XX) defined below.

| Field | Value |
| :---- | :---- |
| **Product Name** | SlashStudio |
| **Version** | 1.0 (MVP) |
| **Product Type** | Self-Hosted Multimodal AI Chat & Media Studio (Web App) |
| **Core Stack** | Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui, Drizzle ORM, SQLite (better-sqlite3) |
| **Deployment** | Two-container Docker Compose (app \+ caddy) on a Linux VPS with auto-HTTPS |
| **Target Users** | Single Admin (owner/portfolio builder) \+ Public Showcase Visitors \+ Browser-BYOK Users |

## **1\. Executive Summary & Product Vision**

**SlashStudio** is a minimal, ChatGPT-clean multimodal web application that unifies **streaming text chat**, **image generation**, **text-to-video**, and **image-to-video** inside a single split-screen workspace. It is engineered to run at **\$0 recurring API cost** using strict zero-credit-card free APIs, resilient multi-provider auto-fallback routing, and a zero-storage **Bring Your Own Key (BYOK)** engine for visitors or quota overflow.  
Unlike serverless prototypes that break on long-running video generation timeouts, SlashStudio runs inside a lean Dockerized Node.js container on a Linux VPS, enabling an in-process async job queue, live Server-Sent Events (SSE) progress updates, local media streaming, and automated disk-saving video expiration.

## **2\. Goals, Non-Goals & Hard Constraints**

### **Primary Goals**

* Deliver a fast, minimal, keyboard-first chat experience driven by slash commands (/imagine, /video, /animate) and optional CLI flags (--ar, \--style, \--steps).  
* Keep generation costs strictly **\$0** with zero credit-card API dependencies on the default server pool.  
* Protect the Admin's free API quotas while still letting portfolio visitors explore curated generations in **Read-Only Showcase Mode** or test live generation using **Browser-Only BYOK**.  
* Provide transparent real-time feedback: live token streaming, live async video queue status, and a top HUD displaying provider health and estimated remaining daily quotas.  
* Conserve VPS disk space automatically by expiring unpinned videos after **24 hours** (configurable), while permanently preserving pinned assets, showcase items, and publicly shared links.

### **Non-Goals (Out of Scope for v1)**

* Multi-tenant SaaS user registration, OAuth login, billing, or payment gateways.  
* External message brokers (Redis, RabbitMQ, BullMQ) or paid cloud object storage (S3/R2).  
* Automatic background prompt rewriting without explicit user action.  
* Audio/music generation, voice chat, or multi-user real-time collaborative threads.

### **Hard Engineering Constraints (Must Not Violate)**

> 1. **No Auto-Enhance:** Prompts must **never** be automatically enhanced in the background. Enhancement runs strictly on demand when the user clicks the **Enhance** button in the input bar.  
> 2. **Zero-Persistence BYOK:** User-supplied BYOK keys must stay exclusively in browser localStorage, transmit over HTTPS via request headers per call, execute strictly in memory on the server, and **never** be written to SQLite, disk, or application logs.  
> 3. **Zero-Card Default Providers:** Every default server-side .env provider must operate without requiring a credit card.  
> 4. **Auto-Pin on Share:** Creating a public /s/\[slug\] link must automatically mark the asset as pinned (is\_pinned \= true) by default so shared portfolio links never expire.  
> 5. **Lean Resource Footprint:** Entire Docker stack (app \+ caddy) should remain lightweight enough for a low-RAM Linux VPS (target idle RAM under 400 MB).

## **3\. User Personas & Access Modes**

SlashStudio operates in three distinct runtime modes determined by the session cookie and browser localStorage:

| Mode | Trigger Condition | Capabilities | API Key Source | Persistence |
| :---- | :---- | :---- | :---- | :---- |
| **Admin Mode** | Valid signed HttpOnly session cookie (from .env passphrase login) | Full chat, /imagine, /video, /animate, prompt enhancer, pin/unpin, delete, create /s/\[slug\] share links, manage Showcase, edit Admin Storage Settings | Server .env free pool (with optional local BYOK override) | Full SQLite \+ VPS disk persistence |
| **Visitor Showcase Mode** | Unauthenticated \+ no BYOK keys set | Browse curated showcase threads, inspect Original vs. Enhanced prompt diffs, view gallery, play videos, open /s/\[slug\] links; generation input locked with CTA to add BYOK keys | None (read-only) | Read-only from SQLite |
| **Visitor BYOK Mode** | Unauthenticated \+ valid BYOK key(s) saved in localStorage | Live text chat, /imagine, /video, /animate, and on-demand prompt enhancer using own keys | Request headers from browser localStorage | Ephemeral/local browser session; never consumes Admin .env pool or server quota |

## **4\. Functional Requirements**

### **FR-01: Single-Admin .env Authentication**

* **FR-01.1:** Admin authenticates on /login (or Login Modal) using a single passphrase configured via ADMIN\_PASSPHRASE in .env.  
* **FR-01.2:** Server verifies the passphrase using a timing-safe comparison (crypto.timingSafeEqual) and issues an HMAC-signed HttpOnly, SameSite=Lax, Secure (in production) session cookie.  
* **FR-01.3:** Login endpoint enforces basic IP rate limiting (e.g., max 5 failed attempts per 15 minutes) to prevent brute-force attacks.  
* **FR-01.4:** Admin can sign out from Settings or the sidebar menu, clearing the session cookie immediately.

### **FR-02: Chat Workspace & Slash-Command Engine**

* **FR-02.1:** Standard messages (no leading /) stream text responses token-by-token via SSE with Markdown, syntax-highlighted code blocks, and copy buttons.  
* **FR-02.2:** Typing / at the start of the input opens a keyboard-navigable autocomplete popover (Arrow Up/Down, Tab/Enter to accept, Esc to dismiss) showing:  
  * /imagine \[prompt\] — Generate an image from text.  
  * /video \[prompt\] — Generate a video from text (T2V).  
  * /animate \[motion prompt\] — Animate a generated or uploaded image (I2V).  
* **FR-02.3:** The command parser supports inline CLI flags anywhere after the command:  
  * \--ar \[1:1 \| 16:9 \| 9:16 \| 4:3\] (aspect ratio)  
  * \--style \[none \| cinematic \| photorealistic \| anime \| illustration\] (style preset)  
  * \--steps \[4 \| 8\] (image quality/speed tradeoff for Cloudflare FLUX)  
* **FR-02.4:** Unspecified flags fall back to the user's saved defaults from Settings (Tab 2). Invalid flags display a subtle inline validation hint without erasing the user's prompt.  
* **FR-02.5:** Chat history sidebar (Admin mode) supports creating new threads, switching threads, renaming threads, deleting threads, and marking a thread as **Showcase** (is\_showcase).

### **FR-03: On-Demand Prompt Enhancer**

* **FR-03.1:** The chat input bar includes an explicit **Enhance** button (sparkle icon) positioned beside the Send button.  
* **FR-03.2:** Clicking **Enhance** sends the current draft text, active slash command context (/imagine, /video, /animate), parsed flags, and any attached image (for Vision-assisted /animate motion prompts) to the active fast text provider.  
* **FR-03.3:** Default behavior displays an inline **Original vs. Enhanced** preview card above the input box with editable enhanced text and three actions: **Use Enhanced**, **Keep Original**, and **Regenerate**.  
* **FR-03.4:** Users who prefer fewer clicks can switch Enhance Mode in Settings to **Direct Replace with Undo**, which swaps the input text in place and displays a one-click **Undo** pill.  
* **FR-03.5:** Submitting a message directly via Send or Enter **never** triggers enhancement automatically.

### **FR-04: Image Generation & Image-to-Video (I2V)**

* **FR-04.1:** Submitting /imagine dispatches an image generation request through the Image Provider Router, saves the resulting image to /app/data/media/images, logs metadata (prompt, enhanced prompt if used, provider, model, aspect ratio, steps), and renders the image inline in chat and in the Right Media Gallery.  
* **FR-04.2:** Every generated image (both inline in chat and in the Gallery) includes a **One-Click Animate** action button. Clicking it attaches that image asset to the input bar, prefills /animate , and focuses the input so the user can optionally add motion instructions or click Enhance before sending.  
* **FR-04.3:** Users can attach/upload any external image (PNG, JPG, WebP; max 10 MB) via drag-and-drop, clipboard paste, or the paperclip button to trigger /animate (Image-to-Video).

### **FR-05: Async Video Job Queue & Live SSE Progress**

* **FR-05.1:** Submitting /video or /animate immediately creates a persistent job record (queued), returns a job ID without blocking the HTTP request, and pushes the job to an in-process background worker.  
* **FR-05.2:** An SSE stream (/api/jobs/stream) pushes real-time job state transitions to the UI:  
  * queued → processing (including upstream Gradio queue position / elapsed time when available) → ready or failed.  
* **FR-05.3:** The right-side **Job Queue Panel** displays active and recent jobs with live progress indicators, provider badge, cancel/retry buttons (for failed jobs), and click-to-jump to the completed video.  
* **FR-05.4:** Completed videos are downloaded from upstream providers and stored locally in /app/data/media/videos (alongside an extracted or linked poster frame for Low-Data Mode), then served via /api/media/\[id\] with full HTTP Range header support for smooth scrubbing.

### **FR-06: Multi-Provider Router, Auto-Fallback & Browser-Only BYOK**

* **FR-06.1:** Each modality (Text, Image, Video) implements a unified TypeScript provider interface so adapters are swappable without touching UI or route code.  
* **FR-06.2:** When a provider returns HTTP 429 (rate limit), 503 (unavailable), exceeds timeout, or hits the local daily cap counter, the router automatically retries with the next provider in the configured fallback chain and logs the failover reason in the job/message metadata.  
* **FR-06.3:** If all free providers in the chain are exhausted, the UI shows a non-destructive toast/banner naming the exhausted providers and offering a one-click button to open the **BYOK Key Vault** tab in Settings.  
* **FR-06.4:** In BYOK mode, the frontend reads keys from localStorage and attaches them only to requests targeting that provider via dedicated HTTPS headers (x-byok-provider, x-byok-key, plus optional x-byok-account-id for Cloudflare).

### **FR-07: Live Provider Status & Quota HUD**

* **FR-07.1:** A slim top HUD bar displays:  
  * Active mode badge (**Admin Pool** / **BYOK** / **Showcase**).  
  * Compact status dots for Text, Image, and Video primary providers (Green: Ready, Amber: Fallback Active / Low Quota, Red: Exhausted).  
  * Estimated remaining daily free quotas tracked locally (e.g., Cloudflare Neurons remaining out of 10,000, HF ZeroGPU seconds remaining out of 300s, Gemini/Groq daily call count).  
* **FR-07.2:** Clicking any HUD indicator opens a popover with per-provider reset times, recent failover events, and a shortcut to Provider Settings.

### **FR-08: Split-Screen Gallery, Retention Cron & Public Share Links**

* **FR-08.1:** The right pane of / houses a collapsible **Live Media Gallery** (filterable by Current Thread vs. All Media) stacked with or tabbed alongside the **Async Job Queue Panel**.  
* **FR-08.2:** A dedicated /gallery page provides a full-width filterable media grid with filters: All, Images, Videos, Pinned, and Expiring Soon.  
* **FR-08.3:** Every unpinned video receives an expires\_at timestamp calculated from the Admin retention setting (default: **24 hours** from completion). Unpinned video cards display a subtle countdown badge (e.g., Expires in 18h).  
* **FR-08.4:** An hourly node-cron background job deletes expired video files from /app/data/media/videos and updates their status to expired (keeping the chat message intact with a clean "Video expired to save storage" placeholder card rather than broken media tags).  
* **FR-08.5:** Assets with is\_pinned \= true or is\_showcase \= true are **strictly protected** from cleanup.  
* **FR-08.6:** Clicking **Copy Share Link** generates a unique short URL (/s/\[slug\]). When the Admin setting **Auto-Pin Shared Links** is enabled (ON by default), creating /s/\[slug\] automatically sets is\_pinned \= true and clears expires\_at.

### **FR-09: Read-Only Portfolio Showcase**

* **FR-09.1:** Admin can toggle is\_showcase on any thread or individual media asset.  
* **FR-09.2:** Unauthenticated visitors landing on / automatically view the curated Showcase threads and Showcase media gallery in the full SlashStudio UI.  
* **FR-09.3:** A slim, non-intrusive banner informs visitors: *"Viewing Portfolio Showcase — Add your own free API keys (BYOK) to generate live"* with quick actions for **Add BYOK Keys** and **Admin Login**.

### **FR-10: User Compatibility & Admin Settings (/settings)**

Settings are divided into **3 Browser-Local Tabs** (stored in localStorage, available to everyone) and **1 Admin-Only Tab** (persisted in SQLite, visible only when authenticated as Admin).

#### **Tab 1: Appearance & Accessibility *(Local)***

* **Theme:** System / Dark / Light  
* **Layout Density:** Comfortable / Compact  
* **Split-Screen Behavior:** Auto-open right panel on media generation (On / Off), default split ratio (50/50 / 65/35)  
* **Reduced Motion:** Disables queue pulse animations and video hover-autoplay (On / Off, respects OS prefers-reduced-motion by default)  
* **Font Size Scale:** Small (14px) / Default (15px) / Large (17px)  
* **Send Keybinding:** Enter to send (Shift+Enter newline) / Ctrl/Cmd+Enter to send

#### **Tab 2: Generation & Media Compatibility *(Local)***

* **Default Aspect Ratio (--ar):** 1:1 / 16:9 / 9:16 / 4:3  
* **Default Style Preset (--style):** None / Cinematic / Photorealistic / Anime / Illustration  
* **Default Image Steps (--steps):** Fast (4 steps) / Balanced (8 steps)  
* **Prompt Enhancer Mode:** Original vs. Enhanced preview card *(default)* / Direct replace with Undo  
* **Bandwidth Saver / Low-Data Mode:** Render static video poster frames first and stream MP4 only on click (On / Off)  
* **Video Playback Controls:** Muted autoplay on hover (On / Off), Loop playback (On / Off)

#### **Tab 3: Providers & Browser-Only BYOK *(Local)***

* **Active Key Mode:** Indicator & switcher between Showcase (Read-Only), Admin Free Pool *(if authenticated)*, and Browser BYOK  
* **Key Vault (localStorage only):** Masked inputs for Google Gemini, Groq, OpenRouter, Cloudflare Workers AI (Token \+ Account ID), Hugging Face Token, and optional BYOK-only adapters (Fal, Replicate, OpenAI)  
* **Key Testing & Safety:** Per-provider **Test Key** ping button and a global **Wipe All Local Keys** button  
* **Preferred Provider Override:** Auto-Fallback Chain (Recommended) or pin a specific provider per modality (Text, Image, Video)  
* **Quota HUD Visibility:** Show / Hide top status HUD bar

#### **Tab 4: Storage, Retention & Showcase *(Admin Only — SQLite)***

* **Unpinned Video Auto-Expiry:** 12h / 24h *(default)* / 48h / 72h / Never  
* **Auto-Pin Shared Links:** Automatically pin any media asset when /s/\[slug\] is created (On by default)  
* **Disk Usage & Cleanup:** Live /app/data/media storage meter (MB/GB used), count of expiring videos, and manual **Run Cleanup Now** trigger  
* **Public Showcase Controls:** Master toggle to enable/disable Read-Only Showcase for visitors \+ quick list of showcased threads/assets  
* **Admin Session:** Active login status \+ **Sign Out** button

## **5\. Page Map & Stitch UI Blueprint**

These **6 screens** define the complete frontend surface area for Stitch design generation and Next.js App Router implementation:

| \# | Route / View | Primary Layout & Key Components | Required UI States |
| :---- | :---- | :---- | :---- |
| **1** | / — **Main Split Workspace (Admin & BYOK)** | Top Provider Quota HUD; Collapsible left thread sidebar; Center chat stream with inline media cards & One-Click Animate; Bottom input bar with / autocomplete popover, image attach, **Enhance** button, and Send; Inline **Original vs. Enhanced** preview card above input; Right collapsible split panel (Live Media Gallery \+ Async Job Queue). | Empty chat (command quick-chips), Streaming text, Enhance diff preview, Job queued/processing, Rate-limit fallback toast, Mobile single-pane drawer |
| **2** | / — **Visitor Showcase View (Unauthenticated)** | Same minimal ChatGPT-clean shell as Screen 1; Non-intrusive top Showcase banner; Curated showcase threads in sidebar; Disabled composer with clear CTA ("Add BYOK Keys to Generate"). | Showcase active, Showcase empty/disabled fallback |
| **3** | /settings — **Settings (Page or Large Modal)** | Clean left-nav or top-tabbed container hosting Tab 1 (Appearance), Tab 2 (Generation), Tab 3 (Providers & BYOK Vault), and Tab 4 (Admin Storage & Showcase, conditionally rendered). | Unsaved changes indicator, Key test success/error badge, Cleanup running state |
| **4** | /gallery — **Full Media Library** | Top filter bar (All, Images, Videos, Pinned, Expiring Soon) \+ search input; Responsive masonry/aspect grid; Hover/card actions (One-Click Animate, Pin, Copy Share Link, Download, Delete); Lightbox viewer modal. | Empty gallery, Low-Data poster mode, Expired placeholder card, Copied-link confirmation |
| **5** | /s/\[slug\] — **Public Share Page** | Minimal centered showcase layout; High-res image or HTML5 video player (with scrubbing & loop); Collapsible Prompt Info card (Original prompt, Enhanced prompt if used, model/provider badge, aspect ratio); Download button \+ "Built with SlashStudio" CTA back to /. | Active image, Active video, Invalid/deleted slug (clean 404), Open Graph / Twitter Card metadata |
| **6** | /login — **Admin Login** | Minimal centered card matching SlashStudio's aesthetic; Single masked Passphrase field, submit button, "Back to Showcase" link. | Default, Verifying spinner, Invalid passphrase error, Rate-limited cooldown message |

## **6\. Zero-Credit-Card Provider Matrix**

| Modality | Priority 1 (Primary) | Priority 2 (Fallback 1\) | Priority 3 (Fallback 2\) | BYOK-Only Extensions |
| :---- | :---- | :---- | :---- | :---- |
| **Text & On-Demand Enhancer** | **Google AI Studio** (Gemini Flash / Flash-Lite — also Vision for /animate uploads) | **Groq** (fast open-weight models) | **OpenRouter** (:free routed models) | OpenAI, Anthropic, Custom OpenAI-compatible base URL |
| **Image (/imagine)** | **Cloudflare Workers AI** (flux-1-schnell / FLUX.2 \[klein\], 10,000 Neurons/day) | **HF ZeroGPU Image Space** via @gradio/client | **Pollinations** (free tier) | Fal, Replicate, OpenAI Image |
| **Video (/video, /animate)** | **HF ZeroGPU Spaces** via @gradio/client (Wan 2.1 / Wan 2.2 / LTX-Video T2V & I2V, 5 min/day free compute) | Secondary configurable public ZeroGPU Space IDs (env array) | Optional template fallback or graceful BYOK prompt | HF PRO Token (40 min/day), Fal, Replicate, Runway |

## **7\. Non-Functional Requirements**

* **NFR-01 (Streaming Reliability):** Caddy reverse proxy must configure flush\_interval \-1 so SSE text chunks and /api/jobs/stream queue events flush immediately with zero proxy buffering.  
* **NFR-02 (Security & Secret Hygiene):**  
  * BYOK headers must be stripped from all error logs, telemetry, and server console output.  
  * Uploaded images for /animate must be validated by MIME type and magic bytes, capped at 10 MB, and sanitized against path traversal when written to /app/data/media/uploads.  
  * Public /s/\[slug\] endpoints must only expose explicitly shared assets—never leak internal file paths, private threads, or .env configuration.  
* **NFR-03 (Performance & Compatibility):**  
  * Responsive layout across desktop (split-screen) and mobile viewports (bottom sheet or tabbed toggle for Gallery & Queue).  
  * Video endpoints (/api/media/\[id\]) must support HTTP 206 Partial Content byte-range requests so browsers can seek smoothly without buffering the entire file.  
  * Keyboard accessibility for / autocomplete, Enhance trigger, modal focus trapping, and Reduced Motion compliance.  
* **NFR-04 (Deployment Simplicity):**  
  * Single docker compose up \-d starts both app (Next.js standalone Node 22\) and caddy (automatic HTTPS via Let's Encrypt).  
  * Single bind-mounted directory (./data:/app/data) stores both the SQLite database file and /media subdirectories for effortless backup and migration.

## **8\. Edge Cases & Acceptance Criteria**

Antigravity should verify every criterion below before marking v1 complete:

> 1. **Prompt Enhancer Control:** Typing /imagine cyberpunk cat \--ar 16:9 and pressing Enter generates immediately using the exact user prompt—zero enhancer calls fire unless the **Enhance** button was explicitly clicked.  
> 2. **Enhance Preview Fidelity:** Clicking **Enhance** on /animate with an uploaded image produces a motion-focused prompt without stripping the user's \--ar or \--style flags, and allows editing or reverting to Original before submitting.  
> 3. **Provider Failover:** Simulating a 429 error on Primary Text or Primary Image seamlessly switches to Fallback 1, updates the HUD status badge, and records which provider actually fulfilled the generation.  
> 4. **BYOK Zero-Storage Guarantee:** Sending a request with BYOK headers succeeds for an unauthenticated visitor while SQLite contains zero rows/columns referencing the key and docker logs contains zero occurrences of the key string.  
> 5. **Async Queue Resilience:** Refreshing the browser mid-video-generation reconnects to /api/jobs/stream and restores the active job card in the Right Queue Panel without losing the generated video.  
> 6. **Retention vs. Pinning Safety:** Running the cleanup cron deletes an unpinned video whose expires\_at has passed, replaces its inline player with a clean "Expired" state, and leaves any video with is\_pinned \= true or a /s/\[slug\] share link untouched on disk.  
> 7. **Showcase Isolation:** Unauthenticated visitors without BYOK keys cannot invoke any generation endpoint (401/403 enforced server-side) and can only read threads/assets marked is\_showcase \= true.

## **9\. Implementation Roadmap & Companion Docs**

> 1. **Specification Phase (Current):**  
   * PRD.md *(this document)*  
   * ERD.md & DB\_SCHEMA.md *(next — Drizzle SQLite tables, relations, indexes)*  
   * API\_REQUIREMENTS.md *(next — REST routes, SSE event contracts, BYOK headers, error schemas)*  
> 2. **Design Phase (Stitch):**  
   * Generate all 6 UI screens from Section 5 in Stitch using a unified minimal dark/light ChatGPT-clean design system.  
> 3. **Build Phase (Antigravity):**  
   * Milestone 1: Next.js \+ Drizzle SQLite \+ .env Auth \+ Docker Compose & Caddyfile.  
   * Milestone 2: Provider Router (Text, Image, Video) \+ Auto-Fallback \+ BYOK Header Middleware \+ Quota HUD.  
   * Milestone 3: Split Workspace UI \+ / Command Parser \+ On-Demand Enhance Button \+ One-Click Animate.  
   * Milestone 4: In-Process Video Queue \+ SSE Stream \+ 24h Expiry Cron \+ /gallery \+ /s/\[slug\] Share Pages \+ 4-Tab Settings.