CREATE TABLE "opportunity" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"prospect_id" integer,
	"customer_id" text,
	"stage" text DEFAULT 'new' NOT NULL,
	"amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"probability" integer DEFAULT 10 NOT NULL,
	"expected_close" date,
	"products" text DEFAULT '' NOT NULL,
	"sales_rep_id" text,
	"lost_reason" text,
	"closed_at" timestamp with time zone,
	"created_by" text,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"establishment" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"need" text DEFAULT '' NOT NULL,
	"products" text DEFAULT '' NOT NULL,
	"sales_rep_id" text,
	"next_action" text DEFAULT '' NOT NULL,
	"next_action_date" date,
	"consent_date" date,
	"consent_note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"lost_reason" text,
	"customer_id" text,
	"created_by" text,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_prospect_id_prospect_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospect"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_sales_rep_id_user_id_fk" FOREIGN KEY ("sales_rep_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect" ADD CONSTRAINT "prospect_sales_rep_id_user_id_fk" FOREIGN KEY ("sales_rep_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect" ADD CONSTRAINT "prospect_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect" ADD CONSTRAINT "prospect_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opportunity_stage" ON "opportunity" USING btree ("stage");--> statement-breakpoint
CREATE INDEX "opportunity_prospect" ON "opportunity" USING btree ("prospect_id");--> statement-breakpoint
CREATE INDEX "opportunity_customer" ON "opportunity" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "prospect_status" ON "prospect" USING btree ("status");--> statement-breakpoint
CREATE INDEX "prospect_next_action" ON "prospect" USING btree ("next_action_date");