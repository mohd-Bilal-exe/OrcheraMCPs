# Implementation plan

Use the [MVP tracker](MVP_TRACKER.md) for the current baseline, next unblocked work, and proposed first-release scope. Use the [requirements index](REQUIREMENTS.md) to identify acceptance criteria and the [technology stack](TECH_STACK.md) for dependency choices.

0. Establish workspace, application entry points, infrastructure, tests and evidence.
1. Prove the official MCP SDK with an isolated, synthetic echo or calculator tool. Verify Inspector and review current ChatGPT transport and authentication guidance. Live verification requires authorization and a suitable test endpoint. Evaluate OAuth metadata, protected-resource discovery, client registration, PKCE, resource indicators and token audiences before choosing a provider.
2. Establish NodeSpecs, graph and artifact contracts, the compiler and bounded runtime.
3. Add authenticated projects, revisions, deployment artifacts, cache layers and secure project MCP exposure.
4. Add visual authoring and test execution against draft revisions.
5. Add approved connectivity and data operations with runtime security controls.
6. Add MCP discovery, composition, bundles and re-export.
7. Ship management MCP, inbound OAuth and approval-gated deployment flows.
8. Add BYOK AI operations.
9. Add marketplace and declarative extensions.
10. Verify security, performance, self-hosting and release requirements.

Each phase depends on the preceding contracts and security boundaries. Authorization controls must precede private production exposure.

## MVP-04 authenticated authoring

Use the existing Next.js, Fastify, PostgreSQL and Prisma stack. The control plane owns dashboard sessions. [ADR-004](decisions/ADR-004-dashboard-identity.md) records Auth0 dashboard identity, cookie and CSRF behavior, logout and revocation. Verify browser sign-in with a dedicated test application before exposing the authoring routes publicly. MVP-05 independently verifies the MCP resource-server OAuth flow.

1. **Projects and membership.** Add the first domain migration for users, projects and project memberships. Create a project and its owner membership in one transaction. Scope repository queries to the authenticated actor and project. Start with owner and editor permissions for authoring, with membership administration reserved for owners.
2. **Capabilities and revisions.** Add project-scoped capability CRUD and append-only revision snapshots. Enforce tool-name uniqueness within a project. Store each snapshot's graph and compiler schema version. Save against the expected current revision and advance the head in the same transaction so concurrent edits yield a conflict. Preserve revision history when a capability is removed from the active list.
3. **Authenticated routes.** Derive the actor from a verified, revocable session. Require authorization for each project, capability and revision read or write. Return 401 for absent or expired sessions, 404 for resources outside the actor's projects, 403 for a member who lacks the action permission, and 409 for stale revision writes. Reject unsafe browser mutations when origin or CSRF checks fail.
4. **Dashboard handoff.** Use the [design language](../design.md) for the signed-in project list, project creation and capability list in MVP-06. Use semantic dark surfaces, visible borders, monospace metadata and one solid lime action per region. Show real loading, empty, and error states. Use compiler validation for draft feedback and add graph editing in the MVP-06 flow.

The PostgreSQL integration tests cover atomic project creation, duplicate tool names, concurrent revision saves, revision history, session revocation, origin checks and tenant isolation. The control-plane entry point registers authenticated authoring when dashboard identity is configured. Live browser verification with an Auth0 dashboard client remains open.
