CREATE TABLE "CapabilityProfile" (
  "id" UUID NOT NULL PRIMARY KEY,
  "projectId" UUID NOT NULL REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  UNIQUE ("projectId", "id")
);

CREATE TABLE "CapabilityProfileTool" (
  "projectId" UUID NOT NULL,
  "profileId" UUID NOT NULL,
  "capabilityId" UUID NOT NULL,
  PRIMARY KEY ("projectId", "profileId", "capabilityId"),
  FOREIGN KEY ("projectId", "profileId") REFERENCES "CapabilityProfile" ("projectId", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("projectId", "capabilityId") REFERENCES "Capability" ("projectId", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CapabilityProfileTool_projectId_capabilityId_idx"
  ON "CapabilityProfileTool" ("projectId", "capabilityId");
