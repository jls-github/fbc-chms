CREATE TYPE "public"."assignment_status" AS ENUM('pending', 'accepted', 'declined');--> statement-breakpoint
CREATE TYPE "public"."service_item_kind" AS ENUM('header', 'item', 'song');--> statement-breakpoint
CREATE TYPE "public"."service_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TABLE "blockouts" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blockouts_range_check" CHECK ("blockouts"."end_date" >= "blockouts"."start_date")
);
--> statement-breakpoint
CREATE TABLE "service_assignments" (
	"id" serial PRIMARY KEY NOT NULL,
	"service_id" integer NOT NULL,
	"team_id" integer,
	"position_name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"member_id" integer,
	"status" "assignment_status" DEFAULT 'pending' NOT NULL,
	"response_token_hash" text,
	"notified_at" timestamp with time zone,
	"responded_at" timestamp with time zone,
	"reminder_sent_at" timestamp with time zone,
	"decline_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_assignments_response_token_hash_unique" UNIQUE("response_token_hash")
);
--> statement-breakpoint
CREATE TABLE "service_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"service_id" integer NOT NULL,
	"position" integer NOT NULL,
	"kind" "service_item_kind" DEFAULT 'item' NOT NULL,
	"title" text NOT NULL,
	"duration_minutes" integer,
	"team_id" integer,
	"responsible_member_id" integer,
	"responsible_text" text,
	"song_id" integer,
	"song_key" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_template_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"template_id" integer NOT NULL,
	"position" integer NOT NULL,
	"kind" "service_item_kind" DEFAULT 'item' NOT NULL,
	"title" text NOT NULL,
	"duration_minutes" integer,
	"team_id" integer,
	"default_member_id" integer,
	"responsible_text" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_template_positions" (
	"id" serial PRIMARY KEY NOT NULL,
	"template_id" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"team_id" integer,
	"name" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_templates" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"default_time" text,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"time" text,
	"title" text NOT NULL,
	"template_id" integer,
	"status" "service_status" DEFAULT 'draft' NOT NULL,
	"sermon_title" text,
	"scripture" text,
	"series_name" text,
	"notes" text,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "songs" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"ccli_number" text,
	"default_key" text,
	"bpm" integer,
	"themes" text[] DEFAULT '{}'::text[] NOT NULL,
	"chart_url" text,
	"lyrics_url" text,
	"youtube_url" text,
	"notes" text,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "blockouts" ADD CONSTRAINT "blockouts_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_assignments" ADD CONSTRAINT "service_assignments_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_assignments" ADD CONSTRAINT "service_assignments_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_assignments" ADD CONSTRAINT "service_assignments_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_items" ADD CONSTRAINT "service_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_items" ADD CONSTRAINT "service_items_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_items" ADD CONSTRAINT "service_items_responsible_member_id_members_id_fk" FOREIGN KEY ("responsible_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_items" ADD CONSTRAINT "service_items_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_template_items" ADD CONSTRAINT "service_template_items_template_id_service_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."service_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_template_items" ADD CONSTRAINT "service_template_items_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_template_items" ADD CONSTRAINT "service_template_items_default_member_id_members_id_fk" FOREIGN KEY ("default_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_template_positions" ADD CONSTRAINT "service_template_positions_template_id_service_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."service_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_template_positions" ADD CONSTRAINT "service_template_positions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_template_id_service_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."service_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "blockouts_member_idx" ON "blockouts" USING btree ("member_id","start_date");--> statement-breakpoint
CREATE INDEX "service_assignments_service_idx" ON "service_assignments" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "service_assignments_member_idx" ON "service_assignments" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "service_items_service_idx" ON "service_items" USING btree ("service_id","position");--> statement-breakpoint
CREATE INDEX "service_items_song_idx" ON "service_items" USING btree ("song_id");--> statement-breakpoint
CREATE INDEX "service_template_items_template_idx" ON "service_template_items" USING btree ("template_id","position");--> statement-breakpoint
CREATE INDEX "service_template_positions_template_idx" ON "service_template_positions" USING btree ("template_id");--> statement-breakpoint
CREATE INDEX "services_date_idx" ON "services" USING btree ("date");--> statement-breakpoint
CREATE INDEX "songs_title_idx" ON "songs" USING btree (lower("title"));--> statement-breakpoint
CREATE INDEX "songs_ccli_idx" ON "songs" USING btree ("ccli_number");