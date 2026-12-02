CREATE TABLE `curated_places` (
	`key` text PRIMARY KEY NOT NULL,
	`content` text NOT NULL,
	`revision` integer NOT NULL,
	`last_review` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `place_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`actor` text NOT NULL,
	`content` text NOT NULL,
	`status` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`target` text,
	`feedback` text DEFAULT '' NOT NULL,
	`created` integer NOT NULL,
	`updated` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `place_submissions_by_actor` ON `place_submissions` (`actor`);--> statement-breakpoint
CREATE INDEX `place_submissions_by_status` ON `place_submissions` (`status`);