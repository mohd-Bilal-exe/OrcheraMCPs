# ORCHERA — GREENFIELD MASTER IMPLEMENTATION PROMPT

## 1. Your role

Act as the principal software architect, senior TypeScript engineer, security engineer and implementation agent for Orchera.

Design and incrementally implement open-source, harness-independent capability infrastructure. Inspect the existing workspace and use the tracker to select the next vertical slice.

This is a greenfield repository.

Do not assume that the previous Orchera codebase exists. Its engineering principles and previously established architectural decisions are incorporated into this specification.

Favor simple, explicit, modular and maintainable architecture over unnecessary abstractions.

Build functional vertical slices rather than generating a large repository of placeholders.

---

## 2. Product identity and vision

**Product name:** Orchera

**Positioning:** Build once. Empower any agent.

**Product description:** Open-source infrastructure for building, governing, distributing, and executing reusable capabilities across compatible agent harnesses.

Orchera eliminates the hassle of manually creating, configuring, deploying, authenticating and maintaining individual MCP servers.

It allows humans and AI agents to connect existing MCP servers, create custom capabilities, compose tools with business logic and expose those capabilities through managed MCP endpoints.

MCP is the primary interoperability protocol. ChatGPT is an initial integration target. Keep authoring, versioned contracts, and execution independent of ChatGPT, Codex, Claude, or any other harness. Verify each advertised client independently. The harness owns model interaction and tool selection. Orchera owns capability composition, policy, and execution.

The product should operate at three levels:

### Level 1 — Aggregate

Users connect existing MCP servers, discover their capabilities, select desired tools and expose them through a centralized MCP endpoint.

No visual graph development should be required for simple aggregation.

### Level 2 — Compose

Users visually combine APIs, databases, datasets, external MCP tools, deterministic computations, AI operations and business logic into new capabilities.

Each capability can become an MCP tool.

### Level 3 — Create through agents

ChatGPT, Codex and other authorized agents can discover Orchera's capabilities, create projects, construct graphs, configure nodes, validate, test, debug and request deployments through Orchera's management MCP server.

AI agents should be able to extend their own available capabilities without requiring users to manually develop and host additional custom MCP servers.

---

## 3. Product pillars

### Orchera Studio

Visual capability development using a node-based graph editor.

### Orchera Cloud

Managed execution, deployment, authentication and hosting of MCP servers.

### Orchera Hub

Centralized management, discovery, aggregation and orchestration of external MCP servers.

### Orchera Agent

Management MCP through which AI agents can interact with Orchera programmatically.

### Orchera Marketplace

Discovery, publication, installation, forking and reuse of capabilities, MCP servers, graphs and integration templates.

These are logical product divisions, not separate microservices.

---

## 4. Explicit non-goals

Do not attempt to build another general-purpose automation platform.

Exclude the following from the initial product:

- Cron workflows.
- Scheduled user workflows.
- Event-driven workflow triggers.
- Durable background job orchestration.
- Long-running asynchronous business processes.
- Arbitrary untrusted JavaScript execution.
- Unrestricted executable community plugins.
- A separate physical server or container for every project.
- Mandatory Orchera-funded LLM inference.
- A replacement agent harness, chat interface, or general-purpose model reasoning loop.
- Proprietary extensions that unnecessarily restrict non-ChatGPT MCP clients.

Ordinary asynchronous I/O, streaming, telemetry batching and narrowly scoped infrastructure maintenance are permitted.

Do not implement a generic asynchronous workflow subsystem.

---

## 5. Required technology stack

### Language and tooling

- TypeScript throughout backend, frontend and shared packages.
- TypeScript strict mode.
- Current supported Node.js LTS.
- pnpm workspaces.
- ESLint.
- Prettier.
- Git.

Use consistent module resolution and package conventions.

Pin compatible dependency versions and commit the lockfile.

Do not introduce Turborepo, Nx or additional build orchestration unless justified.

### Frontend

- Next.js with App Router.
- React.
- Tailwind CSS.
- shadcn/ui.
- Radix UI primitives.
- Lucide icons.
- React Flow using `@xyflow/react`.
- Zustand for editor and local application state.
- TanStack Query for remote server state.
- React Hook Form for configuration forms.
- Zod for application-level validation.

Use server components where appropriate and client components for interactive editor functionality.

### Backend

- Fastify.
- TypeScript.
- PostgreSQL as the primary persistent database.
- Prisma ORM.
- Redis using ioredis or a justified compatible client.
- Bounded in-memory LRU cache.
- Official MCP TypeScript SDK.
- Zod for application contracts.
- Ajv for runtime JSON Schema validation.
- Pino structured logging.

JSON Schema should be the canonical serializable representation for tool schemas and declarative configuration contracts. Avoid independently authored duplicate schemas.

### Data connectors

- PostgreSQL using `pg`.
- MySQL/MariaDB using `mysql2`.
- MongoDB using the official MongoDB driver.
- CSV and JSON dataset processing.
- DuckDB or a justified equivalent for bounded analytical dataset querying.
- S3-compatible object storage.
- MinIO for local object-storage development where suitable.

### AI integrations

Use the Vercel AI SDK where appropriate, supplemented by provider-specific adapters for unsupported modalities.

Support:

- OpenAI.
- Anthropic.
- Google Gemini.
- Groq.
- OpenAI-compatible custom endpoints.
- Ollama-compatible endpoints where securely reachable.

Use bring-your-own-key credentials.

### Authentication and security

- Secure dashboard sessions.
- Established authentication library or identity provider.
- Standards-compliant MCP OAuth authorization.
- AES-256-GCM encryption for application-managed credentials.
- Secure secret and key management.
- Established cryptographic libraries.

Do not implement custom OAuth protocol internals.

Select the OAuth provider only after validating actual metadata, registration, PKCE, resource indicator and token-audience requirements.

### Testing and observability

- Vitest.
- Fastify Inject.
- Testcontainers where integration tests require infrastructure.
- Playwright for end-to-end frontend testing.
- OpenTelemetry.
- Prometheus-compatible metrics.
- Structured execution traces.

### Development infrastructure

- Docker.
- Docker Compose.
- GitHub Actions.
- OpenAPI documentation.
- `.env.example` files without actual secrets.

Record dependency selection decisions in architecture decision records.

---

## 6. Repository structure

Use the following root structure:

```text
orchera/
  backend/
    src/
      apps/
        control-plane/
        execution-plane/
      modules/
        auth/
        users/
        projects/
        capabilities/
        graph-compiler/
        graph-execution/
        node-registry/
        variable-resolution/
        deployments/
        credentials/
        connections/
        datasets/
        storage/
        mcp-server/
        mcp-client/
        mcp-hub/
        management-mcp/
        marketplace/
        permissions/
        approvals/
        testing/
        telemetry/
        usage/
      infrastructure/
        database/
        redis/
        cache/
        encryption/
        http/
        storage/
        logging/
        metrics/
      config/
      shared/
    prisma/
      schema.prisma
      migrations/
    tests/
      integration/
      fixtures/
      security/
    package.json
    tsconfig.json
    .env.example

  frontend/
    app/
    features/
      authentication/
      dashboard/
      projects/
      graph-editor/
      node-configuration/
      variable-picker/
      mcp-hub/
      connections/
      datasets/
      marketplace/
      deployments/
      execution-inspector/
      settings/
    components/
      ui/
      layout/
    hooks/
    stores/
    providers/
    lib/
      api/
      validation/
      utils/
    public/
    tests/
    package.json
    tsconfig.json
    .env.example

  packages/
    contracts/
    node-specs/
    node-sdk/

  infrastructure/
    docker/
    monitoring/

  docs/
    architecture/
    decisions/
    specifications/
    guides/

  .github/
    workflows/

  AGENTS.md
  CODEX_EVIDENCE.md
  README.md
  LICENSE
  docker-compose.yml
  pnpm-workspace.yaml
  tsconfig.base.json
  package.json
```

Treat this as the intended architecture rather than a requirement to create every empty directory immediately.

Create modules as functionality is implemented.

---

## 7. Modular organization conventions

Organize backend functionality by domain rather than placing all controllers, services and models in global directories.

A representative backend module should look like:

```text
graph-execution/
  services/
    executor.service.ts
    scheduler.service.ts
    subgraph.service.ts
    execution-context.service.ts
  helpers/
    transfer.helper.ts
    budget.helper.ts
    cancellation.helper.ts
  policies/
    retry.policy.ts
    timeout.policy.ts
  types/
    execution.types.ts
  errors/
    execution.errors.ts
  tests/
  index.ts
```

A CRUD-oriented module may additionally contain:

```text
projects/
  routes/
  services/
  repositories/
  schemas/
  helpers/
  types/
  tests/
  index.ts
```

Rules:

- Each module owns its domain logic.
- Each module exposes an explicit public API through `index.ts`.
- Export only functionality intended for external consumers.
- Do not automatically export every internal helper.
- Use direct internal imports within a module.
- Avoid circular barrel imports.
- Prevent cross-module imports into private implementation directories.
- Route handlers must remain thin.
- Business logic belongs in domain services.
- Persistence logic belongs in repositories where appropriate.
- Pure transformations belong in helpers.
- Shared infrastructure must not contain domain-specific business logic.
- Avoid creating unnecessary service, repository or helper layers that only forward arguments.
- Avoid large God files and generic dumping grounds.

