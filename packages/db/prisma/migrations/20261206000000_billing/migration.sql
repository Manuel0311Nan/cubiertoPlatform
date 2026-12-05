-- Cobro con Stripe (05-pagos.md §6, BILL-02, BILL-03, BILL-08, BILL-09, BILL-10).
-- Expand: solo añade columnas y tablas. Subscription no tiene filas antes de este cambio.
-- CreateEnum
CREATE TYPE "BillingPlan" AS ENUM ('PACK', 'MODULES');

-- CreateEnum
CREATE TYPE "BillingCheckoutStatus" AS ENUM ('OPEN', 'COMPLETED', 'EXPIRED');

-- DropIndex
DROP INDEX "Subscription_tenantId_idx";

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "discount" JSONB,
ADD COLUMN     "pastDueSince" TIMESTAMPTZ(3),
ADD COLUMN     "paymentMethod" JSONB,
ADD COLUMN     "plan" "BillingPlan" NOT NULL DEFAULT 'MODULES',
ADD COLUMN     "trialEnd" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "billingName" TEXT,
ADD COLUMN     "billingTaxId" TEXT;

-- CreateTable
CREATE TABLE "BillingInvoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stripeInvoiceId" TEXT NOT NULL,
    "number" TEXT,
    "status" TEXT NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "taxCents" INTEGER NOT NULL,
    "hostedUrl" TEXT,
    "pdfUrl" TEXT,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BillingInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingCheckout" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "status" "BillingCheckoutStatus" NOT NULL DEFAULT 'OPEN',
    "stripeSessionId" TEXT,
    "url" TEXT,
    "expiresAt" TIMESTAMPTZ(3),
    "createdByUserId" TEXT,
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BillingCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingInvoice_stripeInvoiceId_key" ON "BillingInvoice"("stripeInvoiceId");

-- CreateIndex
CREATE INDEX "BillingInvoice_tenantId_issuedAt_idx" ON "BillingInvoice"("tenantId", "issuedAt");

-- CreateIndex
CREATE UNIQUE INDEX "BillingCheckout_stripeSessionId_key" ON "BillingCheckout"("stripeSessionId");

-- CreateIndex
CREATE INDEX "BillingCheckout_tenantId_createdAt_idx" ON "BillingCheckout"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_tenantId_key" ON "Subscription"("tenantId");

-- AddForeignKey
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingCheckout" ADD CONSTRAINT "BillingCheckout_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- RLS (CLAUDE.md §6.1): misma política que el resto de tablas de un tenant (migración *_rls).
GRANT SELECT, INSERT, UPDATE, DELETE ON "BillingInvoice" TO cubierto_app;
ALTER TABLE "BillingInvoice" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "BillingInvoice" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "BillingCheckout" TO cubierto_app;
ALTER TABLE "BillingCheckout" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "BillingCheckout" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- BILL-08: el webhook registra el id del evento en la misma transacción que los cambios del local,
-- que corre con el rol de la app. La tabla no tiene datos de clientes (solo ids de eventos).
GRANT SELECT, INSERT ON "ProcessedWebhook" TO cubierto_app;
