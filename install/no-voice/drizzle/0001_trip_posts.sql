CREATE TABLE `trip_posts` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`trip` text NOT NULL,
	`member` text NOT NULL,
	`request_id` text NOT NULL,
	`author_name` text NOT NULL,
	`created` integer NOT NULL,
	`kind` text NOT NULL,
	`detail` text NOT NULL,
	`audio_key` text,
	`ready` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `posts_by_trip` ON `trip_posts` (`trip`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `posts_by_request` ON `trip_posts` (`trip`,`member`,`request_id`);