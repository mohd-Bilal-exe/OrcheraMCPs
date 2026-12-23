ALTER TABLE "Capability" ADD COLUMN "approvalEpoch" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DeploymentApproval" ADD COLUMN "approvalEpoch" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "DatabaseConnection" (
  "projectId" UUID NOT NULL REFERENCES "Project"(id) ON DELETE RESTRICT,
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "engine" TEXT NOT NULL CHECK ("engine" IN ('orchera','postgresql','mysql','mongodb','sqlite','libsql')),
  "table" TEXT NOT NULL,
  "operations" TEXT[] NOT NULL,
  "columns" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'approved' CHECK ("status" IN ('approved','revoked')),
  "host" TEXT,
  "port" INTEGER,
  "database" TEXT,
  "keyVersion" TEXT,
  "nonce" BYTEA,
  "ciphertext" BYTEA,
  "tag" BYTEA,
  "sqliteFile" BYTEA,
  PRIMARY KEY ("projectId","id"),
  CHECK ("sqliteFile" IS NULL OR octet_length("sqliteFile") <= 524288)
);
CREATE TABLE "DatabaseRecord" (
  "projectId" UUID NOT NULL,
  "connectionId" UUID NOT NULL,
  "id" UUID NOT NULL,
  "data" JSONB NOT NULL,
  PRIMARY KEY ("projectId","connectionId","id"),
  FOREIGN KEY ("projectId","connectionId") REFERENCES "DatabaseConnection"("projectId","id") ON DELETE CASCADE
);
