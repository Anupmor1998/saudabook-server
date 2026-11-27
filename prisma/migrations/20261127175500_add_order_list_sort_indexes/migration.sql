-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_fyStartYear_status_orderDate_idx" ON "Order"("userId", "fyStartYear", "status", "orderDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_fyStartYear_createdAt_idx" ON "Order"("userId", "fyStartYear", "createdAt");
