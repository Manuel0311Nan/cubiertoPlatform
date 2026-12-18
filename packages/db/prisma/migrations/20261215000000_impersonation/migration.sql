-- PLT-09 (15/12/2026): "Entrar como" del superadmin, guardado en su propia sesión. Solo añadidos (expand).

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "impersonatedTenantId" TEXT,
ADD COLUMN     "impersonationCanWrite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "impersonationExpiresAt" TIMESTAMPTZ(3),
ADD COLUMN     "impersonationStartedAt" TIMESTAMPTZ(3);

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_impersonatedTenantId_fkey" FOREIGN KEY ("impersonatedTenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

