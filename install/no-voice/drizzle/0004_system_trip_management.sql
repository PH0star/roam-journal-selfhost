CREATE TABLE `deleted_trips` (
	`id` text PRIMARY KEY NOT NULL,
	`deleted_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `system_admin` (
	`slot` integer PRIMARY KEY NOT NULL,
	`actor` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `trips` ADD `locked` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `created_by` text;