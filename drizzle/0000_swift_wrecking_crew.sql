CREATE TABLE `applications` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`opening` text NOT NULL,
	`status` text NOT NULL,
	`snapshot` text,
	`actor` text,
	`changed` text NOT NULL,
	FOREIGN KEY (`owner`) REFERENCES `candidates`(`owner`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`opening`) REFERENCES `openings`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "valid_status" CHECK("applications"."status" in ('draft','presented','withdrawn')),
	CONSTRAINT "summary_sent" CHECK("applications"."status" <> 'presented' or length(trim(coalesce("applications"."snapshot", ''))) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `active_per_opening` ON `applications` (`owner`,`opening`) WHERE "applications"."status" in ('draft','presented');--> statement-breakpoint
CREATE INDEX `application_history` ON `applications` (`owner`);--> statement-breakpoint
CREATE TABLE `candidates` (
	`owner` text PRIMARY KEY NOT NULL,
	`summary` text NOT NULL,
	`summary_tag` text NOT NULL,
	`revision` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `openings` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	CONSTRAINT "opening_status" CHECK("openings"."status" in ('open','closed'))
);
--> statement-breakpoint
CREATE TABLE `receipts` (
	`owner` text NOT NULL,
	`actor` text NOT NULL,
	`token` text NOT NULL,
	`intent` text NOT NULL,
	`result` text NOT NULL,
	PRIMARY KEY(`owner`, `actor`, `token`),
	FOREIGN KEY (`owner`) REFERENCES `candidates`(`owner`) ON UPDATE no action ON DELETE cascade
);
