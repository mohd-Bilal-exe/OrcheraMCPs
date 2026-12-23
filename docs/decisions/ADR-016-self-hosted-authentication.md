# ADR-016 Self-hosted authentication

Status: Approved for the isolated compatibility proof. Provider cutover remains pending.

An installation should use one authorization server, its existing PostgreSQL database, and a single administrator bootstrap. Use Better Auth for passwords, sessions, consent, CIMD, PKCE, token issuance, refresh, revocation, and introspection. Use the OAuth Provider interface for many dynamically registered resources. The MCP wrapper centers on one configured primary resource. Keep the existing MCP SDK and transport.

Resolve verified issuer and subject to an Orchera UUID before domain authorization. Keep membership, capability and profile permissions, management access, credential access, and approvals under Orchera. Site-wide authentication and MCP token verification use separate entry points. Internal introspection credentials and outbound credentials serve distinct audiences.

The isolated Render operator may explicitly recover the existing administrator using the startup recovery flag and the desired bootstrap email and password. Require the original issuer and installation secrets, an initialized database and exactly one administrator credential account. Update the account in place using Better Auth password hashing in an atomic transaction. Invalidate that account's sessions and opaque OAuth tokens when credentials change. Preserve the authorization subject, Orchera UUID, project memberships, grants and credential vault. An identical retry leaves the new credentials and sessions intact. See the [operator steps](../guides/RENDER_FIRST_CALL.md#change-or-recover-an-existing-administrator-login).

The proof uses opaque access tokens because immediate token revocation is observable through introspection. A locally verified JWT would continue to validate until expiry after token revocation. An internal confidential client is provisioned automatically and linked to each enabled resource. The isolated proof calls the library handler in process with client authentication. Separate production processes would use the same documented endpoint over an authenticated private connection.

The proof uses a single PostgreSQL transaction for Orchera resource state, provider resource state, and the introspector link. Direct writes are restricted to the pinned Prisma resource models and the proof operator process. The production design must revalidate those models on upgrades. If the stores later diverge, use durable desired-state reconciliation and deny access while provisioning is pending.

Keep DCR off by default. Validate the actual client’s metadata and callback through live client tests before provider selection. See the [proof and compatibility matrix](../guides/SELF_HOSTED_AUTH.md) and the [migration plan](../architecture/AUTHENTICATION.md).

The pinned CIMD plugin reads the legacy singular authentication method. During the transition, the proof adapts the public stable ChatGPT document before handing it to that plugin. It selects public authentication only when the document’s plural methods explicitly offer it. It preserves pinned metadata transport, size and redirect validation, and leaves other CIMD and JWKS responses to the provider. The issuer advertises public and internal confidential-client methods. Remove the adapter when the pinned provider handles the same negotiation directly.

The Studio rehearsal reuses the normal authoring and execution route registration. It supplies a Better Auth browser-session resolver and opaque token verifier from the isolated proof. The capability grant lookup reads PostgreSQL using the verified Orchera UUID and project on every request. An explicit transactional importer validates and persists the legacy execution and management grants on the disposable copy. The existing deployments continue to read their configured grants until cutover.

### Packaged verification

The isolated package now ships as a Docker target with a Compose setup, optional one-origin HTTPS gateway, operator-only bootstrap, and persistent installation volumes. CI tests the exported image from browser editing through publication and authenticated MCP invocation. The same image fetched the real stable ChatGPT CIMD document and completed public PKCE using a synthetic account. Acceptance from the ChatGPT app against the operator’s HTTPS installation remains pending. Keep this proof separate from any change to the deployed provider. [Docker setup and compatibility matrix](../guides/SELF_HOSTED_AUTH.md) · [Passing CI](https://github.com/mohd-Bilal-exe/OrcheraMCPs/actions/runs/49086047104)
