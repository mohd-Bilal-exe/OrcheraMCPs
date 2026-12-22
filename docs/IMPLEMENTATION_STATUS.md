# Implementation status

The current workspace includes authenticated Studio, graph compilation and draft execution, immutable deployment activation and rollback, and local protected MCP execution for deterministic graphs and direct re-exports.

Management MCP includes node catalog and revision discovery, graph readback, wiring instructions, unused-input and publication diagnostics, and deterministic output assertions. Approved public HTTPS GET templates expose typed URL parameters in Studio; the execution plane checks destinations for discovery and invocation of published graphs. [Render weather walkthrough](guides/RENDER_FIRST_CALL.md#create-a-weather-capability) · [ADR-017](decisions/ADR-017-parameterized-public-https.md)

## Verified Docker self-hosting

The [free Render walkthrough](guides/RENDER_FIRST_CALL.md) uses the separate Render image to migrate a dedicated database and bootstrap Better Auth without an interactive shell. Its live Render and ChatGPT checks are pending.

On 2026-12-13, all three CI jobs passed at `c7207f0` on `codex/self-hosted-auth-proof`. CI exported and reloaded the Linux `amd64` image before testing it, then uploaded the image and matching source. The published branch is the source of this verified Docker package. [CI run](https://github.com/mohd-Bilal-exe/OrcheraMCPs/actions/runs/49086047104) · [Docker setup](guides/SELF_HOSTED_AUTH.md#setup)

| Check                  | Observed result                                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Setup and durability   | CI bootstrapped the administrator, reran setup without prompting, and retained the project, active deployment, execution grant, and TLS trust after container recreation.                                                                                                                   |
| Browser to MCP         | Chrome edited a graph node, ran the saved draft, approved and activated its revision, and granted execution. The OAuth-authenticated SDK invoked that same deployment through the bundled HTTPS gateway with result `{"sum":10}`. Refresh succeeded and a revoked bearer received HTTP 401. |
| OpenAI client metadata | The image fetched the published ChatGPT CIMD document, checked the exact callback locally, and completed public PKCE, invocation, refresh, and revocation with a synthetic account. Live ChatGPT invocation on an operator-hosted copy remains open.                                        |
| Existing staging       | The external-OIDC staging image passed its separate CI packaging check. The installed staging provider remains Auth0. Public staging and provider-switch gates are tracked separately.                                                                                                      |

## Earlier workspace and feature verification

| Area           | Observed result                                                                                                                                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace      | Node.js 24.18.0 and pnpm 12.18.0 on Windows. Frozen install passed.                                                                                                                                                           |
| Applications   | Type checks and production builds passed. Built frontend and both Fastify liveness routes returned HTTP 200 on loopback.                                                                                                      |
| Tests          | 61 unit tests and 11 PostgreSQL and Redis integration tests passed on 2026-12-02.                                                                                                                                             |
| Database       | Prisma schema validation passed. The authoring integration test passed against a disposable PostgreSQL 17.9 instance.                                                                                                         |
| Infrastructure | GitHub Actions passed the live PostgreSQL and Redis tests. Docker is unavailable on the local Windows host.                                                                                                                   |
| Dependencies   | The production advisory audit reported no known vulnerabilities after patching Fastify and Zod. ESLint 9 emitted a deprecation notice.                                                                                        |
| CI             | [GitHub Actions passed](https://github.com/mohd-Bilal-exe/OrcheraMCPs/actions/runs/46282098227) for b20209f, including the frozen install, formatting, lint, type checks, tests, build, and Compose-backed integration tests. |

The [MCP proof](architecture/MCP_ARCHITECTURE.md) exposes a read-only echo tool. SDK tests passed for modern and legacy Streamable HTTP. MCP Inspector listed the tool and invoked it successfully. The hosted echo proof passed ChatGPT sign-in, tool discovery and invocation with an Auth0 development tenant and predefined OAuth client. Live negative OAuth checks remain open.

The graph compiler validates a versioned dependency topology and emits indexed counts and dependents using Kahn's algorithm. MVP-01 adds versioned graph and artifact contracts, Tool Input, Tool Output and numeric addition NodeSpecs, operation and typed handle validation, and a runtime handler interface. MVP-02 compiles connected handles, literals, tool arguments and upstream references into indexed transfers. MVP-03 schedules ready nodes concurrently and returns structured errors and node states. The runtime caps each invocation at 256 nodes, eight concurrent handlers, five seconds overall, two seconds per handler, 64 KiB each for arguments and the final result, and 256 KiB per node result. Trusted callers can lower these limits. Cancellation signals in-flight handlers and skips dependents. Handlers must cooperate to stop their work. Studio uses this runtime for saved-draft tests. See the [implementation plan](IMPLEMENTATION_PLAN.md). Orchera is licensed under AGPL-3.0-only.

MVP-04 has an internal PostgreSQL repository for projects, owner and editor access, capability metadata and append-only draft revisions. Prisma owns the schema and migrations. The repository uses the existing parameterized PostgreSQL client for atomic writes and membership checks. The PostgreSQL integration test confirmed tenant isolation, atomic owner creation and one successful save per revision head under concurrent writes. The dedicated Auth0 application passed live browser sign-in and protected authoring. Studio sign-out returned the browser to the sign-in screen, revoked the PostgreSQL session and left protected project, draft read and draft run requests returning HTTP 401. Synthetic-provider integration tests verified signed identity, single-use callbacks and session revocation.

MVP-06 starts at `/studio`. An authenticated user can browse and create projects and capabilities and open a capability draft. The React Flow editor supports a searchable palette for the built-in input, addition and output nodes, schema fields, typed connections and literal bindings, positions, undo and redo, and revision-checked autosave. Computation nodes can be duplicated and copied within the draft editor. A failed or conflicting save preserves browser edits and pauses automatic writes. The user can retry a failed save or load the latest revision and download their previous edits. The inspector runs an exact saved revision through the control plane and displays its output or error and per-node states. A live Auth0 browser session verified create, edit and run against PostgreSQL. Playwright verified the palette and copy operations through the authoring routes with a synthetic session, then reloaded and ran the saved graph.

MVP-07 has a PostgreSQL vault for origin-bound HTTPS bearer credentials and a bounded HTTPS request node for Studio. The control plane enforces project owner access, exact operator-approved targets and explicit POST confirmation. A saved draft returned HTTP 200 from IANA's reserved-domains page using a real TLS connection. Playwright verified palette search, configuration, a typed status binding, autosave, reload and a live read-only run through the Studio inspector. Automated tests verified DNS checks, response limits, cancellation, credential response redaction, and a single POST attempt when the upstream connection closed after the write. See [ADR-006](decisions/ADR-006-project-credential-vault.md) and [ADR-007](decisions/ADR-007-draft-https-egress.md).

MVP-08 provides owner-only discovery, immutable PostgreSQL tool pins, optional origin-bound bearer credentials, and saved tests of composed graphs or graphless re-export drafts. Studio offers discovery, schema inspection, confirmed tests, pinning, and direct re-export from the project page. Both draft types use stored project pin IDs and the saved-draft confirmation flow. Owners can append a replacement pin revision through the authoring API. The Studio flow passed in headless Chrome with a synthetic upstream. Local protected direct re-export passed. Live upstream verification remains open. See [ADR-008](decisions/ADR-008-external-mcp-discovery.md) and [ADR-009](decisions/ADR-009-direct-reexport-drafts.md).

MVP-09 and MVP-10 store revision-bound approvals and immutable tool artifacts in PostgreSQL. Studio uses the owner-session API to approve an exact draft, activate it, or roll back to a prior published version. The owner-scoped deployment overview includes the current draft and active revision, resumable unconsumed approval, and paginated history. Active heads and audit records update atomically. Local signed tokens verified resource binding, scope, current membership, per-capability grants, and discovery and invocation in both SDK protocol eras. PostgreSQL integrations exercised direct invocation with a synthetic upstream and graph discovery, invocation, revision replacement, rollback, and archival. The Resend graph connector has verified local publication and a dedicated grant. Generic HTTPS and external MCP nodes in graphs are available for saved draft tests. Live OAuth and upstream verification remain open. See [ADR-010](decisions/ADR-010-direct-tool-deployment-storage.md) and [ADR-011](decisions/ADR-011-project-mcp-resource-authorization.md).

The execution plane caches immutable artifacts in bounded worker memory and optional Redis. PostgreSQL still resolves active versions per request. Integration tests confirmed memory and Redis hits avoid the payload query, corrupted and unavailable Redis fall back to PostgreSQL, and a warm cache respects current grant and archive checks. See [ADR-012](decisions/ADR-012-immutable-artifact-cache.md).

Published graph and direct MCP calls go through the same invocation policy. The local tests verified cancellation during active deployment lookup and redacted direct tool logs. The existing PostgreSQL and Redis suite verified mixed graph and direct invocation alongside exact-revision activation, rollback, and warm-cache grant and credential revocation. See [ADR-011](decisions/ADR-011-project-mcp-resource-authorization.md).

Playwright verified the deterministic graph deployment flow in headless Chrome against the real Studio and control plane with synthetic sessions and a disposable PostgreSQL schema. An owner saved and tested revision 1, recovered its approval after reload, and activated it. Studio detected a concurrent revision and displayed the compiler rejection while revision 1 stayed active. The owner activated revision 3, cancelled a rollback, then confirmed it. PostgreSQL confirmed revision 1 was restored and recorded two publications and one rollback. The editor saw owner-only deployment controls messaging, and the owner page fit a 360-pixel viewport. See the [browser verification evidence](../CODEX_EVIDENCE.md#codex-0047--verify-graph-publication-in-studio).

MVP-11 has an opt-in, separately scoped management MCP endpoint on the control plane. Signed local tests verified draft creation, conflict-safe saving, validation, redacted deterministic test traces, and a revision-bound review request visible through the owner deployment overview. A management bearer token could neither approve through the dashboard nor publish through MCP. See the [management setup](guides/LOCAL_DEVELOPMENT.md#management-mcp) and [MVP release walkthrough](guides/MVP_RELEASE_WALKTHROUGH.md).

## What changed

The isolated Better Auth rehearsal rendered Studio with a linked owner’s session, published a compiled arithmetic graph through the existing authoring API, and invoked it through the existing MCP execution route. The live staging provider continues to be Auth0. Release gates are tracked in the [authentication architecture](architecture/AUTHENTICATION.md).

Compact Studio nodes passed Chrome verification. The approved Resend connector now joins deterministic graphs and direct re-exports in local publication. A synthetic provider verified draft confirmation, exact-revision MCP dispatch, rollback, warm-cache grant and credential revocation, and idempotent replay behavior. Live Resend verification remains open. See the [tracker](MVP_TRACKER.md).

### CAP-03 measurements

On 2026-12-01, Node 24.18.0 on Windows projected 239 edges and 239 literal bindings from a 240-node fixture with a 0.00319 ms median and 0.00535 ms p95 before CAP-01. Reproduce the model workload with `node scripts/benchmark-studio-projection.mjs`. It takes 21 samples of 1,000 projections after five warmup samples.

Loopback PostgreSQL and Redis measured the same active direct-tool artifact through three read paths. Each path ran 100 sequential samples after ten warmup reads. The timings include the live PostgreSQL active-version check.

| Artifact payload source  | Median (ms) | p95 (ms) |
| ------------------------ | ----------: | -------: |
| PostgreSQL with no cache |       0.684 |    1.092 |
| Redis with a new worker  |       1.067 |    1.722 |
| Warm worker memory       |       0.618 |    1.136 |

Set `ORCHERA_BENCHMARK_ARTIFACT_READS=1` alongside the local PostgreSQL and Redis settings, then run `pnpm test:integration -t "loads granted artifacts" --disableConsoleIntercept`. The timings cover a small artifact and include local query round trips. Database CPU was outside this workload.

A signed, in-process direct MCP call resolved authorization and the active artifact, then dispatched to a synthetic upstream adapter. That workload measured 2.950 ms median and 4.331 ms p95 after ten warmup calls and 100 samples. Set `ORCHERA_BENCHMARK_MCP_FORWARDING=1` and run `pnpm test:integration -t "publishes only the approved direct" --disableConsoleIntercept`. The adapter avoids internet and provider latency.

Headless Chrome measured DOM commit times for the node picker and palette against the same 240-node Studio fixture. The previous build used the editor and contracts from `1871648`. Each run took 21 measured samples after five warmups.

| Studio interaction           | Previous median / p95 (ms) | Current median / p95 (ms) |
| ---------------------------- | -------------------------: | ------------------------: |
| Node picker updates settings |                33.1 / 43.7 |               19.5 / 28.7 |
| Add node opens palette       |                  0.6 / 1.1 |                 0.4 / 0.7 |

Build with the default Studio control port, free ports 3001 and 3192 for the harness, and set `ORCHERA_BENCHMARK_CHROME` to the Chrome executable. Run `node scripts/benchmark-studio-browser.mjs`. The measurements cover when the DOM changes. Layout, paint, and deployed browser latency require separate measurements.
