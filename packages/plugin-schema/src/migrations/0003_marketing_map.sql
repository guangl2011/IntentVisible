CREATE TABLE `marketing_map` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`version` integer NOT NULL,
	`provenance` text NOT NULL,
	`kb_id` text NOT NULL,
	`kb_version` integer NOT NULL,
	`graph` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `marketing_map_shop_version_uq` ON `marketing_map` (`shop_id`,`version`);--> statement-breakpoint
CREATE INDEX `marketing_map_shop_idx` ON `marketing_map` (`shop_id`);