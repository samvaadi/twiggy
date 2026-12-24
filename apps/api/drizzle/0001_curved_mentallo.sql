DROP INDEX "order_events_order_idx";--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD COLUMN "prep_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD COLUMN "high_value_challenged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "prep_minutes" integer NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "order_events_order_status_uq" ON "order_events" USING btree ("order_id","status");