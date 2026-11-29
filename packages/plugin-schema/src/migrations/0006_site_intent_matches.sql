CREATE TABLE `site_intent_matches` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`version` integer NOT NULL,
	`map_id` text NOT NULL,
	`map_version` integer NOT NULL,
	`inventory_run_id` text NOT NULL,
	`inventory_version` integer NOT NULL,
	`provenance` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_intent_matches_shop_version_uq` ON `site_intent_matches` (`shop_id`,`version`);--> statement-breakpoint
CREATE INDEX `site_intent_matches_shop_idx` ON `site_intent_matches` (`shop_id`);
