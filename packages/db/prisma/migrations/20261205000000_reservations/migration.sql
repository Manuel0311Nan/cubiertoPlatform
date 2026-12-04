-- F3 núcleo de reservas (03-reservas.md): turnos y reglas (RES-11), clientes, reservas, mesas asignadas,
-- historial y límite de peticiones públicas (RES-14). Cierre de un solo turno (ClosedDate.shiftId) y foto
-- de fondo del plano (FloorZone.photo*, RES-16). Campos de RES-19 (reseña) y RES-20 (WhatsApp), aún sin uso.

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'NO_SHOW', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_VENUE', 'WAITLIST');

-- CreateEnum
CREATE TYPE "ReservationSource" AS ENUM ('WEB', 'WIDGET', 'PHONE', 'WHATSAPP', 'WALK_IN', 'STAFF');

-- AlterTable
ALTER TABLE "ClosedDate" ADD COLUMN     "shiftId" TEXT;

-- AlterTable
ALTER TABLE "FloorZone" ADD COLUMN     "photoHeight" INTEGER,
ADD COLUMN     "photoUrl" TEXT,
ADD COLUMN     "photoWidth" INTEGER;

-- AlterTable
ALTER TABLE "Venue" ADD COLUMN     "googleReviewUrl" TEXT;

