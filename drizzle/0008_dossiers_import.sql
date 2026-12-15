CREATE TABLE "import_allocation" (
	"id" serial PRIMARY KEY NOT NULL,
	"file_id" integer NOT NULL,
	"order_line_id" integer NOT NULL,
	"product_id" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"base_value" numeric(14, 2) NOT NULL,
	"share" numeric(14, 2) NOT NULL,
	"unit_extra" numeric(14, 4) NOT NULL,
	"landed_unit_cost" numeric(14, 4) NOT NULL,
	"stock_increase" numeric(14, 2) NOT NULL,
	"prev_purchase_price" numeric(14, 4)
);
--> statement-breakpoint
CREATE TABLE "import_cost" (
	"id" serial PRIMARY KEY NOT NULL,
	"file_id" integer NOT NULL,
	"category" text NOT NULL,
	"provider" text DEFAULT '' NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"cost_date" date NOT NULL,
	"amount_mad" numeric(14, 2) NOT NULL,
	"tax_mad" numeric(14, 2) DEFAULT '0' NOT NULL,
	"file_key" text,
	"file_name" text,
	"file_mime" text,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_file" (
	"id" serial PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"label" text NOT NULL,
	"customs_number" text DEFAULT '' NOT NULL,
	"customs_date" date,
	"method" text DEFAULT 'value' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by_name" text,
	CONSTRAINT "import_file_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "import_file_order" (
	"order_id" integer PRIMARY KEY NOT NULL,
	"file_id" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "import_allocation" ADD CONSTRAINT "import_allocation_file_id_import_file_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."import_file"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_allocation" ADD CONSTRAINT "import_allocation_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_allocation" ADD CONSTRAINT "import_allocation_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_cost" ADD CONSTRAINT "import_cost_file_id_import_file_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."import_file"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_file" ADD CONSTRAINT "import_file_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_file_order" ADD CONSTRAINT "import_file_order_order_id_purchase_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_file_order" ADD CONSTRAINT "import_file_order_file_id_import_file_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."import_file"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_allocation_file" ON "import_allocation" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "import_cost_file" ON "import_cost" USING btree ("file_id");