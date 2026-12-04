-- CreateTable
CREATE TABLE "rate_cards" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_account_id" UUID NOT NULL,
    "service_type_id" UUID NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rate_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_billing_marks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "invoice_ref" VARCHAR(40),
    "marked_by_id" UUID,
    "marked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trip_billing_marks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rate_cards_tenant_id_active_idx" ON "rate_cards"("tenant_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "rate_cards_tenant_id_customer_account_id_service_type_id_key" ON "rate_cards"("tenant_id", "customer_account_id", "service_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "trip_billing_marks_trip_id_key" ON "trip_billing_marks"("trip_id");

-- CreateIndex
CREATE INDEX "trip_billing_marks_tenant_id_marked_at_idx" ON "trip_billing_marks"("tenant_id", "marked_at");

-- AddForeignKey
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_customer_account_id_fkey" FOREIGN KEY ("customer_account_id") REFERENCES "customer_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_service_type_id_fkey" FOREIGN KEY ("service_type_id") REFERENCES "service_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_billing_marks" ADD CONSTRAINT "trip_billing_marks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_billing_marks" ADD CONSTRAINT "trip_billing_marks_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reglas de dinero a nivel de base de datos (ADR-042): centavos enteros, positivos y acotados; moneda ISO de 3 letras.
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_amount_minor_range" CHECK ("amount_minor" > 0 AND "amount_minor" <= 100000000);
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "trip_billing_marks" ADD CONSTRAINT "trip_billing_marks_amount_minor_range" CHECK ("amount_minor" > 0 AND "amount_minor" <= 100000000);
ALTER TABLE "trip_billing_marks" ADD CONSTRAINT "trip_billing_marks_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
