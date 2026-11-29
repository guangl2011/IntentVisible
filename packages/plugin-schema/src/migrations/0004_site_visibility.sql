CREATE TABLE `visibility_prompt_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`version` integer NOT NULL,
	`provenance` text NOT NULL,
	`map_id` text NOT NULL,
	`map_version` integer NOT NULL,
	`language` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `visibility_prompt_sets_shop_version_uq` ON `visibility_prompt_sets` (`shop_id`,`version`);--> statement-breakpoint
CREATE INDEX `visibility_prompt_sets_shop_idx` ON `visibility_prompt_sets` (`shop_id`);--> statement-breakpoint
CREATE TABLE `visibility_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`version` integer NOT NULL,
	`prompt_set_id` text NOT NULL,
	`prompt_set_version` integer NOT NULL,
	`status` text NOT NULL,
	`provenance` text NOT NULL,
	`engines` text NOT NULL,
	`attempts` text NOT NULL,
	`window_start` text NOT NULL,
	`window_end` text,
	`brand_domain` text,
	`error` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `visibility_runs_shop_version_uq` ON `visibility_runs` (`shop_id`,`version`);--> statement-breakpoint
CREATE INDEX `visibility_runs_shop_idx` ON `visibility_runs` (`shop_id`);