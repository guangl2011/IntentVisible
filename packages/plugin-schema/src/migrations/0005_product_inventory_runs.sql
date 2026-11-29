CREATE TABLE `product_inventory_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`version` integer NOT NULL,
	`site_url` text NOT NULL,
	`page_count` integer NOT NULL,
	`provenance` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_inventory_runs_shop_version_uq` ON `product_inventory_runs` (`shop_id`,`version`);--> statement-breakpoint
CREATE INDEX `product_inventory_runs_shop_idx` ON `product_inventory_runs` (`shop_id`);