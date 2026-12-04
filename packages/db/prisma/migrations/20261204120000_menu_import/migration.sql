-- MENU-11: crear la carta desde una foto o un PDF.

-- CreateEnum
CREATE TYPE "MenuImportStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN "needsReview" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "suggestedAllergens" "Allergen"[] DEFAULT ARRAY[]::"Allergen"[];

-- CreateTable
CREATE TABLE "MenuImport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "status" "MenuImportStatus" NOT NULL DEFAULT 'RUNNING',
    "partsTotal" INTEGER NOT NULL,
    "partsDone" INTEGER NOT NULL DEFAULT 0,
    "menuIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "MenuImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MenuImport_tenantId_createdAt_idx" ON "MenuImport"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "MenuImport" ADD CONSTRAINT "MenuImport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (CLAUDE.md §6.1): misma política que el resto de tablas de un tenant (migración *_rls).
GRANT SELECT, INSERT, UPDATE, DELETE ON "MenuImport" TO cubierto_app;
ALTER TABLE "MenuImport" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "MenuImport" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
