-- Ola 4 (8/12/2026): ficha de la web del local (WEB-16) y bajas de módulos programadas (BILL-06).

-- CreateEnum
CREATE TYPE "WebsiteStatus" AS ENUM ('IN_PROGRESS', 'LIVE', 'PAUSED');

-- CreateTable
CREATE TABLE "PendingModuleChange" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "module" "ModuleKey" NOT NULL,
    "action" TEXT NOT NULL,
    "effectiveAt" TIMESTAMPTZ(3) NOT NULL,
    "appliedAt" TIMESTAMPTZ(3),
    "canceledAt" TIMESTAMPTZ(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingModuleChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Website" (
    "tenantId" TEXT NOT NULL,
    "primaryDomain" TEXT,
    "status" "WebsiteStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "liveAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Website_pkey" PRIMARY KEY ("tenantId")
);

-- CreateIndex
CREATE INDEX "PendingModuleChange_tenantId_effectiveAt_idx" ON "PendingModuleChange"("tenantId", "effectiveAt");

-- CreateIndex
CREATE INDEX "PendingModuleChange_effectiveAt_appliedAt_idx" ON "PendingModuleChange"("effectiveAt", "appliedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Website_primaryDomain_key" ON "Website"("primaryDomain");

-- AddForeignKey
ALTER TABLE "PendingModuleChange" ADD CONSTRAINT "PendingModuleChange_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Website" ADD CONSTRAINT "Website_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (CLAUDE.md §6.1): misma política que el resto de tablas de un tenant (migración *_rls).
GRANT SELECT, INSERT, UPDATE, DELETE ON "Website" TO cubierto_app;
ALTER TABLE "Website" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Website" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "PendingModuleChange" TO cubierto_app;
ALTER TABLE "PendingModuleChange" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PendingModuleChange" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
