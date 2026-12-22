-- AlterTable
ALTER TABLE "PaymentEntry" ADD COLUMN IF NOT EXISTS "paymentCategory" TEXT NOT NULL DEFAULT 'COMMISSION';

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentEntry_userId_fyStartYear_paymentCategory_idx" ON "PaymentEntry"("userId", "fyStartYear", "paymentCategory");
