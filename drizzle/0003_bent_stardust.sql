CREATE TABLE `clients` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `recruiters` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `candidates` ADD `person_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `candidates` ADD `name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `candidates` ADD `role` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `openings` ADD `client_id` text REFERENCES clients(id);--> statement-breakpoint
ALTER TABLE `openings` ADD `title` text DEFAULT '' NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO clients (id, name) VALUES ('c1', 'Example Dental');
--> statement-breakpoint
INSERT OR IGNORE INTO clients (id, name) VALUES ('c2', 'Example Roofing');
--> statement-breakpoint
INSERT OR IGNORE INTO clients (id, name) VALUES ('c3', 'Example Software');
--> statement-breakpoint
INSERT OR IGNORE INTO recruiters (id, name) VALUES ('r1', 'Dana');
--> statement-breakpoint
INSERT OR IGNORE INTO recruiters (id, name) VALUES ('r2', 'Omar');
--> statement-breakpoint
UPDATE openings SET client_id = 'c1', title = 'Customer Support Agent' WHERE id = 'o1' AND client_id IS NULL;
--> statement-breakpoint
UPDATE openings SET client_id = 'c1', title = 'Office Assistant' WHERE id = 'o2' AND client_id IS NULL;
--> statement-breakpoint
UPDATE openings SET client_id = 'c2', title = 'Sales Representative' WHERE id = 'o3' AND client_id IS NULL;
--> statement-breakpoint
UPDATE openings SET client_id = 'c3', title = 'Support Engineer' WHERE id = 'o4' AND client_id IS NULL;
--> statement-breakpoint
UPDATE openings SET client_id = 'c2', title = 'Bookkeeper' WHERE id = 'o5' AND client_id IS NULL;
--> statement-breakpoint
UPDATE candidates SET person_id = 'k1', name = 'Lucia Ferro', role = 'Customer support' WHERE person_id = '' AND (owner = 'k1' OR owner LIKE '%/k1');
--> statement-breakpoint
UPDATE candidates SET person_id = 'k2', name = 'Tomas Quill', role = 'Customer support' WHERE person_id = '' AND (owner = 'k2' OR owner LIKE '%/k2');
--> statement-breakpoint
UPDATE candidates SET person_id = 'k3', name = 'Naledi Stone', role = 'Support engineer' WHERE person_id = '' AND (owner = 'k3' OR owner LIKE '%/k3');
--> statement-breakpoint
UPDATE candidates SET person_id = 'k4', name = 'Ivan Marsh', role = 'Sales' WHERE person_id = '' AND (owner = 'k4' OR owner LIKE '%/k4');
--> statement-breakpoint
UPDATE candidates SET person_id = 'k5', name = 'Carla Nube', role = 'Support engineer' WHERE person_id = '' AND (owner = 'k5' OR owner LIKE '%/k5');
--> statement-breakpoint
UPDATE candidates SET person_id = 'k6', name = 'Peter Vale', role = 'Sales and support' WHERE person_id = '' AND (owner = 'k6' OR owner LIKE '%/k6');
