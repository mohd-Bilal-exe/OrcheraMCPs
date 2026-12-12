BEGIN;

LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "UserIdentity" (
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    PRIMARY KEY ("issuer", "subject"),
    FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "UserIdentity_userId_idx" ON "UserIdentity" ("userId");

INSERT INTO "UserIdentity" ("issuer", "subject", "userId")
SELECT "issuer", "subject", "id" FROM "User";

-- Keep identities synchronized for the legacy writer during a rolling upgrade or rollback.
CREATE FUNCTION record_legacy_user_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    INSERT INTO "UserIdentity" ("issuer", "subject", "userId")
    VALUES (NEW."issuer", NEW."subject", NEW."id");
    RETURN NEW;
END;
$$;

CREATE TRIGGER "User_record_legacy_identity"
AFTER INSERT ON "User"
FOR EACH ROW EXECUTE FUNCTION record_legacy_user_identity();

COMMIT;
