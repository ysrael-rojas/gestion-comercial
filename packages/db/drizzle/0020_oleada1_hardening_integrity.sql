ALTER TABLE "tax_rates" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "legal_thresholds" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
DO $$
DECLARE
  v_first_org_id uuid;
BEGIN
  SELECT id INTO v_first_org_id
  FROM "organizations"
  ORDER BY created_at ASC, id ASC
  LIMIT 1;

  IF v_first_org_id IS NULL THEN
    DELETE FROM "tax_rates" WHERE "organization_id" IS NULL;
    DELETE FROM "legal_thresholds" WHERE "organization_id" IS NULL;
  ELSE
    INSERT INTO "tax_rates" (
      "id",
      "organization_id",
      "kind",
      "rate",
      "valid_from",
      "valid_to",
      "legal_reference",
      "created_at",
      "created_by"
    )
    SELECT
      gen_random_uuid(),
      o.id,
      t.kind,
      t.rate,
      t.valid_from,
      t.valid_to,
      t.legal_reference,
      t.created_at,
      t.created_by
    FROM "tax_rates" t
    CROSS JOIN "organizations" o
    WHERE t.organization_id IS NULL
      AND o.id <> v_first_org_id;

    UPDATE "tax_rates"
    SET "organization_id" = v_first_org_id
    WHERE "organization_id" IS NULL;

    INSERT INTO "legal_thresholds" (
      "id",
      "organization_id",
      "kind",
      "amount",
      "currency",
      "valid_from",
      "valid_to",
      "legal_reference",
      "created_at",
      "created_by"
    )
    SELECT
      gen_random_uuid(),
      o.id,
      lt.kind,
      lt.amount,
      lt.currency,
      lt.valid_from,
      lt.valid_to,
      lt.legal_reference,
      lt.created_at,
      lt.created_by
    FROM "legal_thresholds" lt
    CROSS JOIN "organizations" o
    WHERE lt.organization_id IS NULL
      AND o.id <> v_first_org_id;

    UPDATE "legal_thresholds"
    SET "organization_id" = v_first_org_id
    WHERE "organization_id" IS NULL;
  END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "tax_rates" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "legal_thresholds" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_thresholds" ADD CONSTRAINT "legal_thresholds_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tax_rates_org_kind_active_unique" ON "tax_rates" USING btree ("organization_id","kind") WHERE "tax_rates"."valid_to" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "legal_thresholds_org_kind_currency_active_unique" ON "legal_thresholds" USING btree ("organization_id","kind","currency") WHERE "legal_thresholds"."valid_to" IS NULL;--> statement-breakpoint
ALTER TABLE "tax_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tax_rates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tax_rates_org_isolation" ON "tax_rates"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "legal_thresholds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "legal_thresholds" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "legal_thresholds_org_isolation" ON "legal_thresholds"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_org_idempotency_key_unique" ON "sales" USING btree ("organization_id","idempotency_key") WHERE "sales"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "purchases_org_idempotency_key_unique" ON "purchases" USING btree ("organization_id","idempotency_key") WHERE "purchases"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION check_payment_allocation_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_payment payments%ROWTYPE;
  v_obligation payment_obligations%ROWTYPE;
  v_doc_currency char(3);
  v_payment_total numeric(16,2);
  v_obligation_total numeric(16,2);
