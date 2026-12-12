CREATE TABLE "McpExecutionGrant" (
  "projectId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "capabilityId" UUID NOT NULL,
  CONSTRAINT "McpExecutionGrant_pkey" PRIMARY KEY ("projectId", "userId", "capabilityId"),
  CONSTRAINT "McpExecutionGrant_projectId_userId_fkey"
    FOREIGN KEY ("projectId", "userId") REFERENCES "ProjectMembership" ("projectId", "userId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "McpExecutionGrant_projectId_capabilityId_fkey"
    FOREIGN KEY ("projectId", "capabilityId") REFERENCES "Capability" ("projectId", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "McpExecutionGrant_projectId_capabilityId_idx"
  ON "McpExecutionGrant" ("projectId", "capabilityId");

CREATE TABLE "McpManagementGrant" (
  "projectId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  CONSTRAINT "McpManagementGrant_pkey" PRIMARY KEY ("projectId", "userId"),
  CONSTRAINT "McpManagementGrant_projectId_userId_fkey"
    FOREIGN KEY ("projectId", "userId") REFERENCES "ProjectMembership" ("projectId", "userId")
    ON DELETE CASCADE ON UPDATE CASCADE
);
