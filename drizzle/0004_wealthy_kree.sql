ALTER TABLE `workspaces` ADD `last_active` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE workspaces SET last_active = unixepoch();
