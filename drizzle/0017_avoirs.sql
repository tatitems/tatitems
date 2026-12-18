ALTER TABLE "sales_invoice" ADD COLUMN "origin_id" integer;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD COLUMN "return_id" integer;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD COLUMN "credited_line_id" integer;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_origin_id_sales_invoice_id_fk" FOREIGN KEY ("origin_id") REFERENCES "public"."sales_invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_return_id_customer_return_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."customer_return"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD CONSTRAINT "sales_invoice_line_credited_line_id_sales_invoice_line_id_fk" FOREIGN KEY ("credited_line_id") REFERENCES "public"."sales_invoice_line"("id") ON DELETE no action ON UPDATE no action;