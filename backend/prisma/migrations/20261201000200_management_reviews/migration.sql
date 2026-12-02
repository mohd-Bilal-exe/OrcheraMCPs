CREATE TABLE "DeploymentReviewRequest" (
  "projectId" UUID NOT NULL,
  "capabilityId" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "requestedBy" UUID NOT NULL,
  "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeploymentReviewRequest_pkey" PRIMARY KEY ("projectId", "capabilityId", "revision"),
  CONSTRAINT "DeploymentReviewRequest_revision_fkey" FOREIGN KEY ("projectId", "capabilityId", "revision")
    REFERENCES "CapabilityRevision" ("projectId", "capabilityId", "revision") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DeploymentReviewRequest_requestedBy_fkey" FOREIGN KEY ("requestedBy")
    REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