-- CreateTable
CREATE TABLE "ReservationSettings" (
    "tenantId" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "autoConfirm" BOOLEAN NOT NULL DEFAULT true,
    "minAdvanceMinutes" INTEGER NOT NULL DEFAULT 60,
    "maxAdvanceDays" INTEGER NOT NULL DEFAULT 60,
    "maxOnlinePartySize" INTEGER NOT NULL DEFAULT 8,
    "durationByPartySize" JSONB NOT NULL DEFAULT '[{"upTo":2,"minutes":90},{"upTo":6,"minutes":120},{"upTo":99,"minutes":150}]',
    "cancellationCutoffMinutes" INTEGER NOT NULL DEFAULT 120,
    "reminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "whatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
    "reviewRequestEnabled" BOOLEAN NOT NULL DEFAULT false,
    "whatsappMessage" TEXT,
    "policyText" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ReservationSettings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "daysOfWeek" INTEGER[],
    "firstSeating" TEXT NOT NULL,
    "lastSeating" TEXT NOT NULL,
    "slotIntervalMinutes" INTEGER NOT NULL DEFAULT 15,
    "maxCoversPerSlot" INTEGER NOT NULL,
    "maxConcurrentCovers" INTEGER NOT NULL,
    "validFrom" TEXT,
    "validTo" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "dietaryNotes" TEXT,
    "dietaryConsentAt" TIMESTAMPTZ(3),
    "marketingConsentAt" TIMESTAMPTZ(3),
    "reviewEmailOptOutAt" TIMESTAMPTZ(3),
    "lastReviewRequestAt" TIMESTAMPTZ(3),
    "visitCount" INTEGER NOT NULL DEFAULT 0,
    "noShowCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "anonymizedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reservation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "partySize" INTEGER NOT NULL,
    "status" "ReservationStatus" NOT NULL,
    "source" "ReservationSource" NOT NULL,
    "customerComment" TEXT,
    "staffNotes" TEXT,
    "shiftId" TEXT NOT NULL,
    "cancelTokenHash" TEXT NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "whatsappOptInAt" TIMESTAMPTZ(3),
    "reviewRequestedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationTable" (
    "tenantId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,

    CONSTRAINT "ReservationTable_pkey" PRIMARY KEY ("reservationId","tableId")
);

-- CreateTable
CREATE TABLE "ReservationEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actorUserId" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateLimitHit" (
    "tenantId" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "windowStart" TIMESTAMPTZ(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "RateLimitHit_pkey" PRIMARY KEY ("tenantId","bucket","keyHash","windowStart")
);

-- CreateIndex
CREATE INDEX "Shift_tenantId_venueId_idx" ON "Shift"("tenantId", "venueId");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_id_tenantId_key" ON "Shift"("id", "tenantId");

-- CreateIndex
CREATE INDEX "Customer_tenantId_email_idx" ON "Customer"("tenantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_id_tenantId_key" ON "Customer"("id", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_tenantId_phone_key" ON "Customer"("tenantId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_cancelTokenHash_key" ON "Reservation"("cancelTokenHash");

-- CreateIndex
CREATE INDEX "Reservation_tenantId_venueId_startsAt_idx" ON "Reservation"("tenantId", "venueId", "startsAt");

-- CreateIndex
CREATE INDEX "Reservation_tenantId_status_idx" ON "Reservation"("tenantId", "status");

-- CreateIndex
CREATE INDEX "Reservation_tenantId_customerId_idx" ON "Reservation"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_id_tenantId_key" ON "Reservation"("id", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_tenantId_code_key" ON "Reservation"("tenantId", "code");

-- CreateIndex
CREATE INDEX "ReservationTable_tenantId_tableId_idx" ON "ReservationTable"("tenantId", "tableId");

-- CreateIndex
CREATE INDEX "ReservationEvent_tenantId_reservationId_idx" ON "ReservationEvent"("tenantId", "reservationId");

-- CreateIndex
CREATE INDEX "RateLimitHit_tenantId_windowStart_idx" ON "RateLimitHit"("tenantId", "windowStart");

-- CreateIndex
CREATE UNIQUE INDEX "Table_id_tenantId_key" ON "Table"("id", "tenantId");

-- AddForeignKey
ALTER TABLE "ClosedDate" ADD CONSTRAINT "ClosedDate_shiftId_tenantId_fkey" FOREIGN KEY ("shiftId", "tenantId") REFERENCES "Shift"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationSettings" ADD CONSTRAINT "ReservationSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_venueId_tenantId_fkey" FOREIGN KEY ("venueId", "tenantId") REFERENCES "Venue"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_venueId_tenantId_fkey" FOREIGN KEY ("venueId", "tenantId") REFERENCES "Venue"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_customerId_tenantId_fkey" FOREIGN KEY ("customerId", "tenantId") REFERENCES "Customer"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_shiftId_tenantId_fkey" FOREIGN KEY ("shiftId", "tenantId") REFERENCES "Shift"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationTable" ADD CONSTRAINT "ReservationTable_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationTable" ADD CONSTRAINT "ReservationTable_reservationId_tenantId_fkey" FOREIGN KEY ("reservationId", "tenantId") REFERENCES "Reservation"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationTable" ADD CONSTRAINT "ReservationTable_tableId_tenantId_fkey" FOREIGN KEY ("tableId", "tenantId") REFERENCES "Table"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEvent" ADD CONSTRAINT "ReservationEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEvent" ADD CONSTRAINT "ReservationEvent_reservationId_tenantId_fkey" FOREIGN KEY ("reservationId", "tenantId") REFERENCES "Reservation"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateLimitHit" ADD CONSTRAINT "RateLimitHit_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- RLS (CLAUDE.md §6.1): misma política que el resto de tablas de un tenant (migración *_rls).
GRANT SELECT, INSERT, UPDATE, DELETE ON "ReservationSettings" TO cubierto_app;
ALTER TABLE "ReservationSettings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ReservationSettings" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "Shift" TO cubierto_app;
ALTER TABLE "Shift" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Shift" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "Customer" TO cubierto_app;
ALTER TABLE "Customer" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Customer" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "Reservation" TO cubierto_app;
ALTER TABLE "Reservation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Reservation" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "ReservationTable" TO cubierto_app;
ALTER TABLE "ReservationTable" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ReservationTable" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "ReservationEvent" TO cubierto_app;
ALTER TABLE "ReservationEvent" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ReservationEvent" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "RateLimitHit" TO cubierto_app;
ALTER TABLE "RateLimitHit" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "RateLimitHit" TO cubierto_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

