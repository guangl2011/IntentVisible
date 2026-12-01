CREATE TABLE `intent_library_records` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `shop_id` text NOT NULL,
  `intent_id` text NOT NULL,
  `intent_version` integer NOT NULL,
  `review_status` text NOT NULL,
  `priority_tier` text,
  `payload` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `intent_library_records_shop_intent_version_uq` ON `intent_library_records` (`shop_id`,`intent_id`,`intent_version`);--> statement-breakpoint
CREATE INDEX `intent_library_records_shop_idx` ON `intent_library_records` (`shop_id`);--> statement-breakpoint
CREATE INDEX `intent_library_records_shop_status_idx` ON `intent_library_records` (`shop_id`,`review_status`);--> statement-breakpoint
CREATE TABLE `intent_library_audit` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `shop_id` text NOT NULL,
  `intent_id` text NOT NULL,
  `from_version` integer NOT NULL,
  `to_version` integer NOT NULL,
  `change_source` text NOT NULL,
  `patch` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `intent_library_audit_shop_intent_idx` ON `intent_library_audit` (`shop_id`,`intent_id`);
