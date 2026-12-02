CREATE TABLE `invites` (
	`token` text PRIMARY KEY NOT NULL,
	`trip` text NOT NULL,
	`role` text NOT NULL,
	`member` text,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `membership` (
	`trip` text NOT NULL,
	`actor` text NOT NULL,
	`role` text NOT NULL,
	`member` text,
	`invitation` text,
	PRIMARY KEY(`trip`, `actor`)
);
--> statement-breakpoint
CREATE INDEX `by_actor` ON `membership` (`actor`);--> statement-breakpoint
CREATE TABLE `place_cache` (
	`query` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`saved` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `trackers` (
	`token` text PRIMARY KEY NOT NULL,
	`trip` text NOT NULL,
	`member` text NOT NULL,
	`actor` text NOT NULL,
	`kind` text NOT NULL,
	`expires` integer NOT NULL,
	`lat` real,
	`lng` real,
	`accuracy` real,
	`observed` integer
);
--> statement-breakpoint
CREATE INDEX `by_trip_location` ON `trackers` (`trip`,`observed`);--> statement-breakpoint
CREATE TABLE `trips` (
	`id` text PRIMARY KEY NOT NULL,
	`doc` text NOT NULL,
	`rev` integer DEFAULT 1 NOT NULL
);