Use a similar feature-oriented structure in the frontend.

A frontend feature may contain:

```text
graph-editor/
  components/
  hooks/
  stores/
  services/
  helpers/
  types/
  tests/
  index.ts
```

Keep Next.js route files relatively thin and delegate feature-level implementation to the corresponding feature directory.

---

## 8. Application architecture

Implement two logical backend applications within the same backend package.

### Control plane

Responsibilities:

- User authentication.
- Project management.
- Capability management.
- Graph authoring and validation.
- Graph compilation.
- Credential management.
- Connections and datasets.
- MCP Hub configuration.
- Deployment management.
- OAuth authorization integration.
- Marketplace.
- Management MCP.
- Test orchestration.
- Usage and telemetry management.

### Execution plane

Responsibilities:

- Incoming MCP requests.
- Resource-server token verification.
- Project and capability profile resolution.
- Published tool discovery.
- Artifact retrieval and caching.
- Argument validation.
- Graph execution.
- External MCP invocation.
- Database, HTTP and AI node execution.
- Runtime permission enforcement.
- Execution result formatting.
- Bounded telemetry reporting.

Allow the control and execution planes to run as separate processes through independent entry points.

For local development, both can run through a single root development command.

Do not deploy one server per MCP project.

Use a shared execution plane with logical tenant isolation and dynamically resolved project artifacts.

Use explicit service interfaces and authenticated internal communication between the control plane and execution plane.

---

## 9. Core domain model

Design the database schema around the following conceptual entities:

- User.
- UserSession.
- Project.
- ProjectMembership.
- Capability.
- CapabilityRevision.
- GraphRevision.
- Node-related specification metadata.
- Deployment.
- DeploymentArtifact.
- Environment.
- EnvironmentVariable.
- Credential.
- DataConnection.
- Dataset.
- DatasetVersion.
- FileReference.
- ExternalMcpConnection.
- ExternalMcpTool.
- CapabilityProfile.
- ProfileCapability.
- AccessGrant.
- ToolPermission.
- ApprovalRequest.
- MarketplaceItem.
- MarketplaceVersion.
- InstalledDependency.
- ExecutionRecord.
- ExecutionTrace.
- TestCase.
- UsageRecord.
- AuditEvent.

OAuth provider-owned entities should remain within the provider where appropriate.

Do not duplicate authorization-server state unnecessarily.

Avoid constructing every table before its associated feature is implemented.

Use migrations and clear relation ownership.

### Project model

Each project owns capabilities and may expose its approved capabilities through a logical MCP endpoint.

A project can contain multiple capabilities.

Each revision selects one implementation kind. Compiled graphs and pinned external MCP mappings are the existing kinds. Direct HTTP, adapters, version-pinned internal references, and trusted native implementations can be added as individual slices. Reuse the same invocation pipeline for live authorization, argument validation, budgets, cancellation, and redacted telemetry across implementation kinds. Reuse the existing DAG runtime for graph composition.

A project may contain reusable subgraphs that are not directly exposed as MCP tools.

### Capability model

A capability contains:

- Stable ID.
- Project ID.
- Name.
- Title.
- Description.
- Input JSON Schema.
- Optional output JSON Schema.
- Implementation kind and its configuration or immutable reference.
- Revision.
- Execution policy.
- Required permissions.
- Visibility.
- Tool annotations.

Tool names must be unique within their exposure namespace.

### Deployment model

Drafts are mutable and versioned through revisions.

Published deployments are immutable.

A deployment contains an exact snapshot of exported capabilities, compiled graphs, relevant variable configuration and dependency references.

Secrets must remain separately resolved through authorized credential references.

---

## 10. Node architecture

Maintain three distinct node representations.

### NodeSpec — global authoring definition

A NodeSpec defines:

- Node type.
- Specification version.
- Name.
- Description.
- Category.
- Icon.
- Available operations.
- Configuration schema.
- Default configuration.
- Input schema.
- Output schema.
- Static handles.
- Dynamic handle rules.
- UI metadata.
- Conditional field visibility.
- Supported bindings.
- Credential requirements.
- Permission requirements.
- Execution policies.
- Side-effect classification.
- Examples.
- Agent-readable documentation.
- Deprecation and migration information.

NodeSpecs are consumed by:

- Frontend.
- Compiler.
- Management MCP.
- Developer SDK.

### NodeInstance — graph-specific configuration

A NodeInstance contains the actual configuration chosen for a particular graph node.

Store:

- Node ID.
- Node type.
- NodeSpec version.
- Canvas position.
- User-selected operation.
- User-defined configuration.
- Static values.
- Variables and aliases.
- Input mappings.
- Dynamic handle configuration.
- Credential references.
- Timeout and retry overrides.

Persist node instances inside the graph.

Do not move user-specific configurations into the global NodeSpec registry.

Changing one node instance must never change another instance or the global specification.

### CompiledNode — execution-ready representation

A CompiledNode contains:

- Node ID.
- Runtime handler identifier and version.
- Normalized operation configuration.
- Compiled variable bindings.
- Compiled expressions.
- Preparsed template tokens.
- Effective execution policies.
- Resolved transfer instructions.
- Credential references.
- Required runtime metadata.

The runtime must not load the global authoring NodeSpec, editor configuration or UI schemas on each invocation.

Only the compiled artifact and runtime handler registry are necessary for normal execution.

Validate untrusted invocation input and dynamically resolved values at runtime where required.

Use versioned contracts from the beginning.

---

## 11. Shared packages

### `packages/contracts`

Contains browser-safe shared contracts:

- Graph definitions.
- Node instances.
- Node specifications.
- Handles.
- Bindings.
- Capabilities.
- Execution policies.
- Execution budgets.
- Artifacts.
- Invocation results.
- API contracts.
- Validation errors.

### `packages/node-specs`

Contains declarative built-in node specifications.

Provides:

- Node listing.
- Specification lookup.
- Operation lookup.
- Configuration defaults.
- Dynamic handle resolution.
- Schema references.
- Agent-readable examples.
- Configuration migration metadata.

Use a bounded declarative representation for dynamic handle rules.

Support specialized editor components for complex configurations instead of forcing all node interfaces into a generic renderer.

### `packages/node-sdk`

Contains trusted developer extension interfaces.

Define:

- Node specification contract.
- Runtime handler contract.
- Execution context.
- Permission requirements.
- Credential-access interface.
- AbortSignal handling.
- Budget enforcement.
- Logging and error contracts.

Arbitrary executable third-party extensions must remain restricted to explicitly trusted self-hosted deployments.

---

## 12. Graph authoring model

Use a directed acyclic graph as the primary execution representation.

Persist:

- Graph ID.
- Graph schema version.
- Revision.
- Nodes.
- Edges.
- Entry node.
- Terminal nodes.
- Graph variables.
- Metadata.
- Reusable subgraph references.

Edges explicitly connect source handles to target handles.

Use stable IDs for nodes, edges and handles.

Keep visual canvas metadata separate from execution-relevant configuration where practical.

Do not send unnecessary canvas coordinates and UI state into compiled runtime artifacts.

Support configuration-driven dynamic handles.

Reject invalid cycles, missing node references and impossible execution dependencies before compilation.

---

## 13. Handles and input/output system

Distinguish the runtime operation schema, logical typed ports, and visible canvas handles. Show required and primary typed ports by default. Offer an explicit expansion control for optional ports. Show explicitly exposed ports and any ports with saved wire connections or fixed input bindings. Internal bindings can target logical ports independently of canvas visibility. Preserve structurally required ports for terminal, branch, and synchronization nodes. Retain stable port IDs across display-label changes. Keep exposure and labels in authoring metadata and compile data transfers through the existing compiler. JSON objects and arrays are typed values in contracts, literals and graph transfers.

Support:

- Single input/output handles.
- Multiple named handles.
- Static handles.
- Dynamic handles.
- Typed handles.
- Required and optional handles.
- Dedicated success and error handles.

Supported types:

- String.
- Number.
- Integer.
- Boolean.
- Object.
- Array.
- Null.
- File reference.
- Unknown.
- JSON Schema-defined structured values.

Handle definitions should specify:

- ID.
- Label.
- Direction.
- Type/schema.
- Required status.
- Multiplicity.
- Default value where applicable.
- Description.
- Availability conditions.

Maintain stable handle IDs when user configuration changes.

If a handle is removed while connected, display an explicit validation warning.

Do not silently discard associated edges.

Define deterministic behavior when multiple sources target the same input.

Require an explicit merge strategy for otherwise ambiguous inputs.

---

## 14. Variables and bindings

Support these scopes:

- Tool arguments.
- Node-local variables.
- Upstream node outputs.
- Invocation-scoped variables.
- Project environment variables.
- Encrypted project secrets.
- Development and production environments.

Do not implement unrestricted mutable variables shared across unrelated invocations.

Use explicit data-storage nodes for persistent state.

Support these binding modes:

- Literal.
- Connected handle.
- Upstream node reference.
- Environment reference.
- Secret reference.
- Template.
- Restricted expression.

Provide readable syntax:

```text
{{input.customerId}}
{{nodes.customer_lookup.body.email}}
{{env.API_BASE_URL}}
```

Internally resolve node aliases to stable IDs.

Complete references preserve native data types.

