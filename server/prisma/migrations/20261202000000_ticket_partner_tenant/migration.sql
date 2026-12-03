ALTER TABLE "tickets" ADD COLUMN "tenantId" TEXT,
  ADD COLUMN "tenantName" TEXT;
CREATE INDEX "tickets_project_tenantId_idx" ON "tickets"("project", "tenantId");
