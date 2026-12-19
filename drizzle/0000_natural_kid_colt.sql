CREATE TABLE `daily_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`usage_date` text NOT NULL,
	`provider` text NOT NULL,
	`modality` text NOT NULL,
	`request_count` integer DEFAULT 0 NOT NULL,
	`units_used` real DEFAULT 0 NOT NULL,
	`unit_type` text NOT NULL,
	`last_error_at` integer,
	`last_error_code` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_usage_date` ON `daily_usage` (`usage_date`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`message_id` text,
	`media_asset_id` text,
	`source_asset_id` text,
	`job_type` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`provider_used` text,
	`model_used` text,
	`queue_position` integer,
	`progress_message` text,
	`error_message` text,
	`payload_json` text NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`media_asset_id`) REFERENCES `media_assets`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`source_asset_id`) REFERENCES `media_assets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_jobs_status_created` ON `jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_jobs_thread` ON `jobs` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `media_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text,
	`message_id` text,
	`source_asset_id` text,
	`type` text NOT NULL,
	`file_path` text NOT NULL,
	`poster_path` text,
	`mime_type` text NOT NULL,
	`file_size_bytes` integer DEFAULT 0 NOT NULL,
	`width` integer,
	`height` integer,
	`duration_sec` real,
	`prompt` text,
	`enhanced_prompt` text,
	`provider_used` text,
	`model_used` text,
	`is_pinned` integer DEFAULT false NOT NULL,
	`is_showcase` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`source_asset_id`) REFERENCES `media_assets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_media_thread` ON `media_assets` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_media_gallery_filter` ON `media_assets` (`type`,`status`,`is_pinned`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_media_showcase` ON `media_assets` (`is_showcase`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_media_expiry_cron` ON `media_assets` (`type`,`status`,`is_pinned`,`is_showcase`,`expires_at`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`role` text NOT NULL,
	`command` text,
	`content` text DEFAULT '' NOT NULL,
	`original_prompt` text,
	`enhanced_prompt` text,
	`flags_json` text,
	`provider_used` text,
	`model_used` text,
	`fallback_reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_messages_thread_created` ON `messages` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `share_links` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`media_asset_id` text NOT NULL,
	`show_prompt` integer DEFAULT true NOT NULL,
	`view_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`media_asset_id`) REFERENCES `media_assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_share_slug` ON `share_links` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_share_media_asset` ON `share_links` (`media_asset_id`);--> statement-breakpoint
CREATE TABLE `system_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `threads` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text DEFAULT 'New Chat' NOT NULL,
	`is_showcase` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_threads_updated_at` ON `threads` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_threads_showcase` ON `threads` (`is_showcase`,`updated_at`);