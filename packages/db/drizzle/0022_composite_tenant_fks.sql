-- Bloque 1: 9 restricciones UNIQUE (organization_id, id) en tablas padre tenant
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "counterparties" ADD CONSTRAINT "counterparties_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "payment_obligations" ADD CONSTRAINT "payment_obligations_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
ALTER TABLE "cash_adjustments" ADD CONSTRAINT "cash_adjustments_org_id_unique" UNIQUE ("organization_id", "id");--> statement-breakpoint
-- Bloque 2: 20 FKs compuestas (organization_id, <fk>) -> parent(organization_id, id) con MATCH SIMPLE
ALTER TABLE "sales" ADD CONSTRAINT "sales_org_counterparty_fk" FOREIGN KEY ("organization_id", "counterparty_id") REFERENCES "public"."counterparties" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_org_supplier_fk" FOREIGN KEY ("organization_id", "supplier_id") REFERENCES "public"."counterparties" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_org_account_fk" FOREIGN KEY ("organization_id", "account_id") REFERENCES "public"."accounts" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_adjustments" ADD CONSTRAINT "cash_adjustments_org_session_fk" FOREIGN KEY ("organization_id", "cash_session_id") REFERENCES "public"."cash_sessions" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_obligations" ADD CONSTRAINT "payment_obligations_org_sale_fk" FOREIGN KEY ("organization_id", "sale_id") REFERENCES "public"."sales" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_obligations" ADD CONSTRAINT "payment_obligations_org_purchase_fk" FOREIGN KEY ("organization_id", "purchase_id") REFERENCES "public"."purchases" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_org_sale_fk" FOREIGN KEY ("organization_id", "sale_id") REFERENCES "public"."sales" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_org_purchase_fk" FOREIGN KEY ("organization_id", "purchase_id") REFERENCES "public"."purchases" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_org_counterparty_fk" FOREIGN KEY ("organization_id", "counterparty_id") REFERENCES "public"."counterparties" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_sale_fk" FOREIGN KEY ("organization_id", "sale_id") REFERENCES "public"."sales" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_purchase_fk" FOREIGN KEY ("organization_id", "purchase_id") REFERENCES "public"."purchases" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_counterparty_fk" FOREIGN KEY ("organization_id", "counterparty_id") REFERENCES "public"."counterparties" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_receipt_fk" FOREIGN KEY ("organization_id", "receipt_id") REFERENCES "public"."payment_receipts" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_account_fk" FOREIGN KEY ("organization_id", "account_id") REFERENCES "public"."accounts" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_org_payment_fk" FOREIGN KEY ("organization_id", "payment_id") REFERENCES "public"."payments" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_org_obligation_fk" FOREIGN KEY ("organization_id", "obligation_id") REFERENCES "public"."payment_obligations" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_org_account_fk" FOREIGN KEY ("organization_id", "account_id") REFERENCES "public"."accounts" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_org_source_payment_fk" FOREIGN KEY ("organization_id", "source_payment_id") REFERENCES "public"."payments" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_org_source_cash_session_fk" FOREIGN KEY ("organization_id", "source_cash_session_id") REFERENCES "public"."cash_sessions" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_org_source_adjustment_fk" FOREIGN KEY ("organization_id", "source_adjustment_id") REFERENCES "public"."cash_adjustments" ("organization_id", "id") MATCH SIMPLE ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Bloque 3: eliminar las 20 FKs simples anteriores
ALTER TABLE "sales" DROP CONSTRAINT IF EXISTS "sales_counterparty_id_counterparties_id_fk";--> statement-breakpoint
ALTER TABLE "purchases" DROP CONSTRAINT IF EXISTS "purchases_supplier_id_counterparties_id_fk";--> statement-breakpoint
ALTER TABLE "cash_sessions" DROP CONSTRAINT IF EXISTS "cash_sessions_account_id_accounts_id_fk";--> statement-breakpoint
ALTER TABLE "cash_adjustments" DROP CONSTRAINT IF EXISTS "cash_adjustments_cash_session_id_cash_sessions_id_fk";--> statement-breakpoint
ALTER TABLE "payment_obligations" DROP CONSTRAINT IF EXISTS "payment_obligations_sale_id_sales_id_fk";--> statement-breakpoint
ALTER TABLE "payment_obligations" DROP CONSTRAINT IF EXISTS "payment_obligations_purchase_id_purchases_id_fk";--> statement-breakpoint
ALTER TABLE "payment_receipts" DROP CONSTRAINT IF EXISTS "payment_receipts_sale_id_sales_id_fk";--> statement-breakpoint
ALTER TABLE "payment_receipts" DROP CONSTRAINT IF EXISTS "payment_receipts_purchase_id_purchases_id_fk";--> statement-breakpoint
ALTER TABLE "payment_receipts" DROP CONSTRAINT IF EXISTS "payment_receipts_counterparty_id_counterparties_id_fk";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_sale_id_sales_id_fk";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_purchase_id_purchases_id_fk";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_counterparty_id_counterparties_id_fk";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_receipt_id_payment_receipts_id_fk";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_account_id_accounts_id_fk";--> statement-breakpoint
ALTER TABLE "payment_allocations" DROP CONSTRAINT IF EXISTS "payment_allocations_payment_id_payments_id_fk";--> statement-breakpoint
ALTER TABLE "payment_allocations" DROP CONSTRAINT IF EXISTS "payment_allocations_obligation_id_payment_obligations_id_fk";--> statement-breakpoint
ALTER TABLE "ledger_entries" DROP CONSTRAINT IF EXISTS "ledger_entries_account_id_accounts_id_fk";--> statement-breakpoint
ALTER TABLE "ledger_entries" DROP CONSTRAINT IF EXISTS "ledger_entries_source_payment_id_payments_id_fk";--> statement-breakpoint
ALTER TABLE "ledger_entries" DROP CONSTRAINT IF EXISTS "ledger_entries_source_cash_session_id_cash_sessions_id_fk";--> statement-breakpoint
ALTER TABLE "ledger_entries" DROP CONSTRAINT IF EXISTS "ledger_entries_source_adjustment_id_cash_adjustments_id_fk";
