CREATE TABLE "inventory" (
	"id" serial PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"warehouse" text NOT NULL,
	"status" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_by" text,
	"started_by_name" text NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by_name" text,
	CONSTRAINT "inventory_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "inventory_line" (
	"id" serial PRIMARY KEY NOT NULL,
	"inventory_id" integer NOT NULL,
	"product_id" text NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"lot_id" integer,
	"expected" numeric(14, 3) NOT NULL,
	"counted" numeric(14, 3),
	"counted_by_name" text,
	"counted_at" timestamp with time zone,
	CONSTRAINT "inventory_line_key" UNIQUE NULLS NOT DISTINCT("inventory_id","product_id","location","lot_id")
);
--> statement-breakpoint
CREATE TABLE "kit_component" (
	"kit_id" text NOT NULL,
	"component_id" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	CONSTRAINT "kit_component_kit_id_component_id_pk" PRIMARY KEY("kit_id","component_id")
);
--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "is_kit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_warehouse_warehouse_code_fk" FOREIGN KEY ("warehouse") REFERENCES "public"."warehouse"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_line" ADD CONSTRAINT "inventory_line_inventory_id_inventory_id_fk" FOREIGN KEY ("inventory_id") REFERENCES "public"."inventory"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_line" ADD CONSTRAINT "inventory_line_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_line" ADD CONSTRAINT "inventory_line_lot_id_stock_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kit_component" ADD CONSTRAINT "kit_component_kit_id_product_id_fk" FOREIGN KEY ("kit_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kit_component" ADD CONSTRAINT "kit_component_component_id_product_id_fk" FOREIGN KEY ("component_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_status" ON "inventory" USING btree ("status","warehouse");