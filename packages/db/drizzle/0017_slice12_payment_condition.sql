CREATE TYPE "public"."payment_condition" AS ENUM('cash', 'credit');--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "payment_condition" "payment_condition" DEFAULT 'cash' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "credit_due_date" date;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "installment_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "payment_condition" "payment_condition" DEFAULT 'cash' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "credit_due_date" date;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "installment_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
UPDATE "sales" AS s
SET
  "payment_condition" = 'credit',
  "installment_count" = LEAST(60, GREATEST(1, agg.ob_count)),
  "credit_due_date" = GREATEST(s."issue_date", agg.max_due_date)
FROM (
  SELECT
    po."sale_id",
    COUNT(*)::integer AS ob_count,
    MAX(po."due_date") AS max_due_date
  FROM "payment_obligations" po
  WHERE po."sale_id" IS NOT NULL
  GROUP BY po."sale_id"
) AS agg
WHERE s."id" = agg."sale_id"
  AND (agg.ob_count > 1 OR agg.max_due_date > s."issue_date");--> statement-breakpoint
UPDATE "purchases" AS p
SET
  "payment_condition" = 'credit',
  "installment_count" = LEAST(60, GREATEST(1, agg.ob_count)),
  "credit_due_date" = GREATEST(p."issue_date", agg.max_due_date)
FROM (
  SELECT
    po."purchase_id",
    COUNT(*)::integer AS ob_count,
    MAX(po."due_date") AS max_due_date
  FROM "payment_obligations" po
  WHERE po."purchase_id" IS NOT NULL
  GROUP BY po."purchase_id"
) AS agg
WHERE p."id" = agg."purchase_id"
  AND (agg.ob_count > 1 OR agg.max_due_date > p."issue_date");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_installment_count_range_check" CHECK ("sales"."installment_count" >= 1 AND "sales"."installment_count" <= 60);--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_payment_condition_consistent_check" CHECK (("sales"."payment_condition" = 'cash' AND "sales"."installment_count" = 1 AND "sales"."credit_due_date" IS NULL) OR ("sales"."payment_condition" = 'credit' AND "sales"."credit_due_date" IS NOT NULL AND "sales"."credit_due_date" >= "sales"."issue_date"));--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_installment_count_range_check" CHECK ("purchases"."installment_count" >= 1 AND "purchases"."installment_count" <= 60);--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_payment_condition_consistent_check" CHECK (("purchases"."payment_condition" = 'cash' AND "purchases"."installment_count" = 1 AND "purchases"."credit_due_date" IS NULL) OR ("purchases"."payment_condition" = 'credit' AND "purchases"."credit_due_date" IS NOT NULL AND "purchases"."credit_due_date" >= "purchases"."issue_date"));