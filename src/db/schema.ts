import { relations } from "drizzle-orm";
import {
  pgTable,
  text,
  integer,
  bigint,
  doublePrecision,
  boolean,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const threads = pgTable(
  "threads",
  {
    id: text("id").primaryKey(), // ULID
    title: text("title").notNull().default("New Chat"),
    isShowcase: boolean("is_showcase").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(), // Unix epoch ms
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_threads_updated_at").on(t.updatedAt),
    index("idx_threads_showcase").on(t.isShowcase, t.updatedAt),
  ]
);

export const messages = pgTable(
  "messages",
  {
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
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_messages_thread_created").on(t.threadId, t.createdAt)]
);

export const mediaAssets = pgTable(
  "media_assets",
  {
    id: text("id").primaryKey(), // ULID
    threadId: text("thread_id").references(() => threads.id, {
      onDelete: "set null",
    }),
    messageId: text("message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    sourceAssetId: text("source_asset_id").references(
      (): AnyPgColumn => mediaAssets.id,
      { onDelete: "set null" }
    ), // Self-ref for /animate I2V lineage
    type: text("type", { enum: ["image", "video", "upload"] }).notNull(),
    filePath: text("file_path").notNull(), // Blob pathname (e.g. images/..., videos/..., uploads/...)
    posterPath: text("poster_path"), // Static frame blob pathname for Low-Data Mode
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" })
      .notNull()
      .default(0),
    width: integer("width"),
    height: integer("height"),
    durationSec: doublePrecision("duration_sec"),
    prompt: text("prompt"),
    enhancedPrompt: text("enhanced_prompt"),
    providerUsed: text("provider_used"),
    modelUsed: text("model_used"),
    isPinned: boolean("is_pinned").notNull().default(false),
    isShowcase: boolean("is_showcase").notNull().default(false),
    status: text("status", { enum: ["active", "expired", "deleted"] })
      .notNull()
      .default("active"),
    expiresAt: bigint("expires_at", { mode: "number" }), // Nullable Unix epoch ms (unpinned videos)
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_media_thread").on(t.threadId, t.createdAt),
    index("idx_media_gallery_filter").on(t.type, t.status, t.isPinned, t.createdAt),
    index("idx_media_showcase").on(t.isShowcase, t.status, t.createdAt),
    index("idx_media_expiry_cron").on(
      t.type,
      t.status,
      t.isPinned,
      t.isShowcase,
      t.expiresAt
    ),
  ]
);

export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(), // ULID
    threadId: text("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    mediaAssetId: text("media_asset_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),
    sourceAssetId: text("source_asset_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),
    jobType: text("job_type", { enum: ["image", "t2v", "i2v"] }).notNull(),
    status: text("status", {
      enum: ["queued", "processing", "ready", "failed", "cancelled"],
    })
      .notNull()
      .default("queued"),
    providerUsed: text("provider_used"),
    modelUsed: text("model_used"),
    queuePosition: integer("queue_position"),
    progressMessage: text("progress_message"),
    errorMessage: text("error_message"),
    payloadJson: text("payload_json").notNull(), // JSON: prompt, flags, retryCount
    startedAt: bigint("started_at", { mode: "number" }),
    completedAt: bigint("completed_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_jobs_status_created").on(t.status, t.createdAt),
    index("idx_jobs_thread").on(t.threadId, t.createdAt),
  ]
);

export const shareLinks = pgTable(
  "share_links",
  {
    id: text("id").primaryKey(), // ULID
    slug: text("slug").notNull(),
    mediaAssetId: text("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    showPrompt: boolean("show_prompt").notNull().default(true),
    viewCount: integer("view_count").notNull().default(0),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("uidx_share_slug").on(t.slug),
    uniqueIndex("uidx_share_media_asset").on(t.mediaAssetId),
  ]
);

export const dailyUsage = pgTable(
  "daily_usage",
  {
    id: text("id").primaryKey(), // Format: YYYY-MM-DD:provider:modality
    usageDate: text("usage_date").notNull(), // UTC YYYY-MM-DD
    provider: text("provider").notNull(),
    modality: text("modality", { enum: ["text", "image", "video"] }).notNull(),
    requestCount: integer("request_count").notNull().default(0),
    unitsUsed: doublePrecision("units_used").notNull().default(0),
    unitType: text("unit_type", {
      enum: ["requests", "neurons", "seconds", "tokens"],
    }).notNull(),
    lastErrorAt: bigint("last_error_at", { mode: "number" }),
    lastErrorCode: text("last_error_code"),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_usage_date").on(t.usageDate)]
);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(), // JSON-encoded value
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

// Drizzle Relations
export const threadsRelations = relations(threads, ({ many }) => ({
  messages: many(messages),
  mediaAssets: many(mediaAssets),
  jobs: many(jobs),
}));

export const messagesRelations = relations(messages, ({ one, many }) => ({
  thread: one(threads, {
    fields: [messages.threadId],
    references: [threads.id],
  }),
  mediaAssets: many(mediaAssets),
  jobs: many(jobs),
}));

export const mediaAssetsRelations = relations(mediaAssets, ({ one, many }) => ({
  thread: one(threads, {
    fields: [mediaAssets.threadId],
    references: [threads.id],
  }),
  message: one(messages, {
    fields: [mediaAssets.messageId],
    references: [messages.id],
  }),
  sourceAsset: one(mediaAssets, {
    fields: [mediaAssets.sourceAssetId],
    references: [mediaAssets.id],
    relationName: "sourceAsset",
  }),
  derivedAssets: many(mediaAssets, {
    relationName: "sourceAsset",
  }),
  producedByJobs: many(jobs, {
    relationName: "producedAsset",
  }),
  sourceForJobs: many(jobs, {
    relationName: "jobSourceAsset",
  }),
  shareLink: one(shareLinks, {
    fields: [mediaAssets.id],
    references: [shareLinks.mediaAssetId],
  }),
}));

export const jobsRelations = relations(jobs, ({ one }) => ({
  thread: one(threads, {
    fields: [jobs.threadId],
    references: [threads.id],
  }),
  message: one(messages, {
    fields: [jobs.messageId],
    references: [messages.id],
  }),
  mediaAsset: one(mediaAssets, {
    fields: [jobs.mediaAssetId],
    references: [mediaAssets.id],
    relationName: "producedAsset",
  }),
  sourceAsset: one(mediaAssets, {
    fields: [jobs.sourceAssetId],
    references: [mediaAssets.id],
    relationName: "jobSourceAsset",
  }),
}));

export const shareLinksRelations = relations(shareLinks, ({ one }) => ({
  mediaAsset: one(mediaAssets, {
    fields: [shareLinks.mediaAssetId],
    references: [mediaAssets.id],
  }),
}));

// Inferred Types
export type Thread = typeof threads.$inferSelect;
export type NewThread = typeof threads.$inferInsert;

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;

export type MediaAsset = typeof mediaAssets.$inferSelect;
export type NewMediaAsset = typeof mediaAssets.$inferInsert;

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;

export type ShareLink = typeof shareLinks.$inferSelect;
export type NewShareLink = typeof shareLinks.$inferInsert;

export type DailyUsage = typeof dailyUsage.$inferSelect;
export type NewDailyUsage = typeof dailyUsage.$inferInsert;

export type SystemSetting = typeof systemSettings.$inferSelect;
export type NewSystemSetting = typeof systemSettings.$inferInsert;
