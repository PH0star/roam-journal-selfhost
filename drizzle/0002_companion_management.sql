CREATE TABLE `retired_voices` (
	`trip` text NOT NULL,
	`object_key` text NOT NULL,
	PRIMARY KEY(`trip`, `object_key`)
);
--> statement-breakpoint
ALTER TABLE `trip_posts` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `trip_posts` ADD `pin_rank` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `posts_by_pin` ON `trip_posts` (`trip`,`ready`,`pin_rank`,`seq`);