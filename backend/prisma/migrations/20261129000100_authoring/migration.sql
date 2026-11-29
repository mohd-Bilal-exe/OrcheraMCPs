CREATE TYPE "ProjectRole" AS ENUM ('owner', 'editor');

CREATE TABLE "User" (
    "id" UUID PRIMARY KEY,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL
);
CREATE UNIQUE INDEX "User_issuer_subject_key" ON "User" ("issuer", "subject");

CREATE TABLE "Project" (
    "id" UUID PRIMARY KEY,
    "name" TEXT NOT NULL
);

CREATE TABLE "ProjectMembership" (
    "projectId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "ProjectRole" NOT NULL,
    PRIMARY KEY ("projectId", "userId"),
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ProjectMembership_userId_idx" ON "ProjectMembership" ("userId");

CREATE TABLE "Capability" (
    "projectId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "headRevision" INTEGER NOT NULL DEFAULT 0 CHECK ("headRevision" >= 0),
    "archivedAt" TIMESTAMP(3),
    PRIMARY KEY ("projectId", "id"),
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Capability_projectId_name_key" ON "Capability" ("projectId", "name");

CREATE TABLE "CapabilityRevision" (
    "projectId" UUID NOT NULL,
    "capabilityId" UUID NOT NULL,
    "revision" INTEGER NOT NULL CHECK ("revision" > 0),
    "schemaVersion" INTEGER NOT NULL CHECK ("schemaVersion" > 0),
    "graph" JSONB NOT NULL,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("projectId", "capabilityId", "revision"),
    FOREIGN KEY ("projectId", "capabilityId") REFERENCES "Capability" ("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("createdBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE FUNCTION forbid_capability_revision_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Capability revisions are append-only';
END;
$$;

CREATE TRIGGER "CapabilityRevision_append_only"
BEFORE UPDATE OR DELETE ON "CapabilityRevision"
FOR EACH ROW EXECUTE FUNCTION forbid_capability_revision_mutation();
