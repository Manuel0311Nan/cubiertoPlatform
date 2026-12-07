-- Ola 3 (7/12/2026): foto del plano (RES-16), fotos de platos (MENU-03) y traducción de la carta (MENU-07).

-- CreateEnum
CREATE TYPE "TranslationStatus" AS ENUM ('DRAFT_AI', 'REVIEWED', 'STALE');

-- AlterTable
ALTER TABLE "FloorZone" ADD COLUMN     "deletedAt" TIMESTAMPTZ(3),
ADD COLUMN     "photoKey" TEXT;

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN     "imageKey" TEXT,
ADD COLUMN     "keepName" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Translation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "status" "TranslationStatus" NOT NULL DEFAULT 'DRAFT_AI',
    "sourceHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Translation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Translation_tenantId_locale_idx" ON "Translation"("tenantId", "locale");

-- CreateIndex
CREATE UNIQUE INDEX "Translation_tenantId_entityType_entityId_locale_key" ON "Translation"("tenantId", "entityType", "entityId", "locale");

-- AddForeignKey
ALTER TABLE "Translation" ADD CONSTRAINT "Translation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (CLAUDE.md §6.1): misma política que el resto de tablas de un tenant (migración *_rls).
GRANT SELECT, INSERT, UPDATE, DELETE ON "Translation" TO cubierto_app;
ALTER TABLE "Translation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Translation" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
