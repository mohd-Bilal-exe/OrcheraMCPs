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

The isolated Docker and native rehearsal pins Better Auth, OAuth Provider, CIMD, the Prisma adapter, and Better Auth CLI to 1.7.30. Prisma remains at 7.5.0. Docker Compose uses PostgreSQL 17.9 and optional Caddy 2.11.9, with no Redis dependency for that path. The external-OIDC staging services continue using Auth0. Use the [authentication ADR](decisions/ADR-016-self-hosted-authentication.md) and [client verification](guides/SELF_HOSTED_AUTH.md#client-compatibility) for the provider decision and its remaining live checks.

## What changed

The capability-first design uses the existing TypeScript stack, compiler, vault, and bounded HTTPS transport. Introduce dependencies only when the implementing slice requires them. See [ADR-013](decisions/ADR-013-capability-first-architecture.md).
