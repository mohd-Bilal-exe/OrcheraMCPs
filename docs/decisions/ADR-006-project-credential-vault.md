# ADR-006 Project credential vault

Status: Accepted for the MVP-07 vault slice.

Store project-owned outbound credentials in PostgreSQL. Begin with the typed `https-bearer` credential, which contains one bearer token bound to one canonical HTTPS origin. Dashboard project owners can create, enumerate metadata, rewrap and revoke credentials. An editor's authoring permission grants no credential access. The control plane applies its existing dashboard session and same-origin mutation checks. Each vault query also checks current project ownership. The server-side resolver requires the owner actor, project, credential ID and exact destination origin.

Use AES-256-GCM with 12-byte random nonces and 16-byte authentication tags. Authenticate the project ID, credential ID, kind, origin and key version as additional data. The database enforces unique stored nonces per key version. Use independently generated keys per version and environment. Inject the keyring separately from the database using the deployment secret manager. Store the active version with every new credential and keep prior versions readable until rewrap is finished. Rewrap authenticates the old ciphertext, creates a new nonce, and changes the version only if the original row still matches. [Node.js crypto documentation](https://nodejs.org/docs/latest-v24.x/api/crypto.html#deciphersetauthtagbuffer-encoding)

Management responses carry only ID, display name, kind, origin and key version. Audit log events for vault mutations carry the actor, project and credential IDs. Revocation removes the stored credential so later resolution fails. Dashboard handlers cannot return plaintext from the server-side resolver. The HTTPS node calls that resolver after enforcing its destination and run authorization. See [ADR-007](ADR-007-draft-https-egress.md).

An application keyring keeps local and self-hosted deployments independent of a specific key-management provider. A provider-backed key interface can replace it when deployments require centralized key custody. Configuration and rewrap are documented in the [local development guide](../guides/LOCAL_DEVELOPMENT.md#project-credential-vault).

## What changed

The planned execution-plane Resend path adds a narrowly scoped resolver for the exact approved project credential and fixed origin. Owner-only vault management stays in force. See [ADR-015](ADR-015-published-resend-capability.md).
