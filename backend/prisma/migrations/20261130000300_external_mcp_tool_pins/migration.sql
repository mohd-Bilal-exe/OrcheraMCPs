CREATE TABLE "ExternalMcpToolPin" (
    "projectId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
    "snapshot" JSONB NOT NULL,
    "credentialId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("projectId", "id"),
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ExternalMcpToolPin_projectId_fingerprint_key"
    ON "ExternalMcpToolPin" ("projectId", "fingerprint");
