CREATE TABLE `favorite_votes` (
	`trip` text NOT NULL,
	`favorite` text NOT NULL,
	`member` text NOT NULL,
	PRIMARY KEY(`trip`, `favorite`, `member`)
);
--> statement-breakpoint
CREATE TABLE `member_access` (
	`trip` text NOT NULL,
	`member` text NOT NULL,
	`role` text NOT NULL,
	`stamp` text NOT NULL,
	PRIMARY KEY(`trip`, `member`)
);
