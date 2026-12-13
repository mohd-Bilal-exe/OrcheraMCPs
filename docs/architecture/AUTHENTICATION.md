# Authentication architecture and migration

## Current system

In existing staging, Studio’s Fastify control plane uses Auth0 as its external OIDC provider. Its PostgreSQL session cookies protect the authoring API. The execution and management MCP routes independently validate resource-bound tokens and enforce membership and grants. Credential vault access and internal connections use their own authorization boundaries. The Docker rehearsal is a separate installation path.

The legacy MCP routes emit a sanitized `MCP authorization denied` event with a request ID and a reason. The reasons cover missing or invalid credentials, issuer, audience, scope, identity mapping, membership, and grant failures. Resource enablement is also checked in the proof. Public replies retain the existing HTTP statuses and Bearer challenges. The staging refresh `403` remains unresolved until a trace from a fresh authorized request identifies the branch.

Unsupported MCP media types return HTTP 415 and emit `MCP transport rejected` with the request ID and `unsupported_media_type`. On December 8, public DNS for `mcps.orchera.xyz` returned NXDOMAIN. A TLS-verified check against the documented staging address returned HTTP 200 for protected-resource metadata, 401 for anonymous JSON MCP, and 415 for the same anonymous request sent as binary. The deployed service was left untouched.

## Better Auth proof

The opt-in Fastify proof shares one issuer across UUID-based project and profile URLs. It uses a dedicated database and the existing SDK’s Streamable HTTP handler. Its synthetic grants reference domain UUIDs obtained from verified issuer and subject. A single transaction provisions or disables the resource, updates allowed scopes, and links the internal introspection client. Parent disablement disables its profiles. The fixture checks parent project membership on every profile invocation.

