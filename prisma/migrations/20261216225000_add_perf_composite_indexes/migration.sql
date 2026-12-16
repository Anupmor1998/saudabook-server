-- CreateIndex
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_userId_status_couponId_idx" ON "SubscriptionPayment"("userId", "status", "couponId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_userId_createdAt_idx" ON "SubscriptionPayment"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Customer_userId_createdAt_idx" ON "Customer"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Manufacturer_userId_createdAt_idx" ON "Manufacturer"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_fyStartYear_orderDate_orderNo_idx" ON "Order"("userId", "fyStartYear", "orderDate", "orderNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_manufacturerId_orderDate_idx" ON "Order"("userId", "manufacturerId", "orderDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_customerId_status_orderDate_idx" ON "Order"("userId", "customerId", "status", "orderDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_manufacturerId_quantityUnit_status_orderDate_idx" ON "Order"("userId", "manufacturerId", "quantityUnit", "status", "orderDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_qualityId_status_idx" ON "Order"("userId", "qualityId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_userId_carriedForwardFromOrderId_idx" ON "Order"("userId", "carriedForwardFromOrderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderActivity_userId_createdAt_idx" ON "OrderActivity"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderActivity_userId_orderId_createdAt_idx" ON "OrderActivity"("userId", "orderId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderActivity_userId_action_createdAt_idx" ON "OrderActivity"("userId", "action", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentReceipt_userId_fyStartYear_date_idx" ON "PaymentReceipt"("userId", "fyStartYear", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PendingPayment_userId_fyStartYear_status_createdAt_idx" ON "PendingPayment"("userId", "fyStartYear", "status", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PendingPayment_userId_fyStartYear_status_dueDate_idx" ON "PendingPayment"("userId", "fyStartYear", "status", "dueDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PendingPayment_userId_status_balanceAmount_idx" ON "PendingPayment"("userId", "status", "balanceAmount");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentEntry_userId_fyStartYear_date_serialNo_idx" ON "PaymentEntry"("userId", "fyStartYear", "date", "serialNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentEntry_userId_fyStartYear_partyType_manufacturerId_idx" ON "PaymentEntry"("userId", "fyStartYear", "partyType", "manufacturerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentEntry_userId_fyStartYear_partyType_adjustedAgainst_customerId_idx" ON "PaymentEntry"("userId", "fyStartYear", "partyType", "adjustedAgainst", "customerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentEntry_userId_customerId_partyType_adjustedAgainst_isFullySettled_idx" ON "PaymentEntry"("userId", "customerId", "partyType", "adjustedAgainst", "isFullySettled");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentEntry_userId_partyType_manufacturerId_date_idx" ON "PaymentEntry"("userId", "partyType", "manufacturerId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupportTicket_userId_createdAt_idx" ON "SupportTicket"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupportTicket_status_priority_idx" ON "SupportTicket"("status", "priority");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Coupon_isActive_isPublic_expiresAt_idx" ON "Coupon"("isActive", "isPublic", "expiresAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Coupon_isActive_showBanner_expiresAt_idx" ON "Coupon"("isActive", "showBanner", "expiresAt");
