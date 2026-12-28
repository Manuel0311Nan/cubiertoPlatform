-- BILL-04 (28/12/2026): enlace de pago del alta de la web para un local que ya paga otros módulos. Solo añadidos (expand).

-- CreateEnum
CREATE TYPE "BillingCheckoutKind" AS ENUM ('SIGNUP', 'SITE_SETUP');

-- AlterEnum
ALTER TYPE "BillingCheckoutStatus" ADD VALUE 'PROCESSING' BEFORE 'COMPLETED';

-- AlterTable
ALTER TABLE "BillingCheckout" ADD COLUMN     "kind" "BillingCheckoutKind" NOT NULL DEFAULT 'SIGNUP';
