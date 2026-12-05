-- Object keys (VX-ADR-34): per-project counters that number issues, decisions, documents, runs and
-- approvals (VX-1, VX-ADR-1…), and the old keys of objects that moved to another project.
CREATE TABLE "object_key_alias" (
	"key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"target_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "object_key_alias_kind" CHECK ("object_key_alias"."kind" in ('issue', 'decision', 'document', 'run', 'approval'))
);
--> statement-breakpoint
CREATE TABLE "object_key_counter" (
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"next_number" integer NOT NULL,
	CONSTRAINT "object_key_counter_project_id_kind_pk" PRIMARY KEY("project_id","kind"),
	CONSTRAINT "object_key_counter_kind" CHECK ("object_key_counter"."kind" in ('issue', 'decision', 'document', 'run', 'approval')),
	CONSTRAINT "object_key_counter_next_number" CHECK ("object_key_counter"."next_number" > 1)
);
--> statement-breakpoint
ALTER TABLE "object_key_counter" ADD CONSTRAINT "object_key_counter_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "object_key_alias_target_id_idx" ON "object_key_alias" USING btree ("target_id");