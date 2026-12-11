CREATE TABLE `alert_ack` (
	`event_id` text NOT NULL,
	`alert_key` text NOT NULL,
	`comment` text,
	`user_id` text NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`event_id`, `alert_key`),
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `analysis` (
	`event_id` text PRIMARY KEY NOT NULL,
	`event_version` integer NOT NULL,
	`build_id` text NOT NULL,
	`input_hash` text NOT NULL,
	`result` text NOT NULL,
	`computed_at` text NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` text NOT NULL,
	`user_id` text,
	`action` text NOT NULL,
	`target` text NOT NULL,
	`detail` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_log_target_idx` ON `audit_log` (`target`);--> statement-breakpoint
CREATE INDEX `audit_log_at_idx` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE `closure` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`section_refs` text NOT NULL,
	`start_offset` real DEFAULT 0 NOT NULL,
	`end_offset` real DEFAULT 1 NOT NULL,
	`direction` text DEFAULT 'both' NOT NULL,
	`starts_at` text,
	`ends_at` text,
	`exc_riverains` integer DEFAULT 0 NOT NULL,
	`exc_secours` integer DEFAULT 1 NOT NULL,
	`exc_bus` integer DEFAULT 0 NOT NULL,
	`exc_livraisons` integer DEFAULT 0 NOT NULL,
	`geometry` text NOT NULL,
	`label` text NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "closure_direction_check" CHECK("closure"."direction" IN ('both','forward','backward'))
);
--> statement-breakpoint
CREATE INDEX `closure_event_id_idx` ON `closure` (`event_id`);--> statement-breakpoint
CREATE TABLE `correction` (
	`id` text PRIMARY KEY NOT NULL,
	`section_ref` text NOT NULL,
	`field` text NOT NULL,
	`value` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "correction_field_check" CHECK("correction"."field" IN ('oneway','hgv','width','weight','height','deadend','speed','note')),
	CONSTRAINT "correction_status_check" CHECK("correction"."status" IN ('active','orphaned','obsolete'))
);
--> statement-breakpoint
CREATE INDEX `correction_status_idx` ON `correction` (`status`);--> statement-breakpoint
CREATE TABLE `event_version` (
	`event_id` text NOT NULL,
	`version` integer NOT NULL,
	`snapshot` text NOT NULL,
	`status` text NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`event_id`, `version`),
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `event` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`organiser` text,
	`description` text,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`status` text NOT NULL,
	`is_template` integer DEFAULT 0 NOT NULL,
	`duplicated_from` text,
	`arrete_number` text,
	`arrete_date` text,
	`notes` text,
	`network_build_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`duplicated_from`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "event_type_check" CHECK("event"."type" IN ('marche','brocante','fete','course_defile','ceremonie','travaux','autre')),
	CONSTRAINT "event_status_check" CHECK("event"."status" IN ('brouillon','a_valider','valide','publie','en_cours','termine','annule'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_slug_unique` ON `event` (`slug`);--> statement-breakpoint
CREATE INDEX `event_status_idx` ON `event` (`status`);--> statement-breakpoint
CREATE INDEX `event_starts_at_idx` ON `event` (`starts_at`);--> statement-breakpoint
CREATE INDEX `event_created_by_idx` ON `event` (`created_by`);--> statement-breakpoint
CREATE TABLE `gateway_edit` (
	`gateway_id` text PRIMARY KEY NOT NULL,
	`name` text,
	`weight` real,
	`enabled` integer
);
--> statement-breakpoint
CREATE TABLE `login_token` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text
);
--> statement-breakpoint
CREATE INDEX `login_token_email_idx` ON `login_token` (`email`);--> statement-breakpoint
CREATE TABLE `place_mairie` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`lon` real NOT NULL,
	`lat` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `session_user_id_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sign_edit` (
	`event_id` text NOT NULL,
	`sign_key` text NOT NULL,
	`action` text NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`event_id`, `sign_key`),
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sign_edit_action_check" CHECK("sign_edit"."action" IN ('move','relabel','delete','add'))
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "user_role_check" CHECK("user"."role" IN ('lecteur','editeur','valideur','admin'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);