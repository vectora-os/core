-- Per-project issue statuses with shared types (VX-ADR-37, VX-130). Every project gets the six
-- statuses of the former fixed set; issues and their status history move to them without loss.
-- The history keeps each status's name and type as they were at the change.
CREATE TABLE "issue_status" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"color" text DEFAULT 'neutral' NOT NULL,
	"position" integer NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_status_project_id_id_key" UNIQUE("project_id","id"),
	CONSTRAINT "issue_status_name_not_blank" CHECK (length(trim("issue_status"."name")) > 0),
	CONSTRAINT "issue_status_type" CHECK ("issue_status"."type" in ('backlog', 'unstarted', 'started', 'done', 'canceled')),
	CONSTRAINT "issue_status_color" CHECK ("issue_status"."color" in ('neutral', 'info', 'warning', 'success', 'danger', 'accent')),
	CONSTRAINT "issue_status_position" CHECK ("issue_status"."position" >= 0),
	CONSTRAINT "issue_status_default_type" CHECK (not "issue_status"."is_default" or "issue_status"."type" in ('backlog', 'unstarted'))
);
--> statement-breakpoint
ALTER TABLE "issue_status" ADD CONSTRAINT "issue_status_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_status_project_id_name_key" ON "issue_status" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "issue_status_project_id_default_key" ON "issue_status" USING btree ("project_id") WHERE "issue_status"."is_default";--> statement-breakpoint
-- The former fixed statuses and what each becomes (DEFAULT_ISSUE_STATUSES in packages/contracts).
CREATE TEMPORARY TABLE "issue_status_0006" ("code" text PRIMARY KEY, "name" text NOT NULL, "type" text NOT NULL, "color" text NOT NULL, "position" integer NOT NULL);--> statement-breakpoint
INSERT INTO "issue_status_0006" VALUES
	('backlog', 'Backlog', 'backlog', 'neutral', 0),
	('todo', 'Todo', 'unstarted', 'neutral', 1),
	('in_progress', 'In progress', 'started', 'warning', 2),
	('in_review', 'In review', 'started', 'info', 3),
	('done', 'Done', 'done', 'success', 4),
	('canceled', 'Canceled', 'canceled', 'neutral', 5);--> statement-breakpoint
INSERT INTO "issue_status" ("project_id", "name", "type", "color", "position", "is_default")
	SELECT p."id", m."name", m."type", m."color", m."position", m."position" = 0
	FROM "project" p CROSS JOIN "issue_status_0006" m
	ORDER BY p."id", m."position";--> statement-breakpoint
-- Issues: the text status becomes a status of the issue's own project.
ALTER TABLE "issue" ADD COLUMN "status_id" uuid;--> statement-breakpoint
UPDATE "issue" i SET "status_id" = s."id"
	FROM "issue_status_0006" m, "issue_status" s
	WHERE m."code" = i."status" AND s."project_id" = i."project_id" AND s."name" = m."name";--> statement-breakpoint
ALTER TABLE "issue" ALTER COLUMN "status_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_status_id_fk" FOREIGN KEY ("project_id","status_id") REFERENCES "public"."issue_status"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_project_id_status_id_idx" ON "issue" USING btree ("project_id","status_id");--> statement-breakpoint
ALTER TABLE "issue" DROP CONSTRAINT "issue_status";--> statement-breakpoint
DROP INDEX "issue_project_id_status_idx";--> statement-breakpoint
ALTER TABLE "issue" DROP COLUMN "status";--> statement-breakpoint
-- History: the status id while it exists, plus the name and type of that moment.
ALTER TABLE "issue_status_history" ADD COLUMN "from_status_id" uuid;--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD COLUMN "from_status_name" text;--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD COLUMN "from_status_type" text;--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD COLUMN "to_status_id" uuid;--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD COLUMN "to_status_name" text;--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD COLUMN "to_status_type" text;--> statement-breakpoint
UPDATE "issue_status_history" h SET "to_status_id" = s."id", "to_status_name" = m."name", "to_status_type" = m."type"
	FROM "issue" i, "issue_status_0006" m, "issue_status" s
	WHERE i."id" = h."issue_id" AND m."code" = h."to_status" AND s."project_id" = i."project_id" AND s."name" = m."name";--> statement-breakpoint
UPDATE "issue_status_history" h SET "from_status_id" = s."id", "from_status_name" = m."name", "from_status_type" = m."type"
	FROM "issue" i, "issue_status_0006" m, "issue_status" s
	WHERE i."id" = h."issue_id" AND m."code" = h."from_status" AND s."project_id" = i."project_id" AND s."name" = m."name";--> statement-breakpoint
ALTER TABLE "issue_status_history" ALTER COLUMN "to_status_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_status_history" ALTER COLUMN "to_status_type" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_status_history" DROP CONSTRAINT "issue_status_history_from";--> statement-breakpoint
ALTER TABLE "issue_status_history" DROP CONSTRAINT "issue_status_history_to";--> statement-breakpoint
ALTER TABLE "issue_status_history" DROP COLUMN "from_status";--> statement-breakpoint
ALTER TABLE "issue_status_history" DROP COLUMN "to_status";--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD CONSTRAINT "issue_status_history_from_status_id_issue_status_id_fk" FOREIGN KEY ("from_status_id") REFERENCES "public"."issue_status"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD CONSTRAINT "issue_status_history_to_status_id_issue_status_id_fk" FOREIGN KEY ("to_status_id") REFERENCES "public"."issue_status"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD CONSTRAINT "issue_status_history_to_type" CHECK ("issue_status_history"."to_status_type" in ('backlog', 'unstarted', 'started', 'done', 'canceled'));--> statement-breakpoint
ALTER TABLE "issue_status_history" ADD CONSTRAINT "issue_status_history_from" CHECK (("issue_status_history"."from_status_name" is null and "issue_status_history"."from_status_type" is null and "issue_status_history"."from_status_id" is null) or ("issue_status_history"."from_status_name" is not null and "issue_status_history"."from_status_type" in ('backlog', 'unstarted', 'started', 'done', 'canceled')));--> statement-breakpoint
DROP TABLE "issue_status_0006";
