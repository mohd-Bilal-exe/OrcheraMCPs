# Orchera architecture

Orchera provides reusable capabilities to compatible agent harnesses through MCP. The control plane owns authoring and publication. The execution plane serves immutable compiled graphs and direct tool mappings through the project endpoint.

## Implemented today

| Component                             | Current responsibility                                                                              |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `frontend/`                           | Next.js and Tailwind Studio for browsing and creating projects and capabilities                     |
| `backend/src/apps/control-plane/`     | Loopback Fastify process with configurable OIDC dashboard sign-in and membership-scoped authoring   |
| `backend/src/apps/execution-plane/`   | Loopback Fastify process with liveness and opt-in protected project MCP for activated tools         |
| `backend/src/apps/mcp-proof/`         | Isolated, loopback-only Streamable HTTP endpoint exposing a read-only echo tool                     |
| `packages/contracts/`                 | Browser-safe liveness, graph and artifact contracts, and built-in NodeSpecs                         |
| `backend/src/modules/graph-compiler/` | Validates node configuration, required handles and dependencies, then emits indexed graph artifacts |
| `docker-compose.yml`                  | Local PostgreSQL and Redis services verified by CI integration tests                                |

The compiler and bounded execution engine are internal backend modules. Draft graphs compile explicit edges and implicit binding dependencies into indexed transfers. The executor schedules ready nodes from dependency counts and propagates cancellation through the invocation signal. The echo proof runs separately from the two Fastify processes. See the [implementation status](docs/IMPLEMENTATION_STATUS.md) for verification.

