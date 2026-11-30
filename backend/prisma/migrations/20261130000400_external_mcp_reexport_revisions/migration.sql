ALTER TABLE "CapabilityRevision"
    ALTER COLUMN "graph" DROP NOT NULL,
    ADD COLUMN "externalMcpPinId" UUID,
    ADD CONSTRAINT "CapabilityRevision_execution_source_check"
        CHECK (("graph" IS NULL) <> ("externalMcpPinId" IS NULL)),
    ADD CONSTRAINT "CapabilityRevision_projectId_externalMcpPinId_fkey"
        FOREIGN KEY ("projectId", "externalMcpPinId")
        REFERENCES "ExternalMcpToolPin" ("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
