CREATE TABLE `intent_library_jobs` (
  `id` text PRIMARY KEY NOT NULL,
  `shop_id` text NOT NULL,
  `status` text NOT NULL,
  `payload` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `intent_library_jobs_shop_idx` ON `intent_library_jobs` (`shop_id`);--> statement-breakpoint
CREATE INDEX `intent_library_jobs_shop_status_idx` ON `intent_library_jobs` (`shop_id`,`status`);