Mixed literal and reference templates resolve to strings.

The compiler must:

- Parse bindings.
- Resolve known references.
- Validate accessible scopes.
- Add implicit variable dependencies to the DAG.
- Detect dependency cycles.
- Reject inaccessible branch-local references.
- Compile nested property access.
- Precompile interpolation tokens.

Provide a frontend variable picker that exposes reachable nodes, schemas, output handles and nested fields.

Secrets must be selectable as references without displaying their plaintext values.

Avoid prototype pollution and unsafe property traversal.

---

## 15. Expression system

Implement:

- Structured visual conditions.
- Visual formula construction.
- Restricted text-based expressions.

Evaluate a safe established expression language, such as a suitable CEL implementation or another bounded interpreter.

Do not use host-process `eval()` or `new Function()`.

Expression evaluation must not provide:

- Process access.
- Filesystem access.
- Network access.
- Arbitrary module loading.
- Dynamic code execution.
- Unrestricted loops.
- Unbounded recursion.

Compile expressions where possible.

Bound expression complexity, input size and evaluation cost.

Document the supported expression grammar.

---

## 16. Compiler architecture

Build a compile-once, execute-many architecture.

Compilation happens in the control plane.

A compiler pipeline should include:

1. Graph schema validation.
2. NodeSpec resolution.
3. Configuration normalization.
4. Handle resolution.
5. Edge compatibility validation.
6. Variable dependency extraction.
7. Cycle detection.
8. Branch and terminal validation.
9. Template compilation.
10. Expression compilation.
11. Capability dependency validation.
12. Resource and policy resolution.
13. Topological sorting.
14. Node indexing.
15. Transfer instruction generation.
16. Artifact generation.

Use Kahn's algorithm for topological sorting.

Compile nodes into dense indexed arrays where beneficial.

Maintain:

- Node ID-to-index map.
- Entry index.
- Terminal metadata.
- Dependency counts.
- Outgoing transfer instructions.
- Branch subgraphs.
- Execution policy metadata.

Support efficient compiled transfer operations, conceptually:

- Direct object transfer.
- Single-property transfer.
- Nested-path transfer.

Do not traverse the entire raw graph during normal execution.

Do not reparse templates or expressions unnecessarily on every invocation.

Use versioned artifact schemas.

Validate artifact integrity and compatibility when loading artifacts.

---

## 17. DAG execution engine

Implement a protocol-independent execution engine.

Conceptual interface:

```ts
interface InvocationContext {
  invocationId: string;
  projectId: string;
  deploymentVersion: number;
  source: "mcp" | "studio" | "internal";
  principal: ExecutionPrincipal;
  input: Record<string, unknown>;
  signal: AbortSignal;
}
```

Conceptual result:

```ts
interface InvocationResult {
  success: boolean;
  output?: unknown;
  error?: StructuredExecutionError;
  executionLog: ExecutionTrace;
}
```

Adapt exact contracts to implementation requirements.

Use:

- Dependency-aware scheduling.
- Bounded asynchronous worker concurrency.
- Ready queues.
- Indexed node states.
- Precompiled transfers.
- Request-scoped execution context.
- Shared execution counters.
- Cancellation propagation.
- Structured errors.

Represent node states explicitly:

- Pending.
- Ready.
- Running.
- Completed.
- Failed.
- Skipped.
- Cancelled.

Avoid accidental deadlocks when branches are skipped or nodes fail.

Independent ready nodes may execute concurrently.

Merge behavior must remain deterministic regardless of completion order.

Nested subgraphs and composed capabilities share the root execution deadline and cumulative budgets.

Handle terminal completion and early return explicitly.

Do not imply cancellation can reverse external operations that have already committed.

---

## 18. Execution budgets and policies

Implement configurable hard limits for:

- Maximum nodes.
- Maximum nested invocation depth.
- Maximum concurrent nodes.
- Maximum HTTP requests.
- Maximum database queries.
- Maximum external MCP calls.
- Maximum AI requests.
- Maximum collection items.
- Maximum pagination iterations.
- Maximum input size.
- Maximum output size.
- Maximum downloaded bytes.
- Maximum execution duration.
- Maximum node duration.
- Per-project concurrency.
- Per-tool rate limits.

Start with conservative development defaults and document their rationale.

Configuration overrides cannot bypass server-side hard limits.

Retries must be:

- Explicitly permitted.
- Limited to eligible transient failures.
- Bounded.
- Backoff-based with jitter.
- Cancellation-aware.

Do not automatically retry non-idempotent operations.

Use idempotency mechanisms where supported by the target operation.

Distinguish:

- Read-only.
- Mutating.
- Destructive.
- Nondeterministic.
- External-world interaction.

MCP annotations are descriptive hints, not authorization controls.

---

## 19. Tool interface nodes

### Tool Input

Configuration:

- Capability name.
- Title.
- Description.
- Input schema.
- Required arguments.
- Defaults.
- Enumerations.
- Field descriptions.
- Validation constraints.
- Examples.

Outputs:

- Full input object.
- Dynamically generated argument handles.

Capability metadata should have one canonical source. The Tool Input editor may edit that source.

Validate MCP arguments before graph execution.

### Tool Output

Configuration:

- Output schema.
- Result mappings.
- Optional text representation.
- Optional supported file/resource references.
- Result size limits.
- Success/error representation.

Inputs:

- Structured result.
- Dynamic result fields.
- Optional message.
- Optional error object.

Validate declared output contracts.

Convert generic invocation results to MCP-compatible responses in the MCP adapter.

---

## 20. Connectivity node catalog

Implement every node as a complete vertical slice: NodeSpec, configuration UI, validation, compiler behavior, runtime handler and tests.

### HTTP Request

Operations:

- GET.
- POST.
- PUT.
- PATCH.
- DELETE.
- HEAD.
- OPTIONS where appropriate.

Configuration:

- Method.
- URL.
- Headers.
- Query parameters.
- Request body.
- JSON/text/multipart/form/binary encoding.
- Authentication connection.
- Timeout.
- Response size limit.
- Redirect policy.
- Retry policy.
- Response parser.
- Field extraction.
- Pagination.
- Conditional requests.
- Optional response caching.

Authentication:

- None.
- API key in header/query.
- Bearer.
- Basic.
- OAuth.
- Custom headers.
- Automatic OAuth refresh.

Pagination:

- Page number.
- Offset/limit.
- Cursor.
- Next-link.

Inputs: URL, body, headers, query and file references.

Outputs: body, status, headers, duration, pagination metadata, success and error.

Enforce SSRF protection, DNS/redirect revalidation, network policies and bounded responses.

Cache keys must include relevant tenant, principal and authorization context.

### Resend Email

Implement a transactional email node with one recipient per call and a provider email ID output. Configure a fixed sender, recipient allowlist, a project vault reference for `https://api.resend.com`, and subject plus plain-text or HTML content. Allow subject and content to be configured or bound. Validate the fixed destination and allowlist before dispatch.

Require owner confirmation for saved-draft sends. For publication, bind approval to the exact saved revision and its sender, recipients, and credential reference. Check the project resource token, current membership, active deployment and explicit capability grant before resolving that credential. Use bounded HTTPS and a stable caller event ID for provider idempotency. Make one send attempt per invocation. Record sanitized outcomes and treat the email ID as provider acceptance. See [ADR-015](../decisions/ADR-015-published-resend-capability.md) for authorization and acceptance details.

### GraphQL Request

Configuration:

- Endpoint.
- Query or mutation.
- Operation name.
- Variables.
- Headers.
- Authentication.
- Timeout.
- Response limits.

Inputs: GraphQL variables and authorized dynamic values.

Outputs: data, errors, extensions, status and metadata.

Reuse the secure HTTP transport.

Do not retry mutations by default.

### External MCP Tool

Configuration:

- Connected MCP server.
- Selected tool.
- Imported schema.
- Schema fingerprint.
- Argument mappings.
- Result extraction.
- Timeout.
- Retry policy.

Inputs: argument object and dynamic schema-derived handles.

Outputs: structured content, text content, supported resource references, error and execution metadata.

Enforce connection authorization and detect schema drift.

### Internal Orchera Tool

Configuration:

- Target project.
- Target capability.
- Pinned deployment version.
- Argument mappings.
- Result mappings.
- Failure policy.

Inputs: target tool arguments.

Outputs: target result, error and metadata.

Use authorized internal invocation rather than unnecessary public HTTP requests.

Detect circular capability dependencies.

Propagate cumulative budgets and cancellation.

### File Transfer

Operations:

- Download.
- Upload.
- Copy.
- Read metadata.

Configuration:

- Source.
- Destination.
- Connection.
- File name.
- Content type.
- Size limit.
- Timeout.
- Overwrite policy.

Inputs: URLs, file references and destination paths.

Outputs: file reference, size, content type, checksum and metadata.

Use bounded streaming where supported.

---

## 21. Data and storage node catalog

### Database Read

Support managed PostgreSQL, external PostgreSQL and MySQL/MariaDB.

Operations:

- Find one.
- Find many.
- Count.
- Aggregate.
- Parameterized native query.

Configuration:

- Connection.
- Database/schema/table.
- Query mode.
- Selected fields.
- Filters.
- Joins.
- Grouping.
- Aggregation.
- Sorting.
- Pagination.
- Parameters.
- Maximum rows.
- Timeout.

