# Orchera MVP tracker

Updated 2026-11-30. The implementation baseline is main at `3affa6f`.

Use this file to pick the next unblocked item and track it through verification. Update the affected item and its evidence when implementation changes. Mark an item complete once its acceptance check passes. Record task history in the [Codex evidence log](../CODEX_EVIDENCE.md).

## MVP target

**Proposed scope for the first usable release.** A project owner can visually compose a small tool, connect and re-export an external MCP tool, test both under a draft revision, and publish them through one authenticated project endpoint. ChatGPT can discover and invoke the published tools. An authorized agent can create and validate a draft, run a test, and request deployment. A human approves publication.

Use the [requirements index](REQUIREMENTS.md) to locate the master acceptance criteria and the [product goals](PRODUCT_GOALS.md) for release intent. The [master specification](specifications/GREENFIELD_MASTER_PROMPT.md) defines the complete product. The [implementation plan](IMPLEMENTATION_PLAN.md) retains its phase sequence.

## Verified work

| Area                        | Completed                                                                                                                                                                                                                  | Evidence                                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Phase 0 workspace           | Strict TypeScript pnpm workspace, pinned dependencies and lockfile, shared browser-safe contracts, Next.js and Tailwind shell, and independent Fastify control and execution entry points                                  | [System architecture](architecture/SYSTEM_ARCHITECTURE.md)                                                       |
| Phase 0 tooling             | Root development commands, lint, formatting, type checks, builds, Vitest, evidence validation, GitHub Actions, and committed settings for clean-runner reproducibility                                                     | [Local development](guides/LOCAL_DEVELOPMENT.md)                                                                 |
| Phase 0 infrastructure      | PostgreSQL and Redis Compose configuration, Prisma datasource, and live PostgreSQL and Redis checks in CI                                                                                                                  | [Passing CI run](https://github.com/mohd-Bilal-exe/OrcheraMCPs/actions/runs/46282098227)                         |
| Phase 0 application checks  | Built frontend and both loopback liveness routes returned HTTP 200                                                                                                                                                         | [Implementation status](IMPLEMENTATION_STATUS.md)                                                                |
| Public repository           | GitHub main, AGPL-3.0-only, README and contributor guidance, private vulnerability reporting, secret scanning, and secret push protection                                                                                  | [License decision](decisions/ADR-002-project-license.md) · [Evidence log](../CODEX_EVIDENCE.md)                  |
| Phase 1 local proof         | Isolated loopback Streamable HTTP endpoint with a bounded read-only echo tool. Modern and legacy SDK tests passed. MCP Inspector listed and invoked echo successfully                                                      | [MCP architecture](architecture/MCP_ARCHITECTURE.md)                                                             |
| Phase 1 OAuth research      | Reviewed ChatGPT/MCP authorization requirements and compared hosted Auth0 and self-hosted Keycloak. Live provider selection and verification remain open                                                                   | [MCP architecture](architecture/MCP_ARCHITECTURE.md)                                                             |
| Phase 2 compiler foundation | Versioned topology contracts and Kahn-based indexed dependency compilation. Tests cover fan-out/fan-in, duplicate dependency deduplication, cycles, unknown endpoints, disconnected nodes, and branches without a terminal | [Compiler](../backend/src/modules/graph-compiler/topology.ts) · [Tests](../backend/tests/graph-topology.test.ts) |
| Verification baseline       | 12 automated tests, workspace type checks and builds, clean production dependency audit at the verified revision, and successful PostgreSQL/Redis CI integration checks                                                    | [Implementation status](IMPLEMENTATION_STATUS.md) · [Evidence log](../CODEX_EVIDENCE.md)                         |

## Remaining MVP work

Dependencies use the item IDs below.

| ID     | State       | Depends on                                           | Acceptance check                                                                                                                                                                                                                                                       |
| ------ | ----------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MVP-01 | Complete    | Topology compiler foundation                         | Add versioned authoring and artifact contracts, declarative NodeSpecs and runtime handler interfaces for Tool Input, Tool Output, and deterministic arithmetic or transformation. Validate operation config and typed required handles.                                |
| MVP-02 | Complete    | MVP-01                                               | Compile literal, tool-argument and upstream bindings into indexed transfers. Validate types, merge behavior and implicit dependencies. Add a draft compile-and-run path with useful validation errors.                                                                 |
| MVP-03 | Complete    | MVP-02                                               | Execute the artifact with bounded concurrency, time and size limits, abort propagation and structured results. Prove fan-out/fan-in, cancellation, budget enforcement and deterministic output in tests.                                                               |
| MVP-04 | Complete    | Phase 0 Prisma setup                                 | Establish dashboard identity and sessions, project and membership models, capability CRUD, immutable draft revisions, and tenant-scoped repositories. Prove unauthorized access is rejected.                                                                           |
| MVP-05 | In progress | Authorized HTTPS test endpoint and OAuth test tenant | Verify ChatGPT against the synthetic proof. Validate metadata, registration or client metadata, PKCE S256, resource indicators, and token audiences. Record verified behavior and the provider decision.                                                               |
| MVP-06 | Complete    | MVP-03, MVP-04                                       | Build project and capability screens, a React Flow editor, node configuration, schema editors, reachable variable selection and a draft execution inspector. Verify the create-edit-run flow with Playwright.                                                          |
| MVP-07 | Complete    | MVP-02, MVP-04                                       | Add an encrypted credential vault and a bounded HTTPS node with destination validation, redaction and timeout controls. Verify one real read-only request. Enforce explicit retry policy for side effects and test against duplicate writes.                           |
| MVP-08 | In progress | MVP-04, MVP-07                                       | Connect one approved external MCP server, discover and test a tool, pin its schema, re-export it directly and compose it in a graph. Apply destination, credential and permission checks at discovery and invocation.                                                  |
| MVP-09 | In progress | MVP-03, MVP-04, MVP-05                               | Store immutable deployment artifacts, resolve project-specific published tools through the execution plane, validate caller tokens and scopes, and implement rollback. Test tenant isolation and reject stale or unauthorized artifact access.                         |
| MVP-10 | In progress | MVP-06, MVP-09                                       | Provide draft test and deployment approval screens, a revision-bound approval record, and audit events. Publish the exact approved revision. Verify rejected, stale and cross-project approvals.                                                                       |
| MVP-11 | Open        | MVP-04, MVP-06, MVP-09, MVP-10                       | Expose tightly scoped management MCP operations to create a draft, validate and test it, inspect a redacted trace and request approval. Verify management tools cannot publish without approval.                                                                       |
| MVP-12 | Open        | MVP-03, MVP-06, MVP-08, MVP-09, MVP-10, MVP-11       | Run the release walkthrough against a deployed endpoint. Verify ChatGPT invocation, revoked and cross-project access rejection, trace and artifact redaction, limits and cancellation, rollback, fresh setup and reproducible CI. Publish setup and demo instructions. |

### Next working item

MVP-04 passed live Auth0 sign-in, protected authoring and Studio sign-out. PostgreSQL confirmed session revocation, and signed-out project and draft requests returned HTTP 401. Integration tests verified tenant isolation, atomic owner creation and concurrent revision saves. See the [dashboard identity decision](decisions/ADR-004-dashboard-identity.md) and [verification evidence](../CODEX_EVIDENCE.md#codex-0035--verify-mvp-04-dashboard-logout).

MVP-06 passed the live authenticated create-edit-run walkthrough against PostgreSQL. The Studio editor now includes a searchable palette and node duplication and copy/paste for computation nodes. Playwright verified project and capability creation, palette behavior, node editing, reload of an autosaved revision and a successful draft run. See the [verification evidence](../CODEX_EVIDENCE.md#codex-0036--expand-mvp-06-studio-canvas-editing).

MVP-07 passed a real read-only HTTPS request from a saved draft. Tests covered destination checks, deadlines, credential response redaction and one POST attempt after a lost response. See the [draft egress decision](decisions/ADR-007-draft-https-egress.md) and [verification evidence](../CODEX_EVIDENCE.md#codex-0039--continue-mvp-07-https-verification).

MVP-08 supports owner-scoped discovery, immutable PostgreSQL tool pins, origin-bound bearer authentication, draft graph composition, and graphless re-export drafts. Owners can create a named capability from a pin, test a saved revision, and append a new revision when the pin changes. Direct re-export discovery and invocation passed locally. Live verification still requires an approved upstream and OAuth resource. See the [direct re-export decision](decisions/ADR-009-direct-reexport-drafts.md).

MVP-09 and MVP-10 have owner-session approval and activation APIs, immutable PostgreSQL artifacts, rollback, and audit events. Studio supports review, approval, activation, and rollback for direct re-exports and deterministic graphs. The execution plane serves both through resource-token protected discovery and invocation. Signed local tests cover both SDK protocol modes. PostgreSQL integration verifies exact graph revision activation and rollback through MCP. Published graph connector authorization, artifact caching, and live OAuth and upstream verification remain open. See the [deployment decision](decisions/ADR-010-direct-tool-deployment-storage.md) and [resource authorization decision](decisions/ADR-011-project-mcp-resource-authorization.md).

For MVP-05, the hosted echo proof returned the expected OAuth challenge and metadata on hello-00002-4t5. ChatGPT sign-in, discovery and invocation passed with a predefined Auth0 client, and a repeat invocation through the connected plugin returned the expected echo. Complete the remaining [live verification checks](architecture/MCP_ARCHITECTURE.md#mvp-05-live-verification), including invalid PKCE and wrong-audience token rejection, before selecting a production provider.

## Beyond this MVP

Keep these in the [implementation plan](IMPLEMENTATION_PLAN.md) as complete-product work.

- Database connectors, uploaded CSV/JSON datasets, analytical queries, and production object storage.
- BYOK AI operations across providers and modalities.
- Internal capability composition, reusable subgraphs, custom bundles, and the universal hub endpoint.
- Full connector and node catalog, declarative extensions, marketplace publication and installation.
- Broader artifact caching, production observability, capacity benchmarking and additional self-hosting targets.

The proposed MVP covers master acceptance criteria 1–7, 10, 12–15, 18–22 and 24–28. Criterion 8 is split. A real HTTP operation is in scope and database operations remain open after MVP. Criteria 9, 11, 16, 17 and 23 remain in the complete-product backlog.
