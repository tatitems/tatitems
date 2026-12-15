CREATE TABLE "customer_return" (
	"id" serial PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"delivery_id" integer NOT NULL,
	"customer_id" text NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"return_date" date NOT NULL,
	"reason" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"decided_by_name" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_by" text,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_return_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "customer_return_line" (
	"id" serial PRIMARY KEY NOT NULL,
	"return_id" integer NOT NULL,
	"pick_id" integer NOT NULL,
	"product_id" text NOT NULL,
	"lot_id" integer,
	"quantity" numeric(14, 3) NOT NULL,
	"movement_id" bigint
);
--> statement-breakpoint
ALTER TABLE "customer_return" ADD CONSTRAINT "customer_return_delivery_id_delivery_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."delivery"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return" ADD CONSTRAINT "customer_return_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return" ADD CONSTRAINT "customer_return_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_line" ADD CONSTRAINT "customer_return_line_return_id_customer_return_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."customer_return"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_line" ADD CONSTRAINT "customer_return_line_pick_id_delivery_pick_id_fk" FOREIGN KEY ("pick_id") REFERENCES "public"."delivery_pick"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_line" ADD CONSTRAINT "customer_return_line_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_line" ADD CONSTRAINT "customer_return_line_lot_id_stock_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_line" ADD CONSTRAINT "customer_return_line_movement_id_stock_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_return_delivery" ON "customer_return" USING btree ("delivery_id");--> statement-breakpoint
CREATE INDEX "customer_return_customer" ON "customer_return" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_return_line_return" ON "customer_return_line" USING btree ("return_id");