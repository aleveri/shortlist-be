PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
CREATE TABLE `openings_v2` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`title` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `openings_v2` (`id`, `client_id`, `title`) SELECT `id`, `client_id`, `title` FROM `openings`;--> statement-breakpoint
CREATE TABLE `workspace_openings_v2` (
	`workspace` text NOT NULL,
	`opening_id` text NOT NULL,
	`status` text NOT NULL,
	PRIMARY KEY(`workspace`, `opening_id`),
	FOREIGN KEY (`workspace`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`opening_id`) REFERENCES `openings_v2`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "workspace_opening_status" CHECK(`status` in ('open','closed'))
);--> statement-breakpoint
INSERT INTO `workspace_openings_v2` (`workspace`, `opening_id`, `status`) SELECT `workspace`, `opening_id`, `status` FROM `workspace_openings`;--> statement-breakpoint
CREATE TABLE `applications_v2` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`opening` text NOT NULL,
	`status` text NOT NULL,
	`snapshot` text,
	`actor` text,
	`changed` text NOT NULL,
	FOREIGN KEY (`owner`) REFERENCES `candidates`(`owner`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`opening`) REFERENCES `openings_v2`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "valid_status" CHECK(`status` in ('draft','presented','withdrawn')),
	CONSTRAINT "summary_sent" CHECK(`status` <> 'presented' or length(trim(coalesce(`snapshot`, ''))) > 0)
);--> statement-breakpoint
INSERT INTO `applications_v2` (`id`, `owner`, `opening`, `status`, `snapshot`, `actor`, `changed`) SELECT `id`, `owner`, `opening`, `status`, `snapshot`, `actor`, `changed` FROM `applications`;--> statement-breakpoint
DROP TABLE `applications`;--> statement-breakpoint
DROP TABLE `workspace_openings`;--> statement-breakpoint
DROP TABLE `openings`;--> statement-breakpoint
ALTER TABLE `openings_v2` RENAME TO `openings`;--> statement-breakpoint
ALTER TABLE `workspace_openings_v2` RENAME TO `workspace_openings`;--> statement-breakpoint
ALTER TABLE `applications_v2` RENAME TO `applications`;--> statement-breakpoint
CREATE UNIQUE INDEX `active_per_opening` ON `applications` (`owner`,`opening`) WHERE `status` in ('draft','presented');--> statement-breakpoint
CREATE INDEX `application_history` ON `applications` (`owner`);
