# Implementation plan

Use the [MVP tracker](MVP_TRACKER.md) for the current baseline, next unblocked work, and proposed first-release scope. Use the [requirements index](REQUIREMENTS.md) to identify acceptance criteria and the [technology stack](TECH_STACK.md) for dependency choices.

0. Establish workspace, application entry points, infrastructure, tests and evidence.
1. Prove the official MCP SDK with an isolated, synthetic echo or calculator tool. Verify Inspector and review current ChatGPT transport and authentication guidance. Live verification requires authorization and a suitable test endpoint. Evaluate OAuth metadata, protected-resource discovery, client registration, PKCE, resource indicators and token audiences before choosing a provider.
2. Establish NodeSpecs, graph and artifact contracts, the compiler and bounded runtime.
3. Add authenticated projects, revisions, deployment artifacts, cache layers and secure project MCP exposure.
4. Add visual authoring and test execution against draft revisions.
5. Add approved connectivity and data operations with runtime security controls.
6. Add MCP tool discovery, composition and re-export. Evolve the planned bundle into a capability profile.
7. Ship management MCP, inbound OAuth and approval-gated deployment flows.
8. Add BYOK AI operations.
9. Add marketplace and declarative extensions.
10. Verify security, performance, self-hosting and release requirements.

Each phase depends on the preceding contracts and security boundaries. Authorization controls must precede private production exposure.

## Docker self-hosting and live acceptance

The isolated Docker package implements one issuer, one PostgreSQL service, terminal administrator bootstrap, and automatic project and profile resource provisioning. CI verifies the operator’s install path, publication, authenticated MCP call, refresh, revocation, and persisted state. The remaining release check is the live app invocation on an operator-controlled HTTPS origin. Keep external OIDC deployment and any provider migration separate from this packaging work. [Release walkthrough](guides/MVP_RELEASE_WALKTHROUGH.md#docker-self-hosting-check) · [ADR-016](decisions/ADR-016-self-hosted-authentication.md)

## Capability-first delivery sequence

1. Baseline Studio interactions and cold, worker-memory, and Redis artifact reads. Use a controlled upstream to isolate forwarding overhead.
2. Deliver compact Studio nodes and the Resend node through a confirmed draft run and a published MCP call. Require exact-revision approval, scoped credential resolution, and runtime send authorization. See [ADR-014](decisions/ADR-014-progressive-node-configuration.md) and [ADR-015](decisions/ADR-015-published-resend-capability.md).
3. Optimize measured costs. Profile active-version digest computation and catalog pagination before changing storage or retrieval. Finish the open live OAuth and upstream checks.
4. Published graphs and direct MCP mappings now share deployment and connector eligibility checks, a call deadline, and redacted telemetry. Deliver capability profiles before permission-aware static, discovery, and hybrid exposure. Follow with adapters, provenance, and Marketplace dependency reuse.

## MVP-04 authenticated authoring

Use the existing Next.js, Fastify, PostgreSQL and Prisma stack. The control plane owns dashboard sessions. [ADR-004](decisions/ADR-004-dashboard-identity.md) records Auth0 dashboard identity, cookie and CSRF behavior, logout and revocation. Verify browser sign-in with a dedicated test application before exposing the authoring routes publicly. MVP-05 independently verifies the MCP resource-server OAuth flow.

1. **Projects and membership.** Add the first domain migration for users, projects and project memberships. Create a project and its owner membership in one transaction. Scope repository queries to the authenticated actor and project. Start with owner and editor permissions for authoring, with membership administration reserved for owners.
2. **Capabilities and revisions.** Add project-scoped capability CRUD and append-only revision snapshots. Enforce tool-name uniqueness within a project. Store each snapshot's graph and compiler schema version. Save against the expected current revision and advance the head in the same transaction so concurrent edits yield a conflict. Preserve revision history when a capability is removed from the active list.
3. **Authenticated routes.** Derive the actor from a verified, revocable session. Require authorization for each project, capability and revision read or write. Return 401 for absent or expired sessions, 404 for resources outside the actor's projects, 403 for a member who lacks the action permission, and 409 for stale revision writes. Reject unsafe browser mutations when origin or CSRF checks fail.
4. **Dashboard handoff.** Use the [design language](../design.md) for the signed-in project list, project creation and capability list in MVP-06. Use semantic dark surfaces, visible borders, monospace metadata and one solid lime action per region. Show real loading, empty, and error states. Use compiler validation for draft feedback and add graph editing in the MVP-06 flow.

The PostgreSQL integration tests cover atomic project creation, duplicate tool names, concurrent revision saves, revision history, session revocation, origin checks and tenant isolation. The control-plane entry point registers authenticated authoring when dashboard identity is configured. Live browser verification with the dedicated Auth0 dashboard client passed for sign-in, protected authoring and sign-out.

## MVP-07 bounded HTTPS

The credential vault provides origin-bound bearer credentials. Studio can add GET and POST request nodes and test them in an owner-run saved revision. The control plane checks operator-approved method and URL pairs before executing, validates and pins IPv4 destinations, and applies the graph runtime's cancellation and time limits. Credentialed responses expose status only. Studio asks for confirmation on POST runs, and the graph runtime makes one attempt per request node. See [ADR-006](decisions/ADR-006-project-credential-vault.md) and [ADR-007](decisions/ADR-007-draft-https-egress.md).

## MVP-08 external MCP

The control plane discovers and tests approved tools with the official MCP client and supports optional project vault credentials. Owners can pin verified metadata and reference the pin from a draft graph or a graphless capability revision. Use the publication boundary to expose approved direct re-exports and verify an approved live upstream. See [ADR-008](decisions/ADR-008-external-mcp-discovery.md) and [ADR-009](decisions/ADR-009-direct-reexport-drafts.md).

## MVP-09 and MVP-10 deployment path

Publication stores a revision-bound approval, then uses it once to activate an immutable PostgreSQL artifact. Project owners can review, approve, activate, and roll back direct tools and deterministic graphs in Studio. The configured execution plane authorizes project resource tokens and uses active artifacts for discovery and invocation. PostgreSQL resolves each active version before the execution plane checks its immutable payload caches. Remaining work includes published graph connector authorization and verification with live OAuth and an approved external tool. See [ADR-010](decisions/ADR-010-direct-tool-deployment-storage.md), [ADR-011](decisions/ADR-011-project-mcp-resource-authorization.md), and [ADR-012](decisions/ADR-012-immutable-artifact-cache.md).

## What changed

The first capability-first milestone pairs compact Studio authoring with a published Resend capability. The existing MVP sequence and acceptance evidence remain visible in the [tracker](MVP_TRACKER.md).
