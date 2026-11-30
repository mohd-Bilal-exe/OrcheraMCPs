CREATE TABLE "ProjectCredential" (
    "projectId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" = 'https-bearer'),
    "origin" TEXT NOT NULL,
    "keyVersion" TEXT NOT NULL,
    "nonce" BYTEA NOT NULL CHECK (octet_length("nonce") = 12),
    "ciphertext" BYTEA NOT NULL CHECK (octet_length("ciphertext") BETWEEN 1 AND 4096),
    "tag" BYTEA NOT NULL CHECK (octet_length("tag") = 16),
    PRIMARY KEY ("projectId", "id"),
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ProjectCredential_keyVersion_nonce_key"
    ON "ProjectCredential" ("keyVersion", "nonce");
