CREATE TABLE "department" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "department_key_format" CHECK ("department"."key" ~ '^[A-Z][A-Z0-9]{1,9}$'),
	CONSTRAINT "department_name_not_blank" CHECK (length(trim("department"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "department_member" (
	"department_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "department_member_department_id_user_id_pk" PRIMARY KEY("department_id","user_id"),
	CONSTRAINT "department_member_role" CHECK ("department_member"."role" in ('viewer', 'member', 'maintainer', 'owner'))
);
--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "department_member" ADD CONSTRAINT "department_member_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_member" ADD CONSTRAINT "department_member_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "department_key_key" ON "department" USING btree ("key");--> statement-breakpoint
CREATE INDEX "department_member_user_id_idx" ON "department_member" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_department_id_idx" ON "project" USING btree ("department_id");