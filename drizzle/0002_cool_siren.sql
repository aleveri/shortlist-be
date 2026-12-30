ALTER TABLE `receipts` ADD `created_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE receipts SET created_at = unixepoch();
--> statement-breakpoint
CREATE INDEX `receipt_age` ON `receipts` (`created_at`);