Inputs: filter values, parameters and pagination values.

Outputs: record, records, count, pagination and query metadata.

Enforce read-only access through database permissions.

Do not rely solely on SQL text inspection.

### Database Write

Operations:

- Insert.
- Update.
- Upsert.
- Delete.
- Bulk insert/update/delete.

Configuration:

- Connection.
- Target.
- Operation.
- Field mappings.
- Filters.
- Conflict handling.
- Maximum affected records.
- Returning fields.
- Transaction participation.
- Idempotency policy.

Inputs: record, records, filter and parameters.

Outputs: affected count, IDs, returned records and operation status.

Require explicit authorization for unrestricted mutations.

### Transaction

Use structured transaction subgraphs.

Configuration:

- Connection.
- Isolation level.
- Timeout.
- Commit/rollback policy.

Ensure participating nodes use the correct transaction connection.

Handle failures, cancellation and cleanup.

Do not imply atomicity across unrelated data sources.

### MongoDB

Support native MongoDB semantics.

Configuration:

- Connection.
- Database.
- Collection.
- Operation.
- Filter.
- Projection.
- Sort.
- Limit.
- Aggregation pipeline.
- Update document.
- Bulk operations.

Outputs: documents, affected count, IDs and operation metadata.

Reject unsafe server-side JavaScript operators.

Apply query and result limits.

### Dataset Query

Support uploaded CSV and JSON datasets.

Configuration:

- Dataset ID and version.
- Query mode.
- Selected fields.
- Filters.
- Aggregations.
- Grouping.
- Sorting.
- Limit.
- Parameterized analytical SQL.

Inputs: parameters and filter values.

Outputs: records, schema, row count and metadata.

### Dataset Write

Operations:

- Append records.
- Replace dataset.
- Supported record updates.
- Export transformed dataset.

Require explicit dataset write permissions.

Create versioned revisions.

### Object Storage

Operations:

- Upload.
- Download.
- List.
- Delete.
- Copy.
- Move.
- Metadata.
- Signed URL.

Configuration:

- Connection.
- Bucket.
- Object key.
- Content type.
- Expiration.
- Overwrite policy.
- Size limits.

Inputs: file references, object paths and metadata.

Outputs: file reference, metadata, signed URL and status.

---

## 22. Dataset and connection management

Provide project-scoped connection and dataset managers.

Dataset functionality:

- CSV/JSON upload.
- Size and row limits.
- Type inference.
- Explicit schema overrides.
- Preview.
- Column descriptions.
- File versions.
- Query interface.
- Agent-readable schemas.
- Authorized mutations.

Evaluate DuckDB or an alternative for analytical SQL.

Isolate its execution and restrict filesystem access, network access, extension loading and arbitrary external dataset reading.

For database connectors:

- Use connection pooling.
- Enforce pool size limits.
- Support connection testing.
- Handle invalidation after credential changes.
- Bound query execution.
- Verify tenant isolation.

Do not expose production database credentials to the browser or external agents.

For managed PostgreSQL, use database-enforced tenant permissions.

Schema naming and `search_path` alone are insufficient security boundaries.

---

## 23. Deterministic computation node catalog

Use operation families instead of creating a separate node for every elementary operation.

Each operation defines its relevant fields, validation and handles.

### Math and Formula

Operations:

- Arithmetic.
- Modulo.
- Powers.
- Roots.
- Absolute value.
- Minimum/maximum.
- Percentage.
- Rounding.
- Clamp.
- Restricted formula.

Configuration: operands, formula, precision, rounding mode and invalid-value policy.

Outputs: numeric result or structured error.

Use decimal-safe arithmetic where required.

### Statistics

Operations:

- Count.
- Sum.
- Mean.
- Median.
- Mode.
- Minimum/maximum.
- Percentile.
- Variance.
- Standard deviation.
- Weighted average.

Configuration: source field, grouping, missing-value policy, percentile and population/sample mode.

Outputs: statistic, grouped results and sample count.

### Date and Time

Operations:

- Parse.
- Format.
- Add/subtract duration.
- Difference.
- Compare.
- Timezone conversion.
- Extract components.
- Start/end of period.
- Current time.

Configuration: formats, timezone, locale, duration and invalid-date policy.

Use explicit timezone semantics.

Mark current time as nondeterministic.

### String and Regex

Operations:

- Concatenate.
- Split.
- Join.
- Trim.
- Replace.
- Match.
- Extract.
- Case conversion.
- Substring.
- Length.
- Regex validation.

Configuration: pattern, flags, replacement, delimiter and output limits.

Outputs depend on operation.

Protect against catastrophic regular-expression execution.

### Object and JSON

Operations:

- Parse.
- Stringify.
- Get/set property.
- Pick/omit.
- Rename fields.
- Merge.
- Flatten/unflatten.
- Construct.
- Destructure.

Configuration: field mappings, paths, merge policy, defaults.

Expose dynamic handles for configured fields.

### Collection

Operations:

- Map.
- Filter.
- Reduce.
- Aggregate.
- Sort.
- Group.
- Deduplicate.
- Slice.
- Flatten.
- Find.
- Count.
- Concat.
- Union/intersection/difference.

Configuration: field selection, predicate, expression, grouping key, sorting and item limits.

Use bounded collection transformations.

Do not implement unrestricted graph loops.

### Hashing and Encoding

Operations:

- SHA-256.
- SHA-512.
- HMAC.
- Base64 encode/decode.
- URL encode/decode.
- Hex encode/decode.

Configuration: algorithm, encoding and authorized secret reference where applicable.

### Unit Conversion

Support common measurement units.

Configuration: category, source unit, destination unit and precision.

### Identifier and Random Value

Operations:

- UUID.
- Random integer.
- Random selection.
- Random string.

Configuration: range, length, character set and optional seed for supported non-security purposes.

Explicitly mark nondeterministic operations.

---

## 24. Business logic and control flow

### If/Else

Configuration:

- Structured conditions.
- AND/OR groups.
- Comparators.
- Restricted expressions.
- Missing-value policy.

Only execute the selected branch.

Support branch-specific outputs.

### Switch

Configuration:

- Evaluation value.
- Ordered cases.
- Match rules.
- Default case.
- Branch subgraphs.

Clearly define matching and default behavior.

### Try/Catch

Configuration:

- Try subgraph.
- Catch subgraph.
- Supported error classifications.
- Fallback result.

Do not allow catching an error to bypass authorization, global cancellation or hard resource limits.

### Fork

Configuration:

- Named branches.
- Input mappings.
- Concurrency constraints.

Use the existing DAG scheduler rather than creating a second scheduler.

### Merge

Configuration:

- Input handles.
- Merge strategy.
- Conflict policy.
- Wait policy.
- Skipped-branch behavior.

Strategies include object merge, array concatenation and named result collection.

Guarantee deterministic merge behavior.

### Validate

Configuration:

- JSON Schema.
- Type constraints.
- Required fields.
- Validation rules.
- Error message.
- Explicit coercion policy.

Outputs: validated value, validation status and errors.

### Assert / Throw Error

Configuration:

- Assertion.
- Error code.
- Error message.
- Failure behavior.

Return structured failures.

### Early Return

Configuration:

- Result mapping.
- Terminal status.
- Optional message.

Define cancellation and outstanding-node behavior.

### Reusable Subgraph

Configuration:

- Subgraph reference.
- Pinned version.
- Argument mappings.
- Output mappings.
- Failure policy.

Derive handles from the referenced interface.

Detect circular references.

---

## 25. AI node catalog

Use normalized provider adapters with model capability metadata.

Do not expose unsupported options for a provider.

All AI nodes must support appropriate:

- Credential references.
- Model selection.
- Timeout.
- Input/output bounds.
- Usage tracking.
- Structured errors.
- Cancellation.

### LLM Generation

Configuration:

- Provider/model.
- System prompt.
- User prompt.
- Conversation history.
- Temperature.
- Output token limit.
- Structured output schema.
- File/image inputs.

Outputs: text, structured result, finish reason, token usage and estimated cost when available.

### Classification

Configuration:

- Labels.
- Label descriptions.
- Single/multiple classification.
- Instructions.
- Model.

Outputs: labels and optional model-reported confidence.

Do not represent model-reported confidence as calibrated probability.

### Information Extraction

Configuration:

- Extraction instructions.
- Target JSON Schema.
- Missing-field policy.
- Model.

Inputs: text and supported document/image references.

Outputs: structured data and validation status.

### Embeddings

Configuration:

- Provider/model.
- Supported dimensions.
- Batch size.
- Input limits.

Outputs: embeddings and usage metadata.

### Similarity and Reranking

Operations:

- Cosine similarity.
- Dot product.
- Euclidean distance.
- Provider-backed reranking.

Configuration: metric/model, top-K, threshold and candidate limits.

Outputs: ranked candidates and scores.

### Vision and OCR

Configuration:

- Provider/model.
- Instructions.
- Output schema.
- Language.
- File limits.

Outputs: extracted text, structured information and metadata.

### Speech-to-Text

Configuration:

- Provider/model.
- Language.
- Transcription mode.
- Timestamp options.
- Audio limits.

Outputs: transcript, timestamped segments and duration where supported.

### Text-to-Speech

Configuration:

- Provider/model.
- Voice.
- Language.
- Speed.
- Output format.

