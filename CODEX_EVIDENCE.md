# Orchera — Codex Development Evidence Pack

## SECTION A — CORE PROJECT KNOWLEDGE

### A1. Product identity

Orchera is an MCP-native platform for developers, teams, and agents who need to aggregate, compose, and host capabilities. Its pillars are Studio, Cloud, Hub, Agent, and Marketplace. Scheduled workflows, general-purpose asynchronous orchestration, and arbitrary untrusted code are outside scope.

### A2. Human-led product decisions

The owner specified strict TypeScript, Next.js, Fastify, PostgreSQL, Redis, browser-safe shared contracts, domain modules, MCP-first integration, per-instance node configuration, compiled execution artifacts, agent management, and mandatory evidence logging. The master specification records the complete decisions.

### A3. Current architecture

The workspace includes backend, frontend, packages/contracts, docs, scripts, and CI. The backend has separate control and execution processes. Both currently implement liveness. The architecture diagram and planned compiler, cache, deployment, and MCP boundaries are in [System architecture](docs/architecture/SYSTEM_ARCHITECTURE.md).

### A4. Technology stack

Node.js 24 and pnpm 12.18.0 run the workspace. Next.js 16.4.6 and Tailwind CSS 4.2.1 power the shell. Fastify 5.12.6 and Zod 4.6.6 implement the HTTP foundation. Prisma 7.5.0 configures PostgreSQL and Vitest 4.1.0 runs tests. PostgreSQL and Redis are provisioned through Compose. See [ADR-001](docs/decisions/ADR-001-repository-architecture.md).

### A5. Architecture decision register

| Decision ID | Decision                                       | Source                                 | Status   | Rationale                                                   | ADR                                                          |
| ----------- | ---------------------------------------------- | -------------------------------------- | -------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| ADR-001     | TypeScript workspace and two Fastify processes | User requirement                       | Accepted | Independent plane entry points and shared types             | [ADR-001](docs/decisions/ADR-001-repository-architecture.md) |
| ADR-001     | Node 24 and native backend development         | Agent-selected implementation decision | Accepted | Matches local LTS and keeps the development toolchain small | [ADR-001](docs/decisions/ADR-001-repository-architecture.md) |
| Pending     | MCP OAuth provider                             | Deferred decision                      | Planned  | Verify protocol requirements and compatibility first        | Phase 1                                                      |

### A6. Node and execution model

The roadmap calls for global authoring NodeSpecs, per-graph NodeInstances, and immutable CompiledNodes. Binding resolution, typed handles, DAG scheduling, budgets, and protocol adapters follow the MCP proof.

### A7. Security model

Phase 0 applications bind to loopback. PostgreSQL requires a local password and Compose publishes database ports on loopback. There is no identity, tenant data, credential access, management API, or deployment surface yet. Authenticated private invocation and deployment approvals are future security boundaries.

### A8. Current implementation status

See [Implementation status](docs/IMPLEMENTATION_STATUS.md) for verified results and remaining limitations.

### A9. How Codex is used

Codex prepared the Phase 0 files and verification commands from the owner's prompt, corrected a type mismatch, and recorded dependency audit findings. Future work follows the implementation plan and appends a task record.

### A10. Verification and reproducibility

The lockfile supports frozen installation. [Local development](docs/guides/LOCAL_DEVELOPMENT.md) documents setup and variables. The [README](README.md) lists test and build commands. Benchmarks follow the graph runtime.

## SECTION B — CHRONOLOGICAL CODEX CONVERSATION AND IMPLEMENTATION LOG

## CODEX-0001 — Greenfield Phase 0

Date: 2026-11-29
Status: Partial
Agent/tool: Codex
Git branch: main
Starting commit: None (unborn branch)
Resulting commit: None

### User prompt

[Exact attached implementation prompt](docs/specifications/GREENFIELD_MASTER_PROMPT.md)

Prompt fidelity: Exact

### User intent

Initialize and verify Phase 0 of Orchera, then report a bounded Phase 1 scope.

### Initial repository state

Git reported no repository. The explicitly named root instructions, evidence pack and package manifest were absent.

### Context consulted

Supplied backend instructions and the greenfield master prompt.

### Implementation approach

Establish the smallest runnable frontend and backend foundation, pin and install dependencies, then verify the independent entry points, contract, and infrastructure configuration.

### Decisions

| Decision                                                                               | Origin | Rationale                                                                     |
| -------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------- |
| Separate control and execution processes, shared contracts, local PostgreSQL and Redis | User   | Foundation for authored capabilities and shared execution                     |
| Node 24 LTS and loopback listeners                                                     | Agent  | Matches installed LTS, with explicit local exposure                           |
| Use a datasource-only Prisma schema                                                    | Agent  | Add domain tables and migrations with the features that own them              |
| Defer license selection                                                                | Agent  | The prompt requires an open-source release and leaves the license unspecified |

### Changes made

