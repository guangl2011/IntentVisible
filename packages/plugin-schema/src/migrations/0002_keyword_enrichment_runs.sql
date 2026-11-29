CREATE TABLE `keyword_enrichment_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`version` integer NOT NULL,
	`source` text NOT NULL,
	`keyword_count` integer NOT NULL,
	`provenance` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `keyword_enrichment_runs_shop_version_uq` ON `keyword_enrichment_runs` (`shop_id`,`version`);--> statement-breakpoint
CREATE INDEX `keyword_enrichment_runs_shop_idx` ON `keyword_enrichment_runs` (`shop_id`);