The combined rehearsal starts through `compose.auth-proof.yaml` or `pnpm auth:proof start --studio`. A fresh installation stores Studio data in `public` and Better Auth data in `orchera_auth` in `orchera_studio_rehearsal`. Each schema has its own Prisma migration history. The Docker setup generates missing database, signing, and introspection secrets in `auth-state`, applies the migrations, and creates the first administrator from the operator terminal. PostgreSQL and certificate state use separate volumes. Existing split-database native proofs can continue to use their original authentication store. [Docker setup](../guides/SELF_HOSTED_AUTH.md#setup)

The native managed launcher waits for PostgreSQL over TCP and creates missing proof databases through the maintenance database before applying migrations. It serializes database creation and supports initialized Compose volumes. The Docker package initializes the named database through PostgreSQL’s entry point and waits for its health check before operator setup. Explicit unmanaged native rehearsal URLs use the loopback setup path.

MCP clients discover the rehearsal issuer through RFC 8414 OAuth authorization-server metadata. The provider only issues the configured OAuth scopes and supports CIMD with DCR disabled. The legacy staging preflight also checks OpenID Connect discovery for Auth0. The combined preflight uses `/api/auth` as its expected issuer and checks both project resource audiences without credentials. CI fetched the public ChatGPT metadata and tested its callback and public PKCE exchange in the image. Live invocation from ChatGPT on an operator-hosted copy remains open. [Client compatibility](../guides/SELF_HOSTED_AUTH.md#client-compatibility)

The proof listener is the only exposed upstream and routes Studio pages, sign-in and OAuth, authoring, execution, and management at the configured origin. The production-built Next.js child runs on a distinct loopback port. Server-rendered Studio reads send the canonical Host to the loopback authoring API. Authenticated page responses keep `Cache-Control: no-store`, and only Next.js static assets use the upstream cache policy. Studio sign-out checks the canonical origin before parsing the request. Its separately scoped parser accepts empty requests with proxy-supplied content types, then Better Auth deletes the session and expires its cookie.

The proof limits HTTP authentication requests through Better Auth in local and OAuth modes. Fastify supplies the actual socket peer address and overwrites the private header used by the provider. Each proxy shares a peer bucket. The in-memory limits reset on restart and the fixture-only test mode omits them. Token introspection and domain authorization do not depend on these counters.

The local Studio rehearsal runs the existing authoring and execution routes with the proof issuer. A Better Auth browser session resolves through `UserIdentity` to the same owner UUID used by the ordinary authoring repository. MCP requests independently introspect an opaque access token, check its exact project audience, and read the current membership and capability grant from PostgreSQL before invoking the compiled graph. Execution grants use a project, Orchera user, and capability UUID key. Management grants use a project and Orchera user UUID key. Removing a membership deletes both grant types.

Studio project creation provisions execution and management resources after the project and owner membership commit. The project row stores whether MCP access is enabled. An owner can change that setting in Studio. The MCP routes enforce the saved setting before dispatch, even if OAuth provider synchronization fails. On the shared database, a single query checks project, domain resource, and provider resource state in one snapshot. Discovery checks the project setting and retries mismatched provider state. Synchronization locks the project row, reads the current setting, and updates both provider resources and introspection links in one provider transaction. The canonical URLs stay stable, and Studio authoring remains available while MCP access is disabled.

The first Studio capability profiles provide static selection within one project. They have UUID-based URLs at `/mcp/profiles/<profile-uuid>` and their own exact token audiences. Creation and changes synchronize the provider resource automatically, with discovery retrying interrupted writes. A profile requires an enabled parent project, current project membership, and an existing capability grant. Tool listing and invocation intersect the profile selection with those grants on every request. Cross-project selection, aliases, and permission-aware discovery remain planned profile features.

The Management MCP rehearsal uses `/mcp/management/projects/<project-uuid>` as its exact audience and requires `mcp:manage:drafts`. It checks live project membership and the stored management grant before dispatch. A token for published execution uses a separate audience and scope. Management tools can test a draft and request human review. Studio retains deployment approval and activation.

For new projects, Studio owners manage execution and draft-management grants directly. Grant writes validate current ownership, target project membership, and capability scope in one database statement. New capabilities require an explicit execution grant. The owner can copy the separate MCP endpoints from the permission panel, and the next request observes changes to grants.

The shared-database rehearsal lets a project owner issue a one-hour editor invitation for a new sign-in account. The token is stored as a hash and delivered in a URL fragment. Redemption serializes competing attempts, checks the inviter’s current ownership, and creates the account, internal UUID, identity mappings, and project membership in one transaction. A conflicting email leaves the existing account unchanged. For an existing account, Studio uses its Orchera UUID and checks that the user has a verified mapping for the installation’s issuer. Removing an editor revokes project membership and cascades the project grants. Execution and draft-management access require new grants after rejoining.

Disabling a project pauses MCP access for all clients. To permanently revoke specific credentials or grants, revoke those separately. Re-enabling a project can restore access for an unexpired bearer whose token, grant, and membership are still valid.

## Proposed cutover

The workspace now has an additive `UserIdentity` backfill. It retains each existing user UUID and provider identity. PostgreSQL records identities created by the legacy user writer, so an older binary can keep writing during rollback. Studio and MCP membership lookups resolve verified identities through this table. The sign-in and consent screens stay in place for the rollout. Grant conversion, account linking, deployment, and production cutover remain separate steps below.

1. Back up and rehearse on an isolated copy. Add verified identity mappings keyed by issuer and subject, and backfill from current users while preserving their UUIDs. Resolve each legacy execution and management grant using its configured issuer and subject, verify the project membership, and produce an exception report. Require operator resolution of exceptions before cutover.
2. Link a Better Auth identity using a freshly verified legacy OIDC session or an operator-verified, expiring, single-use account setup invitation. Verify conflicting identity ownership explicitly. Preserve project membership, connector permissions, approvals, deployments, and their audit references.
3. Rehearse the routing and configuration switch and reconnect MCP clients to the new issuer. Decide the legacy session drain window and revoke remaining legacy sessions and grants only during the approved cutover. Confirm resource registration, exact audiences, tenant isolation, existing transport, refresh, revocation, and live authenticated invocation in the required clients.
4. Keep additive migrations and identity mappings available during rollback. Restore the legacy issuer and client configuration if verification fails. Preserve data written during the test window and reconcile changes to grants before reopening authoring. Remove mandatory Auth0 configuration only after verification and the rollback window.

### Reconcile legacy grants on an isolated copy

Apply the Orchera migrations to the copy. Set `AUTH_REHEARSAL_DATABASE_URL` to the copy’s database URL and provide the existing execution and management MCP settings in a private environment file. The audit uses the same parsers as the legacy MCP routes.

```sh
node --env-file=.env.auth-rehearsal backend/scripts/check-auth-grants.ts
```

The default audit reports the number of checked and mapped grants and exits nonzero when a grant has an unresolved identity, missing membership, or a missing or archived capability. Each exception names its project, grant type, and position in the expanded list, with the capability UUID for execution grants. Issuer subjects and connection settings stay out of the report.

After resolving exceptions, rerun the command with `--apply` against the disposable loopback database named `orchera_studio_rehearsal` and set `AUTH_PROOF_MODE=test`. The importer rechecks the whole batch in one transaction. It inserts no rows if any entry fails validation. The output adds an `inserted` count, and rerunning the same batch leaves existing rows intact. Use it for the initial rehearsal import. Activating imported grants for the existing deployments requires the approved provider change.

### Rehearse linking a staging project owner

The operator can load a verified projection containing the staging test project UUID, name, and owner UUID into the disposable combined rehearsal. The import preserves an existing owner and rejects a conflicting project. The invitation is scoped to that project for one hour. Redemption checks that the intended user still owns the project, creates the Better Auth account, and writes both issuer and subject mappings in one transaction. Studio then sees the original Orchera UUID and project membership. It uses the ordinary authoring, approval, and execution routes. The standalone proof continues to support its separate account-linking exercise.

In the combined loopback check, the earlier sanitized staging projection preserved its owner and project identifiers and allowed the owner to publish the arithmetic fixture. A hosted run with the same projection and live clients remains pending.

The optional `staging-link --publish-fixture` preparation publishes a fixed arithmetic graph before the invited owner signs in. It calls the normal authoring, approval, activation, and per-capability grant code in one PostgreSQL transaction. The rehearsal bootstrap administrator is the recorded author and approver. Its fixture-only project membership exists within that transaction, and the projected owner is the only committed owner. The command is limited to the isolated combined database.