BEGIN
  SELECT * INTO v_payment
  FROM payments
  WHERE id = NEW.payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment_allocations: payment_id % does not exist', NEW.payment_id
      USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_obligation
  FROM payment_obligations
  WHERE id = NEW.obligation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment_allocations: obligation_id % does not exist', NEW.obligation_id
      USING ERRCODE = '23503';
  END IF;

  IF v_payment.organization_id <> NEW.organization_id OR v_obligation.organization_id <> NEW.organization_id THEN
    RAISE EXCEPTION 'payment_allocations: organization_id mismatch'
      USING ERRCODE = '23514';
  END IF;

  IF v_payment.status <> 'settled' THEN
    RAISE EXCEPTION 'payment_allocations: cannot allocate a reversed payment (%).', NEW.payment_id
      USING ERRCODE = '23514';
  END IF;

  IF v_payment.sale_id IS NOT NULL OR v_payment.purchase_id IS NOT NULL THEN
    IF (v_payment.sale_id IS DISTINCT FROM v_obligation.sale_id)
       OR (v_payment.purchase_id IS DISTINCT FROM v_obligation.purchase_id) THEN
      RAISE EXCEPTION 'payment_allocations: payment and obligation must belong to the same document'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF v_payment.counterparty_id IS NULL THEN
      RAISE EXCEPTION 'payment_allocations: batch payment requires counterparty_id'
        USING ERRCODE = '23514';
    END IF;

    IF v_payment.direction = 'in' AND v_payment.kind = 'sale' THEN
      IF v_obligation.kind <> 'receivable' OR v_obligation.sale_id IS NULL THEN
        RAISE EXCEPTION 'payment_allocations: receivable batch payment must allocate to sale obligations'
          USING ERRCODE = '23514';
      END IF;
      PERFORM 1
      FROM sales s
      WHERE s.id = v_obligation.sale_id
        AND s.organization_id = NEW.organization_id
        AND s.counterparty_id = v_payment.counterparty_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'payment_allocations: batch payment counterparty mismatch with sale obligation'
          USING ERRCODE = '23514';
      END IF;
    ELSIF v_payment.direction = 'out' AND v_payment.kind = 'purchase' THEN
      IF v_obligation.kind <> 'payable' OR v_obligation.purchase_id IS NULL THEN
        RAISE EXCEPTION 'payment_allocations: payable batch payment must allocate to purchase obligations'
          USING ERRCODE = '23514';
      END IF;
      PERFORM 1
      FROM purchases p
      WHERE p.id = v_obligation.purchase_id
        AND p.organization_id = NEW.organization_id
        AND p.supplier_id = v_payment.counterparty_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'payment_allocations: batch payment counterparty mismatch with purchase obligation'
          USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'payment_allocations: invalid batch payment direction/kind combination'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_obligation.sale_id IS NOT NULL THEN
    SELECT s.currency INTO v_doc_currency
    FROM sales s
    WHERE s.id = v_obligation.sale_id
      AND s.organization_id = NEW.organization_id;
  ELSIF v_obligation.purchase_id IS NOT NULL THEN
    SELECT p.currency INTO v_doc_currency
    FROM purchases p
    WHERE p.id = v_obligation.purchase_id
      AND p.organization_id = NEW.organization_id;
  END IF;

  IF v_doc_currency IS NOT NULL AND TRIM(v_payment.currency) <> TRIM(v_doc_currency) THEN
    RAISE EXCEPTION 'payment_allocations: payment currency (%) does not match document currency (%)',
      TRIM(v_payment.currency), TRIM(v_doc_currency)
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(pa.allocated_amount), 0)::numeric(16,2)
    INTO v_payment_total
  FROM payment_allocations pa
  WHERE pa.payment_id = NEW.payment_id
    AND (TG_OP <> 'UPDATE' OR pa.id <> OLD.id);

  IF (v_payment_total + NEW.allocated_amount) > v_payment.amount THEN
    RAISE EXCEPTION 'payment_allocations exceed payment amount (% + % > %)',
      v_payment_total, NEW.allocated_amount, v_payment.amount
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(pa.allocated_amount), 0)::numeric(16,2)
    INTO v_obligation_total
  FROM payment_allocations pa
  INNER JOIN payments p ON p.id = pa.payment_id
  WHERE pa.obligation_id = NEW.obligation_id
    AND p.status = 'settled'
    AND (TG_OP <> 'UPDATE' OR pa.id <> OLD.id);

  IF (v_obligation_total + NEW.allocated_amount) > v_obligation.expected_amount THEN
    RAISE EXCEPTION 'payment_allocations exceed obligation expected_amount (% + % > %)',
      v_obligation_total, NEW.allocated_amount, v_obligation.expected_amount
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