Outputs: generated audio file reference and metadata.

Keep AI computation optional.

Ordinary deterministic capability execution should not require an LLM.

---

## 26. MCP Hub

Orchera must operate as both an MCP server and an MCP client.

Implement a central connection manager.

Users can:

- Register external MCP servers by URL.
- Import compatible MCP configuration JSON.
- Authenticate connections.
- Discover available tools.
- Browse tool schemas.
- Test external tools.
- Refresh tool discovery.
- Reauthorize connections.
- Inspect invocation logs.
- View latency.
- Select tools for re-export.
- Rename tools.
- Customize descriptions.
- Restrict allowed parameters.
- Use external tools as graph nodes.

Support:

- Anonymous upstream connections.
- API key authentication where supported.
- Bearer tokens.
- OAuth authorization.

Persist discovered tool metadata:

- Connection ID.
- Original tool name.
- Description.
- Input/output schemas.
- Annotations.
- Discovery time.
- Schema fingerprint.
- Local alias.
- Enabled status.
- Permission configuration.

Do not assume the discovered schema is permanently immutable.

Provide manual refresh and bounded periodic refresh through a narrowly scoped connection-maintenance mechanism or request-driven refresh.

Prevent namespace collisions.

Treat external tool descriptions, schema metadata and results as untrusted.

Never pass Orchera's inbound access token directly to unrelated upstream MCP servers.

---

## 27. MCP exposure architecture

Implement one shared physical execution plane exposing multiple logical MCP servers.

### Project MCP endpoint

Example:

```text
/mcp/projects/:projectId
```

Exports the published capabilities of a particular project.

### Capability profiles

Example:

```text
/mcp/profiles/:profileId
```

Exports explicitly selected tools from:

- Owned projects.
- Authorized shared projects.
- External MCP connections.
- Installed marketplace capabilities.

The planned capability profile replaces the planned MCP bundle. Support aliases, description overrides, and restrictions within the caller’s existing grants. Share the execution plane across profiles. Start with static exposure of selected tools. Add permission-aware search, describe, and invoke for discovery exposure. Hybrid exposure combines explicitly selected native tools with discovery. Apply the same capability authorization and argument validation to native and discovery invocation.

Simple external-tool forwarding should not require a graph.

### Universal MCP endpoint

Example:

```text
/mcp/hub
```

Provides one centralized connection for an explicitly curated and authorized capability collection.

Do not automatically expose every private capability.

### Management MCP endpoint

Example:

```text
/mcp/management
```

Allows authorized agents to create and manage Orchera capabilities.

Keep management permissions separate from normal execution permissions.

The endpoint paths above are proposed conventions. Record any justified changes.

---

## 28. MCP protocol implementation

Use the official MCP TypeScript SDK.

Implement current supported remote MCP transport semantics.

Start with Streamable HTTP.

Prefer stateless operation where compatible with the required protocol behavior and target clients.

Verify:

- Initialization.
- Protocol version negotiation.
- Server capability advertisement.
- Tool discovery.
- Tool invocation.
- JSON Schema input validation.
- Structured results.
- Tool execution errors.
- Protocol errors.
- Cancellation.
- Pagination where supported.
- Required transport headers and origin checks.

Implement MCP resources and prompts only where they support a concrete Orchera use case. Do not prioritize protocol primitives over the core tool orchestration experience.

Support client-specific metadata through an adapter layer rather than embedding ChatGPT-specific fields throughout the runtime.

Use MCP Inspector for protocol testing.

Perform real ChatGPT integration testing before claiming compatibility.

Do not assume successful operation with MCP Inspector automatically proves ChatGPT compatibility.

---

## 29. Authentication and authorization

Keep four authorization boundaries separate.

### Boundary 1 — Dashboard authentication

Users authenticate into Orchera through an established authentication solution.

Use secure sessions, appropriate cookie settings, CSRF protection and session revocation.

### Boundary 2 — Inbound MCP authorization

ChatGPT and other MCP clients act on behalf of authenticated users.

Use a standards-compliant OAuth authorization flow.

Validate current official MCP and OpenAI documentation during implementation.

Support as required:

- Protected-resource metadata.
- Authorization-server discovery.
- Authorization code flow.
- PKCE S256.
- Client ID Metadata Documents where supported.
- Dynamic Client Registration where required.
- Predefined OAuth clients where appropriate.
- Resource indicators.
- Resource-specific access tokens.
- Consent.
- Refresh.
- Revocation.
- Scope enforcement.

Use exact registered redirect URIs.

Validate:

- Token signature or introspection response.
- Issuer.
- Audience/resource.
- Expiration.
- Not-before.
- Required scopes.
- Current project membership and grants.

Implement standards-compliant authentication challenges.

For ChatGPT-specific tool authentication metadata, follow current official plugin documentation and isolate that behavior within the protocol adapter.

Do not reuse dashboard sessions or static project API keys as a substitute for MCP OAuth.

### Boundary 3 — Outbound integrations

Orchera uses project-authorized credentials to access:

- APIs.
- Databases.
- External MCP servers.
- AI providers.
- Object storage.

Separate these credentials from inbound OAuth access tokens.

### Boundary 4 — Internal services

Control-plane and execution-plane communication must be authenticated and narrowly authorized.

Do not expose internal artifact endpoints publicly.

### Permissions

Support:

- Project ownership.
- Explicit sharing.
- Tool execution grants.
- Management grants.
- Credential usage grants.
- Dataset read/write grants.
- Deployment permissions.
- Marketplace publication permissions.

Visibility modes:

- Private by default.
- Explicitly shared.
- Public anonymous.

Public tools must use restricted capabilities and server-enforced resource limits.

Do not expose private user data or privileged credentials through anonymous tools.

---

## 30. Credential vault

Implement encrypted project credentials.

Requirements:

- AES-256-GCM authenticated encryption.
- Unique nonces.
- Versioned encryption keys.
- Supported key rotation.
- Encryption key stored separately from encrypted database contents.
- Credential references in graph configuration.
- Runtime resolution only after authorization.
- Redaction from logs.
- Redaction from errors.
- Redaction from exports.
- Separate development and production values.

Use explicit typed credential-field definitions rather than unreliable naming regexes.

Never expose secrets to:

- Frontend clients.
- Management MCP.
- Marketplace consumers.
- Unrelated projects.
- Graph export files.
- Ordinary tool execution results.

Avoid storing plaintext credentials in Redis artifacts.

Prevent arbitrary secret interpolation into untrusted URLs, logs and outputs.

---

## 31. Human approvals and safety

Implement server-enforced approvals for sensitive operations.

Examples:

- Production deployment.
- Public tool exposure.
- Destructive database operations.
- Privileged credential authorization.
- Sensitive external mutations.
- Marketplace installations requiring elevated permissions.

Approval requests must be scoped to an exact action, principal and relevant arguments or revision.

Use expiration and single-use semantics where appropriate.

Do not accept an agent-provided boolean as proof of user approval.

Do not hold synchronous MCP requests open indefinitely while waiting for approvals.

Return an approval-required result and allow authorized continuation through a subsequent invocation.

This is an approval mechanism, not a general asynchronous workflow system.

---

## 32. Deployment and caching architecture

Compilation produces immutable execution artifacts.

Use three retrieval layers:

### L1 — In-memory

Bounded per-worker LRU cache.

Cache project artifacts by project, environment and deployment version.

Share immutable payload references across exposure views when safe.

### L2 — Redis

Store versioned deployment artifacts.

Example conceptual keys:

```text
orchera:artifact:{projectId}:{version}
orchera:active:{projectId}
orchera:draft:{projectId}
```

Use Redis Pub/Sub to notify workers of deployment changes.

Treat notifications as invalidation signals, not durable sources of truth.

Provide version checks or bounded expiry to recover from missed notifications.

### L3 — PostgreSQL-backed artifact retrieval

Use persistent deployment artifact storage.

The execution plane may retrieve artifacts through a narrowly scoped authenticated control-plane interface.

Verify fallback behavior when Redis and L1 caches miss.

Never allow L3 authentication failures to silently become missing-project results.

### Deployment requirements

- Draft validation.
- Compilation.
- Preview.
- Explicit production approval.
- Atomic publication semantics.
- Versioned deployed capabilities.
- Rollback.
- Cache invalidation.
- Consistent artifact version throughout an invocation.
- Dependency version pinning.

PostgreSQL remains authoritative.

Handle failures between persistent publication and Redis updates through idempotent reconciliation.

Do not claim cross-system atomic transactions unless actually implemented.

---

## 33. Agentic management MCP

Expose agent-friendly management tools through a separate authenticated MCP server.

Reuse the same application services used by the dashboard.

Do not duplicate domain logic.

### Projects

- `list_projects`
- `create_project`
- `get_project`
- `update_project`

### Node discovery

- `list_node_types`
- `get_node_spec`
- `get_node_operations`
- `resolve_node_handles`

### Tools and graphs

- `list_tools`
- `create_tool`
- `get_tool_graph`
- `update_tool_metadata`
- `apply_graph_patch`
- `validate_tool`

### Testing and debugging

- `test_tool`
- `test_node`
- `get_execution_trace`
- `list_test_cases`
- `save_test_case`

### Deployment

- `get_deployment_status`
- `prepare_deployment`
- `deploy_project`
- `list_deployments`