Initialized Git on main. Added a four-package pnpm workspace, Next.js shell, Fastify liveness entry points, shared contract, local Compose services, Prisma config, tests, CI, evidence validator, architecture notes and implementation plan. The lockfile is present in the working tree.

### Verification

| Command or check                                    | Result  | Evidence                                                                  |
| --------------------------------------------------- | ------- | ------------------------------------------------------------------------- |
| pnpm install --frozen-lockfile                      | Passed  | All four workspace packages resolved from the patched lockfile            |
| npm run lint and pnpm typecheck                     | Passed  | ESLint and all workspace package checks exited zero                       |
| pnpm test                                           | Passed  | Two Fastify Inject tests                                                  |
| pnpm build                                          | Passed  | Contracts, backend and static frontend built                              |
| Built HTTP smoke checks                             | Passed  | Frontend and both plane liveness routes returned 200 and expected content |
| pnpm --filter @orchera/backend exec prisma validate | Passed  | Prisma accepted the datasource schema                                     |
| pnpm audit --prod                                   | Passed  | No known vulnerabilities reported after patching                          |
| pnpm infra:up                                       | Blocked | Docker executable unavailable                                             |
| pnpm test:integration                               | Not run | PostgreSQL and Redis could not be started                                 |
| Master prompt SHA-256                               | Passed  | Original and archived attachment had matching hashes                      |

### Issues encountered

The sandbox could not resolve the npm registry or run the installed pnpm shim. Approved execution outside the sandbox resolved both. Docker remained unavailable. The initial install rejected unlisted Prisma lifecycle scripts. An intermediate direct type check failed while dependency links were changing. The final workspace check passed after dependency installation finished.

### Corrections and iterations

Added a targeted lifecycle script allowlist, fixed the ioredis named import under NodeNext, and upgraded Fastify and Zod using the production audit findings. Re-ran frozen install, lint, type checks, tests, and builds against the updated lockfile.

### Outcome

Phase 0 source and verification tooling are in place. Local application checks passed. Live database integration and remote CI remain unverified. There is no release license or Git commit yet.

### Next steps

Run Compose-backed integration tests on a Docker-enabled host. Select a release license. Implement the isolated MCP compatibility proof in Phase 1.

### Evidence references

See the archived master prompt, pnpm lockfile, backend tests, CI configuration, and implementation status.

## CODEX-0002 — Create GitHub repository and push Phase 0

Date: 2026-11-29
Status: Complete
Agent/tool: Codex
Git branch: main
Starting commit: None (unborn branch)
Resulting commit: 33f9de2457321aff7b381d20ab978bf1ba393625

### User prompt

> after this create a github repo named "OrcheraMCPs" and push the code

Prompt fidelity: Exact

### User intent

Create the named GitHub repository and publish the Phase 0 tree to its main branch.

### Initial repository state

The local main branch had no commits and no configured remote. The Phase 0 files were untracked.

### Context consulted

Repository instructions, prior Phase 0 evidence and Git working-tree metadata.

### Implementation approach

Create the private GitHub repository through its authenticated API, commit the Phase 0 workspace and push main.

### Decisions

| Decision           | Origin | Rationale                                                   |
| ------------------ | ------ | ----------------------------------------------------------- |
| Private repository | Agent  | Visibility was unspecified and a release license is pending |

### Changes made

