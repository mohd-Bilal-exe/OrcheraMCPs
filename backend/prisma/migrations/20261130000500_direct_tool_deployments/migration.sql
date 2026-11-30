CREATE TABLE "DeploymentApproval" (
    "projectId" UUID NOT NULL,
    "capabilityId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "approvedBy" UUID NOT NULL REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "approvedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    PRIMARY KEY ("projectId", "capabilityId", "id"),
    FOREIGN KEY ("projectId", "capabilityId", "revision")
        REFERENCES "CapabilityRevision" ("projectId", "capabilityId", "revision") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "PublishedDeployment" (
    "projectId" UUID NOT NULL,
    "capabilityId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "artifact" JSONB NOT NULL CHECK (jsonb_typeof("artifact") = 'object'),
    "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("projectId", "capabilityId", "id"),
    UNIQUE ("projectId", "capabilityId", "id", "name"),
    FOREIGN KEY ("projectId", "capabilityId", "id")
        REFERENCES "DeploymentApproval" ("projectId", "capabilityId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "ActiveDeployment" (
    "projectId" UUID NOT NULL,
    "capabilityId" UUID NOT NULL,
    "deploymentId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    PRIMARY KEY ("projectId", "capabilityId"),
    CONSTRAINT "ActiveDeployment_projectId_name_key" UNIQUE ("projectId", "name"),
    FOREIGN KEY ("projectId", "capabilityId", "deploymentId", "name")
        REFERENCES "PublishedDeployment" ("projectId", "capabilityId", "id", "name") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "DeploymentActivation" (
    "id" UUID PRIMARY KEY,
    "projectId" UUID NOT NULL,
    "capabilityId" UUID NOT NULL,
    "deploymentId" UUID NOT NULL,
    "actorId" UUID NOT NULL REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "action" TEXT NOT NULL CHECK ("action" IN ('publish', 'rollback')),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("projectId", "capabilityId", "deploymentId")
        REFERENCES "PublishedDeployment" ("projectId", "capabilityId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE FUNCTION forbid_deployment_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Tool pins and deployment history are append-only';
END;
$$;

CREATE TRIGGER "ExternalMcpToolPin_append_only"
BEFORE UPDATE OR DELETE ON "ExternalMcpToolPin"
FOR EACH ROW EXECUTE FUNCTION forbid_deployment_history_mutation();

CREATE TRIGGER "DeploymentApproval_append_only"
BEFORE UPDATE OR DELETE ON "DeploymentApproval"
FOR EACH ROW EXECUTE FUNCTION forbid_deployment_history_mutation();

CREATE TRIGGER "PublishedDeployment_append_only"
BEFORE UPDATE OR DELETE ON "PublishedDeployment"
FOR EACH ROW EXECUTE FUNCTION forbid_deployment_history_mutation();

CREATE TRIGGER "DeploymentActivation_append_only"
BEFORE UPDATE OR DELETE ON "DeploymentActivation"
FOR EACH ROW EXECUTE FUNCTION forbid_deployment_history_mutation();