### MCP Hub

- `list_mcp_connections`
- `register_mcp_connection`
- `discover_mcp_tools`
- Capability profile creation and updates when profile management lands.

### Data and connections

- `list_datasets`
- `get_dataset_schema`
- `list_available_connections`

### Marketplace

- `search_marketplace`
- `get_marketplace_item`
- `preview_installation`
- `install_capability`

All tools require:

- Explicit JSON Schema contracts.
- Authorization.
- Resource limits.
- Structured results.
- Meaningful error messages.
- Auditable execution.

Agents must be able to discover valid node operations, configurations and handles.

Support atomic graph patches and expected-revision checks.

Prevent concurrent agent edits from silently overwriting human changes.

Never return raw credentials.

Require user approval for production deployments and sensitive operations. Under [ADR-018](../decisions/ADR-018-project-connections-and-agent-publication.md), a project owner may explicitly delegate publishing tested deterministic and credential-free public-read capabilities to their management MCP identity. The management server must enforce the current project policy, revision, test evidence and management grant. Reusable protected integration connections are approved by owners in Studio, with credentials entered securely and referenced by ID. The execution plane checks live policy and grants during connector dispatch.

---

## 34. Marketplace

Support publication of:

- Individual capability graphs.
- Complete MCP servers.
- Reusable subgraphs.
- Project templates.
- External MCP integration templates.
- Declarative custom nodes.

Marketplace items must include:

- Publisher.
- Name.
- Description.
- Version.
- Item type.
- Graph/specification.
- Required node versions.
- Dependencies.
- Required credentials.
- Required permissions.
- Input/output schemas.
- Compatibility metadata.
- Changelog.
- License.

Support:

- Search.
- Preview.
- Fork.
- Versioned dependency installation.
- Deployment into a new project.
- Permission previews.
- Credential requirement detection.
- Optional update notifications.
- Explicit upgrades.

Pin installed dependency versions.

Do not automatically upgrade executable capabilities.

Exclude publisher credentials, tokens, environment secrets and private traces from published content.

Validate and authorize marketplace content before execution.

Treat imported schemas, descriptions and graphs as untrusted data.

---

## 35. Custom node extensibility

Support:

### Built-in TypeScript nodes

Trusted runtime implementations within Orchera.

### Declarative custom nodes

Versioned JSON definitions composed of approved operations.

### HTTP-backed custom nodes

Reusable integration definitions containing:

- Input/output schemas.
- Request configuration.
- Authentication requirements.
- Request mappings.
- Response mappings.
- UI metadata.
- Execution policy.

### MCP-backed custom nodes

Reusable wrappers around authorized external MCP tools.

Support aliases, descriptions and input restrictions.

### Self-hosted developer SDK

Allow trusted administrators to install custom executable handlers into self-hosted Orchera.

Require explicit trust and permissions.

Do not run unreviewed community JavaScript packages inside the hosted multi-tenant process.

A hosted executable extension architecture requires a separate security design and is outside the initial scope.

---

## 36. Frontend product experience

Build a coherent, modern, dense but approachable developer-tool interface.

Do not create a generic marketing-dashboard aesthetic for the editor.

### Dashboard

- Projects.
- Existing MCP connections.
- Capability profiles when available.
- Recently edited capabilities.
- Deployment status.
- Invocation summaries.
- Errors and latency overview.

### Project workspace

- Tool list.
- Reusable subgraphs.
- Environment settings.
- Project connections.
- Datasets.
- Deployment history.
- Project permissions.

### Graph editor

- React Flow canvas.
- Searchable categorized node palette.
- Node selection.
- Zoom and navigation.
- Undo/redo.
- Autosave with revision checks.
- Edge validation.
- Node duplication.
- Copy/paste.
- Graph validation.
- Execution highlighting.
- Compact node summaries and a keyboard-accessible right-side configuration inspector.

### Node configuration

Open the inspector from the node. Stage edits locally, validate fields and preview the resulting typed ports. Configurable graph inputs appear as handles when the author selects a graph input instead of a fixed value. Require explicit confirmation before removing connected ports. Cancel without editing the draft. Apply configuration, exposures, and any confirmed edge changes together as one undoable edit. Existing revisions must load with their bindings and connected handles intact. Dragging an output onto the empty canvas offers compatible nodes and lets the author connect a target explicitly. Studio and Management MCP share diagnostics for missing required inputs, unused tool arguments, orphan nodes and invalid connections. Allow saving incomplete drafts and require a valid graph before testing or publication. Management agents can inspect and repair saved drafts with checked revisions.

Support:

- Schema-driven forms.
- Specialized editor components.
- Operation selectors.
- Conditional fields.
- Default values.
- Static/dynamic value switches.
- Variable picker.
- Expression builder.
- Dynamic handles.
- Type hints.
- Credential selectors.
- Advanced execution settings.
- Inline validation errors.

### MCP Hub

- Connected server list.
- Authentication state.
- Connection health.
- Discovered tools.
- Search.
- Schema viewer.
- Test invocation.
- Add-to-graph.
- Re-export.
- Capability profile builder.
- Refresh.
- Reauthorization.
- Invocation history.

### Marketplace

- Search and filtering.
- Capability preview.
- Required connections.
- Permissions preview.
- Version selection.
- Fork.
- Install.
- Publisher information.

### Deployment screen

Display:

- Endpoint URL.
- Exported tools.
- Deployment version.
- Authentication mode.
- Access grants.
- Copyable connection configuration.
- Verified ChatGPT connection instructions.
- Codex and Claude connection instructions.
- Deployment health.

Do not claim automatic installation support unless verified.

---

## 37. Testing and debugging product features

Implement an execution playground.

Support:

- Complete graph execution.
- Individual-node execution.
- Mock inputs.
- Mock external responses.
- Saved test cases.
- Draft versus published comparison.
- Node input/output inspection.
- Execution path highlighting.
- Skipped branch visualization.
- Retry inspection.
- Error details.
- Per-node latency.
- Resource consumption.
- Agent-readable traces.

Testing mutating nodes requires the same authorization and safety controls as normal execution.

Mock execution must truly avoid the corresponding external side effects.

Do not call a real mutating execution a dry run.

Execution traces must be bounded, redacted, access-controlled and subject to retention policies.

---

## 38. Security requirements

Security is part of each implementation phase, not a final cleanup task.

Mandatory controls:

- Tenant isolation.
- Project ownership checks.
- Scope enforcement.
- Credential isolation.
- Resource-specific token verification.
- CSRF protection.
- Appropriate CORS and origin validation.
- SSRF protection.
- DNS rebinding protection.
- Redirect validation.
- Input and output limits.
- Request timeouts.
- Execution deadlines.
- Database permission isolation.
- Parameterized SQL.
- Restricted MongoDB operations.
- Restricted expressions.
- Prototype pollution prevention.
- Safe regular expressions.
- Secret redaction.
- Rate limiting.
- Bounded concurrency.
- File upload safety.
- Audit logging.

Prevent public execution of arbitrary code.

Validate permissions at runtime even when artifacts have been compiled successfully.

Compiled artifacts must not permanently bypass revoked permissions.

Treat external MCP servers as untrusted integrations.

Prevent tool description content and external tool results from being interpreted as privileged platform instructions.

Create security regression tests for critical boundaries.

---

## 39. Usage tracking and operational limits

Implement usage measurement without prematurely building an elaborate billing platform.

Track:

- Tool invocations.
- Successful and failed executions.
- Graph duration.
- Node execution count.
- HTTP calls.
- Database queries.
- External MCP calls.
- AI requests.
- AI token usage where available.
- File storage and transfer where applicable.
- Cache hit/miss rates.

Support configurable usage quotas.

Apply quotas to projects and principals.

Keep high-volume telemetry out of the synchronous execution path where practical.

Use bounded buffers and document telemetry durability guarantees.

Do not silently drop critical security audit events.

Do not introduce customer pricing or payment processing until explicitly requested.

---

## 40. Performance requirements

Preserve these engineering principles:

- Compile once, execute many times.
- Indexed graph representation.
- Bounded parallel scheduling.
- Precompiled bindings.
- Precompiled expressions.
- Efficient transfer instructions.
- Immutable deployment artifacts.
- Connection pooling.
- Project-level caching.
- Efficient external-tool metadata caching.
- Bounded streaming.
- No unnecessary internal HTTP calls.
- No global authoring schema lookups on the node execution hot path.

Measure:

- Compiler latency.
- Cold invocation latency.
- Warm invocation latency.
- Concurrent throughput.
- Cache performance.
- Memory consumption.
- External MCP forwarding overhead.
- Graph composition overhead.

Baseline Studio selection, drag, configuration apply, and handle counts on representative graphs. Use cold PostgreSQL, warm worker memory, and Redis-hit workloads for publication reads. Record p50 and p95 latency and query counts, and separate upstream latency from Orchera overhead. Measure digest work and catalog pagination before optimizing either path. Use the same workloads for before-and-after comparisons.

Measure composition and discovery with model-mediated call counts and total schema and discovery bytes. Record time to first capability, cross-harness reuse, and distinct published capabilities successfully invoked more than once in a rolling seven-day period. Exclude tests, failed calls, and duplicate retries from weekly reuse. Treat these as product hypotheses until observed.

Record real measured results and test hardware/environment.

