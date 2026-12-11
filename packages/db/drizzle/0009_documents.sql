CREATE TABLE "document" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_number_positive" CHECK ("document"."number" > 0),
	CONSTRAINT "document_version_positive" CHECK ("document"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "document_version" (
	"document_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"restored_from" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_version_document_id_version_pk" PRIMARY KEY("document_id","version"),
	CONSTRAINT "document_version_title_not_blank" CHECK (length(trim("document_version"."title")) > 0),
	CONSTRAINT "document_version_number_positive" CHECK ("document_version"."version" > 0),
	CONSTRAINT "document_version_restored_from" CHECK ("document_version"."restored_from" > 0 and "document_version"."restored_from" < "document_version"."version")
);
--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_project_id_number_key" ON "document" USING btree ("project_id","number");--> statement-breakpoint
-- By hand (VX-16): a version of a document is never changed. Only its author may empty, when the user is deleted.
CREATE FUNCTION "document_version_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF (NEW."document_id", NEW."version", NEW."title", NEW."body", NEW."restored_from", NEW."created_at")
		IS DISTINCT FROM (OLD."document_id", OLD."version", OLD."title", OLD."body", OLD."restored_from", OLD."created_at")
		OR (NEW."created_by" IS NOT NULL AND NEW."created_by" IS DISTINCT FROM OLD."created_by")
	THEN
		RAISE EXCEPTION 'a version of a document cannot be changed';
	END IF;
	RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "document_version_immutable" BEFORE UPDATE ON "document_version" FOR EACH ROW EXECUTE FUNCTION "document_version_immutable"();