The [Docker self-hosting package](docs/guides/SELF_HOSTED_AUTH.md#setup) runs the isolated Better Auth issuer, Studio, and the shared authoring and MCP routes in one application container. A private PostgreSQL service stores Studio and OAuth state in separate schemas. The optional Caddy service exposes one HTTPS origin. The [authentication architecture](docs/architecture/AUTHENTICATION.md) describes the distinct external OIDC topology and the gated migration.

The published invocation module resolves eligible active deployments for the execution plane and shares cancellation, the call deadline, and redacted logs across compiled graphs and direct MCP mappings. Graph execution and MCP forwarding validate against their own schemas and apply their respective runtime limits. See the [project MCP resource authorization decision](docs/decisions/ADR-011-project-mcp-resource-authorization.md).

Single-host staging can run Studio, control, and execution as separate containers from the same application image. Compose waits for PostgreSQL and migrations before starting the application, then Caddy publishes HTTPS. PostgreSQL stays on a dedicated internal network. The application and database ports stay inside Docker. See the [Compose deployment steps](docs/guides/GCP_STAGING.md#quick-path-with-docker-compose).

Studio projects the shared graph definition into React Flow. Canvas positions are optional draft metadata. The control plane stores them with the revision and the compiler uses the graph semantics to generate the artifact. Studio tests a named revision through the membership-scoped authoring API. See the [Studio draft editing decision](docs/decisions/ADR-005-studio-draft-editing.md).

## Proposed MVP architecture

```mermaid
flowchart LR
  Owner[Project owner] --> Studio[Studio]
  Agent[Authorized agent] --> Management[Management MCP]
  Studio --> Control[Control plane]
  Management --> Control
  Control --> Drafts[(Projects and draft revisions)]
  Control --> Compiler[Graph compiler]
  Compiler --> Artifacts[(Approved deployment artifacts)]
  Client[Compatible agent harness] -->|MCP| Execution[Execution plane]
  Execution --> Artifacts
  Execution --> Runtime[Bounded graph runtime]
  Execution --> Direct[Direct MCP forwarding]
  Runtime --> Connectors[Approved services]
  Direct --> Connectors
```

1. **Author and test.** The control plane checks project membership, records a draft revision, and validates node settings and bindings. Studio and management MCP use the same authoring rules.
2. **Compile and publish.** The compiler resolves graph drafts against versioned NodeSpecs. The publication API records owner approval for the exact draft revision and alias. It atomically activates an immutable compiled graph or pinned upstream mapping and appends an audit event in PostgreSQL. See the [deployment storage decision](docs/decisions/ADR-010-direct-tool-deployment-storage.md).
3. **Discover and invoke.** The configured execution plane verifies a resource-specific token, current project membership and capability grants before PostgreSQL resolves active versions. Workers retrieve immutable payloads through memory, optional Redis, and PostgreSQL. The bounded runtime executes deterministic graphs. Direct re-exports recheck the approved upstream and tool pin before calling the external tool. See the [resource authorization decision](docs/decisions/ADR-011-project-mcp-resource-authorization.md) and [artifact cache decision](docs/decisions/ADR-012-immutable-artifact-cache.md).
4. **Audit and roll back.** Deployment and invocation records identify the revision and tenant. Authorized operators can inspect redacted execution traces and restore a previous approved deployment.

## Security boundaries

- **Authoring and approval.** The dashboard proxies auth and project requests to the control plane on one browser origin. The control plane validates dashboard sessions against PostgreSQL and enforces project membership. Management MCP authorization and revision-bound human approval govern future agent-assisted publication. See the [dashboard identity decision](docs/decisions/ADR-004-dashboard-identity.md).
- **Invocation.** The execution plane checks token audience and scope, tenant ownership, and tool permission before dispatch.
- **Credentials and egress.** PostgreSQL stores project public-read policy, approved HTTPS and external MCP connections, and encrypted origin-bound credentials. Studio and Management MCP use the same project policy and node contracts. Published connector graphs carry immutable configuration and external tool pins and recheck the live connection and execution grant before dispatch. Execution pins a validated public IPv4 address, applies node deadlines and omits credentialed response bodies from general HTTPS graph outputs. See [ADR-018](docs/decisions/ADR-018-project-connections-and-agent-publication.md).
- **External MCP tools.** Owners can discover approved upstream tools and use immutable schema pins in composed graph drafts or graphless re-export drafts. The control plane reuses checked HTTPS egress, checks the current tool schema, and resolves optional origin-bound bearer credentials from the project vault. Public exposure uses the deployment boundary. See the [external MCP decision](docs/decisions/ADR-008-external-mcp-discovery.md) and the [direct re-export decision](docs/decisions/ADR-009-direct-reexport-drafts.md).
- **Compatibility.** MCP Inspector passed against the loopback proof. Live ChatGPT and OAuth verification still requires an authorized HTTPS endpoint and an identity-provider test tenant.

## Detailed references

- [System architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) and [MCP compatibility proof](docs/architecture/MCP_ARCHITECTURE.md)
- [MVP tracker](docs/MVP_TRACKER.md) and [implementation plan](docs/IMPLEMENTATION_PLAN.md)
- [Repository architecture decision](docs/decisions/ADR-001-repository-architecture.md) and [MCP transport decision](docs/decisions/ADR-003-mcp-transport-proof.md)
- [Complete product specification](docs/specifications/GREENFIELD_MASTER_PROMPT.md)

## Runtime contracts

A versioned NodeSpec defines reusable operations, schemas, handles, and policies. Each NodeInstance stores graph-specific settings, bindings, and credential references. The compiler validates explicit edges and implicit variable dependencies and emits versioned CompiledNodes with indexed transfers and precompiled bindings. The runtime consumes that immutable artifact through versioned handlers and enforces live authorization, cancellation, quotas, and side-effect policies on invocation.

The browser-safe graph contracts resolve configured handles and report actionable graph diagnostics in Studio and Management MCP. The compiler enforces graph validity at test and publication time. Typed objects and arrays travel through the existing indexed runtime transfers, with deterministic JSON parsing, selection and mapping nodes. Public HTTPS nodes may expose structured responses under the existing bounded egress policy. See [ADR-019](docs/decisions/ADR-019-shared-graph-authoring-and-json.md).

Mathematical expressions compile to bounded syntax trees. If / Else and Merge compile explicit branch scopes, and the runtime skips inactive nodes before dispatch. Database Query nodes use project-approved operations on a specific table or collection, with typed graph parameters and encrypted connection credentials. Managed records and uploaded SQLite files persist in the same project database. See [ADR-020](docs/decisions/ADR-020-graph-expressions-branches-and-databases.md).

The runtime checks actual handler input and output values against required and typed compiled ports before scheduling downstream dependencies. Credentialed connectors retain their dedicated handlers and resolve encrypted, origin-bound project credential references server-side. Management clients with owner authority can discover credential metadata and Studio setup links.

Keep the control and execution processes independently runnable. Share browser-safe contracts through packages/contracts, declarative specifications through packages/node-specs, and trusted runtime extension interfaces through packages/node-sdk as the relevant slices land. Store deployment metadata and ownership in PostgreSQL. Design cache keys and invalidation around tenant, project, and artifact version, with revocation enforced on discovery and invocation. See the [requirements index](docs/REQUIREMENTS.md) and [technology stack](docs/TECH_STACK.md).

## What changed

A capability is the authored and deployed unit. Compiled graphs and direct MCP mappings already implement it. Studio supports compact typed nodes, and local publication supports the narrowly authorized Resend connector. Management MCP can submit a revision for an owner's review. See [ADR-013](docs/decisions/ADR-013-capability-first-architecture.md), [ADR-015](docs/decisions/ADR-015-published-resend-capability.md), and the [management setup](docs/guides/LOCAL_DEVELOPMENT.md#management-mcp).