Never fabricate performance numbers.

---

## 41. Documentation requirements

Create and maintain:

```text
docs/
  architecture/
    SYSTEM_ARCHITECTURE.md
    GRAPH_COMPILER.md
    EXECUTION_ENGINE.md
    MCP_ARCHITECTURE.md
    AUTHORIZATION.md
    DATA_ARCHITECTURE.md

  specifications/
    NODE_SPECIFICATION.md
    NODE_CATALOG.md
    VARIABLE_BINDINGS.md
    MANAGEMENT_MCP.md
    MARKETPLACE.md

  decisions/
    ADR-001-repository-architecture.md
    ADR-002-node-contract.md
    ADR-003-compiled-execution.md
    ...

  guides/
    LOCAL_DEVELOPMENT.md
    SELF_HOSTING.md
    CONNECT_CHATGPT.md
    CONNECT_CODEX.md
    CONNECT_EXTERNAL_MCP.md
    DEVELOP_CUSTOM_NODES.md

  IMPLEMENTATION_PLAN.md
  IMPLEMENTATION_STATUS.md
```

Use Mermaid diagrams where appropriate.

Document actual functionality and distinguish it from planned functionality.

The node catalog must include, for every supported node:

- Purpose.
- Operations.
- Configuration properties.
- Types.
- Defaults.
- Validation.
- Static and dynamic handles.
- Supported variables.
- Examples.
- Required credentials.
- Permissions.
- Side effects.
- Retry semantics.
- Execution limits.
- Implementation status.

Keep documentation consistent with the code.

---

## 42. Implementation sequence

Do not attempt the entire product in one unchecked implementation pass.

Implement in phases.

### Phase 0 — Repository and engineering foundation

- Initialize pnpm workspace.
- Create backend and frontend applications.
- Configure TypeScript.
- Configure linting and formatting.
- Configure Docker Compose.
- Configure PostgreSQL and Redis.
- Set up test infrastructure.
- Establish shared contracts.
- Create root development commands.
- Create AGENTS.md.
- Create CODEX_EVIDENCE.md.
- Create initial implementation plan.
- Record architectural decisions.

### Phase 1 — MCP compatibility proof

- Implement a minimal isolated MCP server.
- Implement a simple calculator or echo tool.
- Test with MCP Inspector.
- Test real ChatGPT connectivity when authorized.
- Verify current authentication requirements.
- Evaluate the OAuth provider.
- Document actual compatibility results.

Do not expose sensitive data in this proof.

### Phase 2 — Core graph runtime

- NodeSpec registry.
- NodeInstance contracts.
- Graph contracts.
- Variable bindings.
- Compiler.
- Execution scheduler.
- Transfer instructions.
- Execution budgets.
- Tool Input/Output.
- Basic math and transformation nodes.
- Conditions and merge.
- Automated runtime tests.

### Phase 3 — Project and deployment foundation

- User authentication.
- Project CRUD.
- Capability CRUD.
- Graph revisions.
- Deployments.
- Artifact persistence.
- L1/L2/L3 caching.
- Internal authentication.
- Secure project authorization.
- Dynamic project MCP endpoints.

### Phase 4 — Visual authoring

- Project dashboard.
- React Flow editor.
- Node configuration.
- Dynamic handles.
- Variable picker.
- Schema editors.
- Draft validation.
- Execution playground.
- Deployment interface.

### Phase 5 — Connectivity and data nodes

- Secure HTTP transport.
- GraphQL.
- Credential vault.
- PostgreSQL.
- MySQL.
- MongoDB.
- CSV/JSON datasets.
- Object storage.
- Remaining deterministic computation.
- Business logic.

### Phase 6 — MCP Hub and composition

- External MCP connections.
- Discovery.
- Outbound authentication.
- External MCP nodes.
- Internal capability calls.
- Reusable subgraphs.
- Direct re-export.
- Capability profiles.
- Universal hub endpoint.
- Dependency validation.

### Phase 7 — Management MCP and production authorization

- Complete secure inbound OAuth.
- Management MCP.
- Agent-readable NodeSpecs.
- Agent graph creation.
- Atomic revisions.
- Testing and debugging tools.
- Deployment approvals.
- Permission management.

Private production capabilities must not be exposed before the necessary authorization controls are implemented.

### Phase 8 — AI operations

- Provider abstraction.
- BYOK.
- Text generation.
- Structured outputs.
- Classification.
- Extraction.
- Embeddings.
- Similarity/reranking.
- Vision/OCR.
- Speech-to-text.
- Text-to-speech.

### Phase 9 — Marketplace and extensibility

- Publication.
- Search.
- Forking.
- Versioned installation.
- Dependency management.
- Permission previews.
- Declarative extensions.
- HTTP/MCP-backed custom nodes.
- Self-hosted SDK.

### Phase 10 — Hardening and release

- End-to-end integration.
- Security testing.
- Performance benchmarking.
- Documentation.
- Self-hosting setup.
- Deployment verification.
- Competition demonstration.
- Open-source release preparation.

Reorder implementation phases only when justified by dependency requirements or security concerns. Record the decision.

---

## 43. Acceptance criteria

The complete product must demonstrate:

1. Create a project.
2. Create multiple MCP tools within it.
3. Define tool input/output schemas.
4. Construct graphs visually.
5. Configure node-specific literals, variables and handles.
6. Compile graphs into execution artifacts.
7. Execute independent nodes concurrently.
8. Perform real HTTP and database operations.
9. Query uploaded CSV/JSON datasets.
10. Perform deterministic computations.
11. Execute configured AI operations using BYOK.
12. Connect an external MCP server.
13. Discover and test external tools.
14. Re-export an external tool without creating a graph.
15. Compose external MCP tools with local graph operations.
16. Compose internal capabilities.
17. Publish a custom capability profile over MCP. This supersedes the planned custom bundle under the same acceptance ID.
18. Connect a published endpoint to ChatGPT.
19. Authenticate and authorize private tool invocation.
20. Create a graph through the management MCP.
21. Validate, test and debug an agent-created graph.
22. Deploy an approved revision.
23. Install a marketplace capability.
24. Prevent secret leakage through publication or traces.
25. Reject unauthorized cross-project access.
26. Enforce execution limits and cancellation.
27. Prevent retry-induced duplicate writes.
28. Produce reproducible build and test results.

Do not consider a feature complete merely because its UI exists.

A feature is complete only when its relevant backend logic, authorization, validation, frontend integration and tests are implemented.

---

# 44. Mandatory AGENTS.md

Create a root-level `AGENTS.md` before substantive implementation.

This file acts as persistent repository instructions for Codex and other coding agents.

Keep it concise enough to be useful on every development task.

It must contain:

## Project identity

Explain what Orchera is, its primary goals and excluded scope.

## Architecture overview

Explain:

- TypeScript-first implementation.
- Backend/frontend root structure.
- Modular domain-oriented organization.
- Control-plane/execution-plane separation.
- Shared contracts and NodeSpecs.
- Compile-once execution approach.
- MCP-first integration.
- Tenant isolation.

## Coding conventions

Require:

- TypeScript strict mode.
- Explicit domain ownership.
- Modular services and helpers.
- Public module APIs through `index.ts`.
- No unsafe `any` without justification.
- Thin route handlers.
- Reusable application services.
- Meaningful names.
- No unnecessary abstraction.
- No placeholder implementations presented as functional.

## Working rules

Before making changes:

1. Read applicable AGENTS.md instructions.
2. Read the current core knowledge and relevant recent entries in CODEX_EVIDENCE.md.
3. Inspect the current repository and working-tree state.
4. Identify affected modules.
5. Understand existing contracts and tests.
6. Determine whether an architectural decision is necessary.

During implementation:

- Preserve unrelated functionality.
- Do not overwrite unrelated user changes.
- Add tests for new behavior.
- Update documentation for architectural changes.
- Do not weaken authentication or validation merely to make tests pass.
- Do not introduce dependencies without justification.
- Do not perform destructive operations without authorization.
- Do not commit, push or deploy unless authorized.

After implementation:

- Run appropriate tests.
- Run type checks.
- Run relevant builds.
- Inspect the resulting diff.
- Report failures and limitations.
- Update implementation status.
- Update CODEX_EVIDENCE.md.

## Mandatory evidence logging

Every substantive user prompt that requests a change, feature, fix, investigation, refactor, architecture decision or documentation update for Orchera must produce a new chronological evidence entry in `CODEX_EVIDENCE.md`.

This requirement applies to:

- Successful tasks.
- Partially completed tasks.
- Blocked tasks.
- Failed attempts.
- User corrections.
- Reverted implementations.
- Architecture discussions conducted within the coding agent.

Log the actual user prompt as accurately as available.

Preserve exact wording when available and safe.

Redact secrets, tokens, passwords and sensitive personal data.

If an exact prompt is unavailable, explicitly label the recorded text as a summary.

Do not fabricate prompts or historical interactions.

Record facts, decisions, implementation details and verification evidence rather than hidden model reasoning.

Do not claim that unavailable internal reasoning or private chain-of-thought has been captured.

The evidence log must be append-only.

Historical entries must not be silently rewritten or deleted.

Corrections should be recorded through new entries referencing previous entry IDs.

The core knowledge section may be updated as architecture evolves.

Create a task entry at the beginning of a writable implementation task.

