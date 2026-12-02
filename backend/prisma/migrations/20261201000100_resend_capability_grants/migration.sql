CREATE TABLE "ResendCapabilityGrant" (
  "projectId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "capabilityId" UUID NOT NULL,
  CONSTRAINT "ResendCapabilityGrant_pkey" PRIMARY KEY ("projectId", "userId", "capabilityId"),
  CONSTRAINT "ResendCapabilityGrant_projectId_userId_fkey"
    FOREIGN KEY ("projectId", "userId") REFERENCES "ProjectMembership" ("projectId", "userId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ResendCapabilityGrant_projectId_capabilityId_fkey"
    FOREIGN KEY ("projectId", "capabilityId") REFERENCES "Capability" ("projectId", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ResendCapabilityGrant_projectId_capabilityId_idx"
  ON "ResendCapabilityGrant" ("projectId", "capabilityId");
