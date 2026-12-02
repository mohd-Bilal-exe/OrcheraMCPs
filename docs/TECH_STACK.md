# Orchera technology stack

The [master specification](specifications/GREENFIELD_MASTER_PROMPT.md) § 5 defines the required stack. Workspace manifests and the pnpm lockfile own installed versions. Introduce dependencies in the vertical slice that uses them and record significant selections in an ADR.

| Area                        | Workspace foundation                                                                             | Required as features land                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tooling                     | Node.js 24 LTS baseline, pnpm workspaces, strict TypeScript, ESLint, Prettier, Git               | Keep dependency versions compatible and pinned. Justify any additional build orchestrator.                                                                     |
| Frontend                    | Next.js App Router, React, Tailwind CSS                                                          | shadcn/ui, Radix UI, Lucide, React Flow via `@xyflow/react`, Zustand, TanStack Query, React Hook Form, Zod                                                     |
| Backend and contracts       | Fastify, PostgreSQL, Prisma, Redis, Zod, official MCP TypeScript SDK, and Fastify's Pino logging | Bounded LRU, ioredis or a justified compatible client, Ajv for runtime JSON Schema validation                                                                  |
| Data connectors             | Local PostgreSQL service                                                                         | `pg`, `mysql2`, official MongoDB driver, CSV/JSON processing, DuckDB or a justified equivalent, S3-compatible storage and MinIO where suitable                 |
| AI                          | Provider integration pending                                                                     | Vercel AI SDK where suitable, with provider adapters for OpenAI, Anthropic, Gemini, Groq, OpenAI-compatible and securely reachable Ollama-compatible endpoints |
| Identity and credentials    | Local MCP transport proof                                                                        | Established session and OAuth provider, MCP resource-server authorization, AES-256-GCM credential encryption and managed keys                                  |
| Verification and operations | Vitest, Fastify Inject, Docker Compose and GitHub Actions                                        | Testcontainers where needed, Playwright, OpenAPI, OpenTelemetry, Prometheus-compatible metrics and structured execution traces                                 |

Use JSON Schema as the canonical serializable representation for tools and declarative configuration. Keep shared contracts browser-safe and derive compatible validation where practical.

The OAuth provider remains open until live compatibility verifies protected-resource metadata, client registration or client metadata, PKCE S256, resource indicators, and resource-specific token audiences. See the [MCP architecture](architecture/MCP_ARCHITECTURE.md), [repository architecture ADR](decisions/ADR-001-repository-architecture.md), and [local development guide](guides/LOCAL_DEVELOPMENT.md).

## What changed

The capability-first design uses the existing TypeScript stack, compiler, vault, and bounded HTTPS transport. Introduce dependencies only when the implementing slice requires them. See [ADR-013](decisions/ADR-013-capability-first-architecture.md).