Created [mohd-Bilal-exe/OrcheraMCPs](https://github.com/mohd-Bilal-exe/OrcheraMCPs) as a private repository.

### Verification

| Command or check           | Result | Evidence                                                  |
| -------------------------- | ------ | --------------------------------------------------------- |
| GitHub repository creation | Passed | GitHub returned the requested name and private visibility |

| git diff --cached --check | Passed | Staged Phase 0 diff passed the whitespace check |
| git push --set-upstream origin main | Passed | GitHub accepted the new main branch |

### Issues encountered

GitHub CLI was unavailable. The existing Git credential supported authenticated repository creation.

### Corrections and iterations

Used GitHub API for repository creation and Git for publication.

### Outcome

The initial Phase 0 commit was pushed to GitHub main, which local main tracks as origin/main.

### Next steps

No publication steps remain for the initial Phase 0 commit.

### Evidence references

Repository metadata returned by GitHub and local Git status.

## CODEX-0003 — Public release and MCP compatibility proof

Date: 2026-11-29
Status: Partial
Agent/tool: Codex
Git branch: main
Starting commit: a61e443651a9447a91af37d3c964ed3006b28830
Resulting commit: ea55bba (public release preparation). The Phase 1 and 2 code is in the commit containing this updated entry.

### User prompt

> make the repo public, with code steaking preventions like apt licensing, cover readme etc
>
> then proccceed with next phases

Prompt fidelity: Exact

### User intent

Publish the GitHub repository with appropriate open-source protections and continue the phased implementation.

### Initial repository state

Private GitHub repository with a clean Phase 0 checkout on main.

### Context consulted

Repository instructions, prior evidence, Phase 0 status and upstream licensing, GitHub and MCP documentation.

### Implementation approach

Publish the licensed Phase 0 tree first, then verify a standalone official SDK MCP proof and build the first graph topology compiler component.

### Decisions

| Decision                                            | Origin | Rationale                                                                                    |
| --------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------- |
| Public GitHub repository                            | User   | Publish the project and its license                                                          |
| AGPL-3.0-only                                       | Agent  | Corresponding-source obligations for modified software offered as a network service          |
| Official MCP SDK v2 and standalone loopback process | Agent  | Exercise current and legacy MCP clients while isolating synthetic tool traffic               |
| Compile topology before implementing execution      | Agent  | Establish stable indices, dependency counts and terminal validation for the future scheduler |

### Changes made

Published the repository with GNU AGPL, a README front section, contributing and security guidance. Enabled secret scanning, push protection, and private vulnerability reporting. Added a bounded Streamable HTTP echo proof, compatibility tests, an OAuth provider evaluation, versioned graph topology contracts, a Kahn-based compiler, and compiler tests. Corrected the CI package manager bootstrap order.

### Verification

| Command or check                     | Result  | Evidence                                                                            |
| ------------------------------------ | ------- | ----------------------------------------------------------------------------------- |
| GitHub anonymous repository metadata | Passed  | Visibility public, main default, AGPL recognized                                    |
| GitHub security settings             | Passed  | Secret scanning and push protection enabled, private reporting enabled              |
| Tracked-history review               | Passed  | No matches for checked credential token patterns or tracked local environment files |
| MCP Inspector 2.17.0                 | Passed  | Listed echo and called it with hello using Node 24.22.1                             |
| pnpm test                            | Passed  | 12 tests including modern and legacy MCP and graph validation                       |
| pnpm typecheck and pnpm build        | Passed  | All workspace packages                                                              |
| pnpm audit --prod                    | Passed  | No known vulnerabilities after patching transitive dependencies                     |
| ChatGPT and live OAuth               | Not run | No authorized HTTPS endpoint or provider test tenant available                      |

### Issues encountered

The first GitHub Actions runs failed during Node setup because pnpm was unavailable to automatic cache setup. The SDK dependency resolution initially selected Hono and Node adapter versions with advisories. The installed Node 24.18.0 was below Inspector's supported 24.x version.

### Corrections and iterations

Disabled automatic package-manager caching during Node setup and explicitly installed the declared pnpm version. Pinned patched Hono versions within the SDK adapter's published range. Used Node 24.22.1 for the two Inspector calls. Corrected the Node request type adaptation and used the SDK client negotiation options to exercise both protocol eras.

### Outcome

The repository is public and the local MCP compatibility proof passes. The topology compiler is available as a library. ChatGPT and OAuth verification, NodeSpecs, bindings, graph runtime and later phases remain open.

### Next steps

Validate a test identity provider and ChatGPT connectivity with an authorized HTTPS proof endpoint. Continue Phase 2 with NodeSpecs, validated handle transfers, variable bindings and the bounded execution scheduler.

### Evidence references

LICENSE, ADR-002, ADR-003, MCP architecture, backend proof tests and graph topology tests.

## CODEX-0004 — Correct clean-runner formatting

Date: 2026-11-29
Status: Complete
Agent/tool: Codex
Git branch: main
Starting commit: 924ff54135bfb7dda15301481590799622dc33ed
Resulting commit: The commit containing this entry.

### User prompt

See CODEX-0003 for the exact originating request.

Prompt fidelity: Summarized

### User intent

Verify the public release and correct reproducibility failures encountered during publication.

### Initial repository state

The first CI run after fixing pnpm setup reached formatting and failed before application checks.

### Context consulted

GitHub Actions job log, local resolved Prettier options and repository format check.

### Implementation approach

Record the already-used formatter settings in the repository so fresh checkouts use the same rules.

### Decisions

| Decision                | Origin | Rationale                                                           |
| ----------------------- | ------ | ------------------------------------------------------------------- |
| Track Prettier settings | Agent  | Avoid reliance on configuration inherited from outside the checkout |

### Changes made

Added the workspace Prettier configuration. Existing source formatting is preserved.

### Verification

| Command or check                 | Result | Evidence                                               |
| -------------------------------- | ------ | ------------------------------------------------------ |
| GitHub Actions before correction | Failed | 22 files failed formatting under clean-runner defaults |
| Explicit configuration check     | Passed | Tracked files conform to the committed settings        |

### Issues encountered

Local formatting resolved configuration from outside the repository.

### Corrections and iterations

Pinned the locally resolved options without reformatting application code.

### Outcome

Formatting rules are part of the repository. The next GitHub run verifies the correction on a fresh runner.

### Next steps

Inspect the post-fix GitHub Actions run.

### Evidence references

[Failing GitHub Actions run](https://github.com/mohd-Bilal-exe/OrcheraMCPs/actions/runs/46281942602) and the Prettier configuration.
