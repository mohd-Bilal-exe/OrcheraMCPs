CREATE TABLE "DashboardSession" (
    "digest" CHAR(64) NOT NULL,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "DashboardSession_pkey" PRIMARY KEY ("digest")
);

CREATE INDEX "DashboardSession_expiresAt_idx" ON "DashboardSession"("expiresAt");

CREATE TABLE "DashboardLogin" (
    "digest" CHAR(64) NOT NULL,
    "state" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "verifier" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "DashboardLogin_pkey" PRIMARY KEY ("digest")
);

CREATE INDEX "DashboardLogin_expiresAt_idx" ON "DashboardLogin"("expiresAt");
