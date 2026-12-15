CREATE TABLE "customer" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"category_id" integer,
	"sector" text DEFAULT '' NOT NULL,
	"ice" text DEFAULT '' NOT NULL,
	"tax_id" text DEFAULT '' NOT NULL,
	"rc" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"contact_name" text DEFAULT '' NOT NULL,
	"contact_role" text DEFAULT '' NOT NULL,
	"sales_rep_id" text,
	"payment_terms" text DEFAULT '' NOT NULL,
	"payment_days" integer,
	"credit_limit" numeric(14, 2),
	"discount_pct" numeric(5, 2),
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "customer_category" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "customer_category_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_category_id_customer_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."customer_category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_sales_rep_id_user_id_fk" FOREIGN KEY ("sales_rep_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_name" ON "customer" USING btree ("name");