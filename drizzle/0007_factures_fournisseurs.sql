CREATE TABLE "supplier_invoice" (
	"id" serial PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"supplier_ref" text NOT NULL,
	"supplier_id" text NOT NULL,
	"order_id" integer NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date,
	"currency" text NOT NULL,
	"exchange_rate" numeric(14, 6) NOT NULL,
	"shipping_cost" numeric(14, 2) DEFAULT '0' NOT NULL,
	"shipping_tax_rate" numeric(5, 2) DEFAULT '0' NOT NULL,
	"total_ht" numeric(14, 2) NOT NULL,
	"total_tax" numeric(14, 2) NOT NULL,
	"total_ttc" numeric(14, 2) NOT NULL,
	"total_ttc_mad" numeric(14, 2) NOT NULL,
	"gaps" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"approval_note" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"file_key" text,
	"file_name" text,
	"file_mime" text,
	"file_size" integer,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_invoice_number_unique" UNIQUE("number"),
	CONSTRAINT "supplier_invoice_ref" UNIQUE("supplier_id","supplier_ref")
);
--> statement-breakpoint
CREATE TABLE "supplier_invoice_line" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" integer NOT NULL,
	"order_line_id" integer NOT NULL,
	"product_id" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_price" numeric(14, 4) NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"tax_rate" numeric(5, 2) NOT NULL,
	"line_ht" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_order_id_purchase_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_currency_currency_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currency"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_line" ADD CONSTRAINT "supplier_invoice_line_invoice_id_supplier_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."supplier_invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_line" ADD CONSTRAINT "supplier_invoice_line_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_line" ADD CONSTRAINT "supplier_invoice_line_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_invoice_order" ON "supplier_invoice" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "supplier_invoice_status" ON "supplier_invoice" USING btree ("status");--> statement-breakpoint
CREATE INDEX "supplier_invoice_line_invoice" ON "supplier_invoice_line" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "supplier_invoice_line_order_line" ON "supplier_invoice_line" USING btree ("order_line_id");