-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_fyStartYear_orderDate_idx" ON "Order"("userId", "fyStartYear", "orderDate");
