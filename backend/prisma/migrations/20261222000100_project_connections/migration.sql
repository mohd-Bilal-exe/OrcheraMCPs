ALTER TABLE "Project"
  ADD COLUMN "publicReadsEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "agentPublishEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ProjectConnection" (
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('https', 'external-mcp')),
  "url" TEXT NOT NULL,
  "origin" TEXT NOT NULL,
  "operations" TEXT[] NOT NULL CHECK (cardinality("operations") BETWEEN 1 AND 32),
  "requiresCredential" BOOLEAN NOT NULL,
  "credentialId" UUID,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'revoked')),
  "requestedBy" UUID NOT NULL,
  "approvedBy" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("projectId", "id"),
  CHECK ("status" <> 'approved' OR ("credentialId" IS NOT NULL) = "requiresCredential")
);
CREATE INDEX "ProjectConnection_projectId_status_idx" ON "ProjectConnection"("projectId", "status");
CREATE UNIQUE INDEX "ProjectConnection_approved_external_url_key"
  ON "ProjectConnection"("projectId", "url")
  WHERE "kind" = 'external-mcp' AND "status" = 'approved';