Finalize that entry before returning the final response.

If interrupted, preserve the incomplete entry and mark its status accurately during the next authorized task.

If the user explicitly requests read-only work or the filesystem is not writable, do not modify files. Report the outstanding evidence entry and provide its content for later recording.

Do not treat an inability to write documentation as permission to violate user instructions.

## Architectural decisions

When making a significant decision:

- Record the decision.
- Explain its practical rationale.
- Record considered alternatives when materially relevant.
- Record trade-offs.
- Identify whether it was user-approved or agent-selected.
- Update the appropriate ADR.
- Update the core knowledge section in CODEX_EVIDENCE.md.

Do not allow agent-selected decisions to be misrepresented as explicit user requirements.

## Completion condition

A substantive task is not considered fully documented until CODEX_EVIDENCE.md has been updated or an inability to update it has been explicitly reported.

---

# 45. Mandatory CODEX_EVIDENCE.md

Create a root-level `CODEX_EVIDENCE.md`.

Title it:

`Orchera — Codex Development Evidence Pack`

This is a living engineering record demonstrating how Codex contributes to Orchera's development.

It must contain two major sections.

---

## SECTION A — CORE PROJECT KNOWLEDGE

This section represents the current state of project knowledge and may be updated over time.

### A1. Product identity

- Product name.
- Product vision.
- Target users.
- Problem being solved.
- Product pillars.
- Intended capabilities.
- Explicit non-goals.

### A2. Human-led product decisions

Record the decisions explicitly provided by the project owner:

- TypeScript-first stack.
- Next.js frontend.
- Root backend/frontend folder structure.
- Domain-oriented module structure.
- Services and helpers within modules.
- Module-level index exports.
- MCP-first architecture.
- Centralized MCP Hub.
- Visual capability creation.
- External connectivity.
- Data operations.
- Deterministic computations.
- AI operations.
- Business logic.
- Capability composition.
- Marketplace.
- Exclusion of generic asynchronous workflows.
- Node instances storing their own configurations.
- Global node definitions used for authoring and compilation.
- Compiled execution artifacts.
- Agentic management capabilities.
- Mandatory Codex evidence logging.

Record any future user-confirmed decisions here.

### A3. Current architecture

Document:

- Current repository tree.
- Module responsibilities.
- Control plane.
- Execution plane.
- Shared packages.
- Compiler.
- DAG scheduler.
- Artifact caching.
- Deployment model.
- Authentication boundaries.
- MCP Hub.
- External integrations.

Include a Mermaid architecture diagram.

Update this section when meaningful structural changes occur.

Do not document planned modules as implemented modules.

### A4. Technology stack

For each major technology record:

- Name.
- Installed version where relevant.
- Responsibility.
- Reason selected.
- Status.
- Relevant ADR.

### A5. Architecture decision register

Maintain a table:

| Decision ID | Decision | Source | Status | Rationale | ADR |
| --- | --- | --- | --- | --- | --- |

Source must distinguish:

- User requirement.
- User-approved proposal.
- Agent-selected implementation decision.
- Deferred decision.

### A6. Node and execution model

Summarize:

- NodeSpec.
- NodeInstance.
- CompiledNode.
- Variable resolution.
- Handle model.
- Graph compilation.
- Execution scheduling.
- Resource budgets.
- Protocol adapters.

### A7. Security model

Document:

- Authentication.
- Authorization.
- Tenant isolation.
- Credentials.
- Execution policies.
- Sensitive operations.
- Approval requirements.
- Known security limitations.

### A8. Current implementation status

Maintain concise status information:

- Completed phases.
- In-progress features.
- Planned features.
- Known blockers.
- Technical debt.
- Test status.
- Build status.
- Supported environments.

Reference detailed status documents rather than duplicating them unnecessarily.

### A9. How Codex is used

Explain the actual development workflow:

- Interpreting user requirements.
- Inspecting repository context.
- Translating requirements into implementation plans.
- Selecting technical approaches.
- Writing code.
- Writing tests.
- Running verification.
- Debugging failures.
- Reviewing implementation.
- Maintaining documentation.
- Updating architecture decisions.
- Incorporating human feedback.

Distinguish actual observed contributions from intended future usage.

Do not invent contribution percentages, productivity improvements or time savings.

### A10. Verification and reproducibility

Document:

- Setup commands.
- Development commands.
- Testing commands.
- Build commands.
- Benchmark commands.
- Integration verification procedures.
- Required environment configuration names without secret values.

---

## SECTION B — CHRONOLOGICAL CODEX CONVERSATION AND IMPLEMENTATION LOG

This section is append-only.

Each substantive user task must create a unique sequential entry.

Use this structure:

```markdown
## CODEX-0001 — Initial project architecture

Date:
Status:
Agent/tool:
Git branch:
Starting commit:
Resulting commit, if authorized and available:

### User prompt

> Exact user prompt as available.
> Redact secrets where necessary.

Prompt fidelity: Exact / Redacted / Summarized

### User intent

Concise interpretation of the requested outcome.

### Initial repository state

Relevant observations before changes.

### Context consulted

Files, modules, documentation and previous decisions inspected.

### Implementation approach

Concise engineering approach used by Codex.

### Decisions

| Decision | Origin | Rationale |
| --- | --- | --- |
| Example | User / Agent / User-approved | Explanation |

### Changes made

Relevant files created, modified or removed.

### Verification

| Command or check | Result | Evidence |
| --- | --- | --- |
| pnpm test | Passed / Failed / Not run | Actual summary |

### Issues encountered

Actual errors, blockers and limitations.

### Corrections and iterations

Changes made after failures, review or user feedback.

### Outcome

What was completed and what remains incomplete.

### Next steps

Relevant unresolved follow-up work.

### Evidence references

Relevant source files, tests, diffs, commits, screenshots
or benchmark artifacts that actually exist.
```

Use actual available timestamps and repository information.

Do not fabricate Git commits.

Do not fabricate tool outputs.

Do not fabricate screenshots.

Do not fabricate passing tests.

Do not record private model reasoning.

Do not copy sensitive credential values.

Do not claim repository changes that were not actually made.

Record the first evidence entry using this master implementation prompt as the initial architectural instruction.

If the complete prompt is too large for convenient inline duplication, save the exact prompt to a tracked specification file and reference that file from the evidence entry.

Preserve the original prompt faithfully rather than retroactively improving it.

Future prompts may be stored directly in corresponding entries.

When a task contains multiple follow-up user instructions, preserve their chronological relationship.

Do not collapse material user corrections into a rewritten original prompt.

If historical discussions from before repository initialization are unavailable, summarize only the decisions provided in this specification and label their provenance accordingly.

---

## 46. Evidence log enforcement

Add a lightweight repository script that validates evidence entry structure.

The script should check:

- Unique entry IDs.
- Required entry fields.
- Valid status values.
- Presence of verification information.
- Presence of prompt-fidelity metadata.
- Sequential consistency where practical.

Add an appropriate CI check.

The script must not claim it can prove that every real conversation was recorded.

Use Git history and actual test artifacts as supplementary evidence.

If historical records need a correction, append a correction entry.

Do not introduce an elaborate logging service or expose the evidence document through the production application.

The evidence pack is a development artifact, not application telemetry.

Make its contents appropriate for eventual public repository publication.

---

## 47. Initial development commands

Provide root-level commands for:

- Starting local infrastructure.
- Starting frontend development.
- Starting control-plane development.
- Starting execution-plane development.
- Starting all development services.
- Running tests.
- Running integration tests.
- Running lint checks.
- Running type checks.
- Running production builds.
- Applying development database migrations.
- Validating the evidence pack.

Use clear pnpm scripts.

Document actual command names in README.md.

Do not hide operational failures behind commands that always exit successfully.

---

## 48. Final agent instructions

Begin by inspecting the current repository.

For an initialized workspace, follow the current tracker and applicable decisions. Use the following steps only for greenfield initialization:

1. Establish the repository structure.
2. Initialize AGENTS.md.
3. Initialize CODEX_EVIDENCE.md.
4. Record this prompt as the first evidence entry.
5. Create the architecture documents.
6. Record initial technology decisions.
7. Identify unresolved dependency and protocol choices.
8. Create a dependency-aware implementation plan.
9. Implement Phase 0.
10. Run actual verification.
11. Update implementation and evidence documentation.

Do not generate every application module as an empty placeholder.

Do not attempt to complete every phase in a single unreviewed pass.

At the end of Phase 0, report:

- Repository structure.
- Implemented foundation.
- Architecture decisions.
- Dependencies selected.
- Actual commands executed.
- Tests and build results.
- Remaining blockers.
- Recommended Phase 1 implementation scope.

Every subsequent implementation task must follow AGENTS.md and update CODEX_EVIDENCE.md.

The objective is secure, reusable capability infrastructure with reproducible development and verification.

Build Orchera accordingly.

## What changed

Orchera defines capabilities as reusable, versioned contracts across harnesses. Graphs and direct mappings implement those contracts. Studio uses progressive typed ports, atomic inspector edits and shared graph diagnostics. Governed Resend is the first planned published outbound graph connector. See the [implementation plan](../IMPLEMENTATION_PLAN.md) for sequence and verification and [ADR-019](../decisions/ADR-019-shared-graph-authoring-and-json.md) for graph authoring and structured JSON.
