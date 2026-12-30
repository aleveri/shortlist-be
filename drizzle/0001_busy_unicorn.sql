CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`created` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workspace_openings` (
	`workspace` text NOT NULL,
	`opening_id` text NOT NULL,
	`status` text NOT NULL,
	PRIMARY KEY(`workspace`, `opening_id`),
	FOREIGN KEY (`workspace`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`opening_id`) REFERENCES `openings`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "workspace_opening_status" CHECK("workspace_openings"."status" in ('open','closed'))
);
--> statement-breakpoint
INSERT OR IGNORE INTO `workspaces` (`id`, `created`)
SELECT DISTINCT
	CASE
		WHEN instr(`owner`, '/') > 0 THEN substr(`owner`, 1, instr(`owner`, '/') - 1)
		ELSE 'main'
	END,
	datetime('now')
FROM `candidates`;
--> statement-breakpoint
INSERT OR IGNORE INTO `workspaces` (`id`, `created`) VALUES ('main', datetime('now'));
--> statement-breakpoint
INSERT OR IGNORE INTO `workspace_openings` (`workspace`, `opening_id`, `status`)
SELECT `workspaces`.`id`, `openings`.`id`, `openings`.`status`
FROM `workspaces`, `openings`;
