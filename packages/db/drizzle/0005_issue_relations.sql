-- Relations between issues of one project (VX-125): blocks, relates, duplicates. Each relation is
-- stored once; a pair of issues has at most one relation of each type, in either direction.
CREATE TABLE "issue_relation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"from_issue_id" uuid NOT NULL,
	"to_issue_id" uuid NOT NULL,
	"type" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_relation_type" CHECK ("issue_relation"."type" in ('blocks', 'relates', 'duplicates')),
	CONSTRAINT "issue_relation_not_self" CHECK ("issue_relation"."from_issue_id" <> "issue_relation"."to_issue_id"),
	CONSTRAINT "issue_relation_relates_ordered" CHECK ("issue_relation"."type" <> 'relates' or "issue_relation"."from_issue_id" < "issue_relation"."to_issue_id")
);
--> statement-breakpoint
ALTER TABLE "issue_relation" ADD CONSTRAINT "issue_relation_from_issue_id_issue_id_fk" FOREIGN KEY ("from_issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_relation" ADD CONSTRAINT "issue_relation_to_issue_id_issue_id_fk" FOREIGN KEY ("to_issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_relation" ADD CONSTRAINT "issue_relation_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_relation_pair_key" ON "issue_relation" USING btree ("type",least("from_issue_id", "to_issue_id"),greatest("from_issue_id", "to_issue_id"));--> statement-breakpoint
CREATE INDEX "issue_relation_from_issue_id_idx" ON "issue_relation" USING btree ("from_issue_id");--> statement-breakpoint
CREATE INDEX "issue_relation_to_issue_id_idx" ON "issue_relation" USING btree ("to_issue_id");