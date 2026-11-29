CREATE TABLE `brand_knowledge` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`source` text NOT NULL,
	`version` integer NOT NULL,
	`provenance` text NOT NULL,
	`char_count` integer NOT NULL,
	`storage_ref` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brand_knowledge_shop_version_uq` ON `brand_knowledge` (`shop_id`,`version`);--> statement-breakpoint
CREATE INDEX `brand_knowledge_shop_idx` ON `brand_knowledge` (`shop_id`);